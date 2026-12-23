import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PoolClient } from 'pg';
import { AccessTokenPayload } from '../auth/jwt.service';
import { DatabaseService } from '../database/database.service';
import { CartesiaProvider } from './cartesia.provider';
import { decryptCredential, encryptCredential, validCredential } from './credential-crypto';
import { MAX_CORRECTION_LENGTH, MAX_CORRECTION_VERSIONS, TranscriptCorrectionDto, TranscriptionListDto, TranscriptionSettingsDto } from './transcription.dto';
import { budgetAllows, callEligibility, featureEnabled, isNewAutomaticCandidate, Language, LEASE_SECONDS, MAX_ATTEMPTS, RecordingCandidate, workerEnabled } from './transcription-policy';

interface SettingsRow {
  tenant_id: string; model: 'ink-whisper'; language: Language;
  threshold_seconds: number; monthly_limit_seconds: number;
  enabled: boolean; automatic_enabled: boolean; automatic_since: Date | null;
  consent_confirmed_at: Date | null; consent_confirmed_by: string | null;
  credential_ciphertext: string | null; credential_version: string | null;
  configured_at: Date | null; verified_at: Date | null; test_started_at: Date | null; config_version: number;
}
export interface ClaimedTranscription {
  id: string; tenantId: string; callId: string; recordingId: string; fileSha256: string;
  storagePath: string; mimeType: string; sizeBytes: number; durationSeconds: number;
  model: 'ink-whisper'; language: Language; workerId: string;
}
export interface TranscriptionResult {
  text: string; words: Array<{ word: string; start: number; end: number }>;
  providerRequestId?: string; incomplete?: boolean;
}
export interface TranscriptionFailure { reason: string; kind: 'retryable' | 'permanent' | 'unknown' | 'auth'; }

const monthExpression = "date_trunc('month', now() AT TIME ZONE 'UTC')::date";
const candidateColumns = 'c.id,c.duration_seconds,c.result,c.ended_at,c.has_recording,c.created_at,r.id AS recording_id,r.file_path,r.sha256,r.size_bytes,r.mime_type,r.created_at AS recording_created_at';
const recordingJoin = 'LEFT JOIN call_recordings r ON r.tenant_id=c.tenant_id AND r.call_event_id=c.id';
const scopedJoins = [
  'JOIN devices d ON d.tenant_id=c.tenant_id AND d.id=c.device_id',
  'LEFT JOIN employees e ON e.tenant_id=c.tenant_id AND e.id=d.employee_id',
  'LEFT JOIN teams t ON t.tenant_id=c.tenant_id AND t.id=e.team_id',
  'LEFT JOIN users u ON u.id=e.user_id',
].join(' ');
const roleScope = "($2::text IN ('owner','admin') OR ($2='manager' AND t.manager_user_id=$3::uuid AND e.status='active') OR ($2='agent' AND e.user_id=$3::uuid AND e.status='active'))";
const publicJobColumns = 'j.id,j.source_call_id AS "callId",j.recording_id AS "recordingId",j.status,j.reason,j.language,j.model,j.revision,j.duration_seconds AS "durationSeconds",j.created_at AS "createdAt",j.updated_at AS "updatedAt"';
const latestCorrectionJoin = ' LEFT JOIN LATERAL (SELECT id,version,corrected_text,created_at FROM transcription_corrections tc WHERE tc.tenant_id=j.tenant_id AND tc.job_id=j.id ORDER BY tc.version DESC LIMIT 1) correction ON TRUE';
const correctionColumns = 'id,version,created_at AS "createdAt",corrected_by AS "correctedBy"';
const correctionHistoryColumns = correctionColumns + ',(SELECT u.display_name FROM users u WHERE u.id=transcription_corrections.corrected_by) AS "correctedByName"';
const safeFailureReasons = new Set([
  'provider_auth','provider_rate_limited','provider_rejected_audio','provider_unavailable_or_uncertain','provider_invalid_response','provider_empty_transcript',
  'invalid_recording','recording_missing','recording_integrity_failed','probe_unavailable','dispatch_uncertain','feature_disabled','worker_lease_expired',
]);

@Injectable()
export class TranscriptionService {
  constructor(private readonly database: DatabaseService, private readonly provider: CartesiaProvider) {}

  private async assertUser(client: PoolClient, user: AccessTokenPayload, admin = false): Promise<string> {
    const row = (await client.query(
      "SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id JOIN tenants te ON te.id=m.tenant_id WHERE m.tenant_id=$1 AND m.id=$2 AND m.user_id=$3 AND m.status='active' AND u.status='active' AND te.status IN ('setup','trial','active','past_due')",
      [user.tenantId,user.membershipId,user.sub],
    )).rows[0];
    if (!row || row.role !== user.role || !(admin ? ['owner','admin'] : ['owner','admin','manager','agent']).includes(row.role)) throw new ForbiddenException('Insufficient permissions');
    return row.role;
  }
  private async audit(client: PoolClient, user: AccessTokenPayload, action: string, resourceId: string | null = null) {
    await client.query("INSERT INTO audit_logs(tenant_id,actor_type,actor_id,action,resource_type,resource_id) VALUES ($1,'user',$2,$3,'transcription',$4)", [user.tenantId,user.sub,action,resourceId]);
  }
  private async settings(client: PoolClient, tenantId: string, lock = false, create = false): Promise<SettingsRow | null> {
    if (create) await client.query('INSERT INTO transcription_settings(tenant_id) VALUES ($1) ON CONFLICT DO NOTHING',[tenantId]);
    return (await client.query<SettingsRow>('SELECT * FROM transcription_settings WHERE tenant_id=$1'+(lock?' FOR UPDATE':''),[tenantId])).rows[0] ?? null;
  }
  private async usage(client: PoolClient, tenantId: string) {
    const row = (await client.query('SELECT coalesce(sum(consumed_seconds),0) AS used,coalesce(sum(reserved_seconds),0) AS reserved FROM transcription_usage WHERE tenant_id=$1 AND month_start='+monthExpression,[tenantId])).rows[0];
    return {usedSeconds:Number(row.used),reservedSeconds:Number(row.reserved)};
  }
  private async settingsView(client: PoolClient, tenantId: string, row: SettingsRow | null) {
    return {
      provider:'cartesia',model:'ink-whisper',language:row?.language ?? 'ur',
      thresholdSeconds:row?.threshold_seconds ?? 180,monthlyLimitSeconds:row?.monthly_limit_seconds ?? 0,
      featureEnabled:featureEnabled(),enabled:row?.enabled ?? false,automaticEnabled:row?.automatic_enabled ?? false,
      consentConfirmed:!!row?.consent_confirmed_at,configured:!!row?.credential_ciphertext,verified:!!row?.verified_at,
      verifiedAt:row?.verified_at ?? null,configuredAt:row?.configured_at ?? null,automaticSince:row?.automatic_since ?? null,
      ...(await this.usage(client,tenantId)),
    };
  }
  async getSettings(user: AccessTokenPayload) {
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      await this.assertUser(client,user,true);
      return this.settingsView(client,user.tenantId,await this.settings(client,user.tenantId));
    });
  }
  async updateSettings(user: AccessTokenPayload,input: TranscriptionSettingsDto) {
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      await this.assertUser(client,user,true);
      const old=(await this.settings(client,user.tenantId,true,true))!;
      const rotating=input.apiKey!==undefined;
      let ciphertext=old.credential_ciphertext,version=old.credential_version,configuredAt=old.configured_at,verifiedAt=old.verified_at;
      if(rotating){
        const apiKey=input.apiKey!;
        if(!validCredential(apiKey)) throw new BadRequestException('API key format is invalid');
        version=randomUUID();
        try {ciphertext=encryptCredential(user.tenantId,version,apiKey);}
        catch {throw new ServiceUnavailableException('Credential encryption is unavailable');}
        configuredAt=new Date(); verifiedAt=null;
      }
      let consentAt=old.consent_confirmed_at,consentBy=old.consent_confirmed_by;
      if(input.consentConfirmed===false){consentAt=null;consentBy=null;}
      if(input.consentConfirmed===true&&!consentAt){consentAt=new Date();consentBy=user.sub;}
      const language=input.language??old.language,threshold=input.thresholdSeconds??old.threshold_seconds,limit=input.monthlyLimitSeconds??old.monthly_limit_seconds;
      const policyChanged=language!==old.language||threshold!==old.threshold_seconds;
      let enabled=input.enabled??old.enabled,automatic=input.automaticEnabled??old.automatic_enabled;
      // Rotation, revoked consent and global disable are fail-closed; policy
      // changes require a fresh manual pilot before automatic processing.
      if(rotating||input.consentConfirmed===false||limit===0||!featureEnabled())enabled=false;
      if(!enabled||policyChanged||rotating)automatic=false;
      if(enabled&&(!ciphertext||!version||!verifiedAt||!consentAt||limit<=0))throw new ConflictException('A verified credential, consent and positive quota are required');
      if(automatic&&!old.automatic_enabled&&input.acknowledgeAutomaticPilot!==true)throw new BadRequestException('Automatic mode requires explicit approved-pilot acknowledgement');
      const configVersion=old.config_version+(rotating||policyChanged?1:0);
      const since=automatic?(old.automatic_enabled&&old.automatic_since?old.automatic_since:new Date()):null;
      const row=(await client.query<SettingsRow>(
        'UPDATE transcription_settings SET credential_ciphertext=$2,credential_version=$3,configured_at=$4,verified_at=$5,consent_confirmed_at=$6,consent_confirmed_by=$7,enabled=$8,automatic_enabled=$9,automatic_since=$10,language=$11,threshold_seconds=$12,monthly_limit_seconds=$13,config_version=$14,updated_at=now() WHERE tenant_id=$1 RETURNING *',
        [user.tenantId,ciphertext,version,configuredAt,verifiedAt,consentAt,consentBy,enabled,automatic,since,language,threshold,limit,configVersion],
      )).rows[0];
      await this.cancelUndispatched(client,row);
      await this.audit(client,user,rotating?'credential_rotated':'settings_updated');
      return this.settingsView(client,user.tenantId,row);
    });
  }
  async disconnect(user:AccessTokenPayload){
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      await this.assertUser(client,user,true);
      await this.settings(client,user.tenantId,true,true);
      const row=(await client.query<SettingsRow>('UPDATE transcription_settings SET credential_ciphertext=NULL,credential_version=NULL,configured_at=NULL,verified_at=NULL,enabled=false,automatic_enabled=false,automatic_since=NULL,config_version=config_version+1,updated_at=now() WHERE tenant_id=$1 RETURNING *',[user.tenantId])).rows[0];
      await this.cancelUndispatched(client,row);
      await this.audit(client,user,'credential_disconnected');
      return this.settingsView(client,user.tenantId,row);
    });
  }
  async testConnection(user:AccessTokenPayload,acknowledged:boolean){
    if(!acknowledged)throw new BadRequestException('Provider request acknowledgement is required');
    if(!featureEnabled())throw new ServiceUnavailableException('Transcription feature is disabled');
    const credential=await this.database.inTenantTransaction(user.tenantId,async client=>{
      await this.assertUser(client,user,true);
      const row=await this.settings(client,user.tenantId,true);
      if(!row?.credential_version||!row.credential_ciphertext)throw new ConflictException('Configure a credential first');
      if(row.test_started_at&&Date.now()-new Date(row.test_started_at).getTime()<60_000)throw new HttpException('Wait 60 seconds before testing again',429);
      await client.query('UPDATE transcription_settings SET test_started_at=now() WHERE tenant_id=$1',[user.tenantId]);
      await this.audit(client,user,'credential_test_requested');
      return {version:row.credential_version,ciphertext:row.credential_ciphertext};
    });
    let passed=false;
    try {
      await this.provider.testConnection(decryptCredential(user.tenantId,credential.version,credential.ciphertext));
      passed=true;
    }catch{/* Never expose provider errors or credential. */}
    const updated=await this.database.inTenantTransaction(user.tenantId,async client=>{
      await this.assertUser(client,user,true);
      const row=await this.settings(client,user.tenantId,true);
      if(!row||row.credential_version!==credential.version)return false;
      if(passed)await client.query('UPDATE transcription_settings SET verified_at=now(),updated_at=now() WHERE tenant_id=$1',[user.tenantId]);
      else await this.pauseCredential(client,row);
      await this.audit(client,user,passed?'credential_test_passed':'credential_test_failed');
      return true;
    });
    if(!updated)throw new ConflictException('Credential changed during test; test the replacement');
    if(!passed)throw new ServiceUnavailableException('Cartesia connection test failed');
    return {verified:true};
  }
  private async cancelUndispatched(client:PoolClient,row:SettingsRow){
    // Never cancel a possibly billed, in-flight request.
    await client.query("UPDATE call_transcriptions SET status='cancelled',reason='settings_changed',worker_id=NULL,lease_until=NULL,updated_at=now() WHERE tenant_id=$1 AND dispatch_started_at IS NULL AND status IN ('queued','retryable_failure','processing') AND (NOT $2::boolean OR (mode='automatic' AND NOT $3::boolean) OR config_version<>$4)",[row.tenant_id,row.enabled,row.automatic_enabled,row.config_version]);
  }
  private policyReason(row:SettingsRow|null,mode:'manual'|'automatic'):string|null{
    if(!featureEnabled())return 'feature_disabled';
    if(!row?.enabled)return 'not_enabled';
    if(mode==='automatic'&&!row.automatic_enabled)return 'automatic_disabled';
    if(!row.credential_ciphertext||!row.credential_version||!row.verified_at)return 'credential_unverified';
    if(!row.consent_confirmed_at)return 'consent_required';
    if(row.monthly_limit_seconds<=0)return 'quota_exceeded';
    return null;
  }
  private async scopedCall(client:PoolClient,user:AccessTokenPayload,role:string,callId:string):Promise<RecordingCandidate>{
    const result=await client.query<RecordingCandidate>('SELECT '+candidateColumns+' FROM call_events c '+recordingJoin+' '+scopedJoins+' WHERE c.tenant_id=$1 AND '+roleScope+' AND c.id=$4',[user.tenantId,role,user.sub,callId]);
    if(!result.rows[0])throw new NotFoundException('Call not found');
    return result.rows[0];
  }
  async getCall(user:AccessTokenPayload,callId:string,jobId?:string){
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      const role=await this.assertUser(client,user);
      const candidate=await this.scopedCall(client,user,role,callId);
      const row=await this.settings(client,user.tenantId);
      const latest=(await client.query('SELECT '+publicJobColumns+',j.config_version,j.dispatch_started_at,coalesce(correction.corrected_text,j.transcript_text) AS text,CASE WHEN correction.id IS NOT NULL THEN j.transcript_text END AS "originalText",coalesce(correction.version,0) AS "correctionVersion",correction.id AS "correctionId",correction.created_at AS "correctedAt",j.words,j.provider_request_id AS "providerRequestId" FROM call_transcriptions j '+latestCorrectionJoin+' WHERE j.tenant_id=$1 AND j.call_id=$2 AND ($3::uuid IS NULL OR j.id=$3) ORDER BY j.created_at DESC,j.config_version DESC,j.revision DESC,j.id DESC LIMIT 1',[user.tenantId,callId,jobId??null])).rows[0]??null;
      if(jobId&&!latest)throw new NotFoundException('Transcript version not found');
      let reason=callEligibility(candidate,row?.threshold_seconds??180)??this.policyReason(row,'manual');
      if(!reason&&!['owner','admin'].includes(role))reason='manual_admin_only';
      if(!reason&&latest)reason='already_requested';
      if(!reason&&row){const usage=await this.usage(client,user.tenantId);if(usage.usedSeconds+usage.reservedSeconds>=row.monthly_limit_seconds)reason='quota_exceeded';}
      const canRetry=!!latest&&['owner','admin'].includes(role)&&!!row&&!this.policyReason(row,'manual')&&!callEligibility(candidate,row.threshold_seconds)&&await this.safeRetryParent(client,user.tenantId,callId,latest);
      if(jobId)reason='version_view';
      const job=latest?{...Object.fromEntries(Object.entries(latest).filter(([key])=>key!=='config_version'&&key!=='dispatch_started_at')),canRetry}:null;
      if(job)await this.audit(client,user,'transcript_read',callId);
      return {eligible:!reason,reason,job,featureEnabled:featureEnabled(),hasRecording:!!candidate.recording_id&&candidate.has_recording};
    });
  }
  async exportCall(user:AccessTokenPayload,callId:string,jobId?:string,correctionId?:string,original=false){
    if(correctionId&&(!jobId||original))throw new BadRequestException('Select one transcript revision to export');
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      const role=await this.assertUser(client,user,true);
      await this.scopedCall(client,user,role,callId);
      const row=(await client.query("SELECT j.id,CASE WHEN $4 THEN j.transcript_text ELSE coalesce(correction.corrected_text,j.transcript_text) END AS text FROM call_transcriptions j "+latestCorrectionJoin+" WHERE j.tenant_id=$1 AND j.call_id=$2 AND j.status='completed' AND ($3::uuid IS NULL OR j.id=$3) ORDER BY j.created_at DESC,j.config_version DESC,j.revision DESC,j.id DESC LIMIT 1",[user.tenantId,callId,jobId??null,original])).rows[0];
      if(!row)throw new NotFoundException('Completed transcript not found');
      if(correctionId){
        const correction=(await client.query('SELECT corrected_text AS text FROM transcription_corrections WHERE tenant_id=$1 AND job_id=$2 AND id=$3',[user.tenantId,row.id,correctionId])).rows[0];
        if(!correction)throw new NotFoundException('Correction version not found');
        row.text=correction.text;
      }
      await this.audit(client,user,'transcript_exported',callId);
      return {text:row.text};
    });
  }
  /** Correct only an existing completed job. Lock its parent row before looking
   * up versions so concurrent edits cannot silently replace one another. */
  private async correctionJob(client:PoolClient,tenantId:string,callId:string,jobId:string,lock=false){
    const row=(await client.query<{id:string;status:string;transcript_text:string|null}>('SELECT id,status,transcript_text FROM call_transcriptions WHERE tenant_id=$1 AND call_id=$2 AND id=$3'+(lock?' FOR UPDATE':''),[tenantId,callId,jobId])).rows[0];
    if(!row)throw new NotFoundException('Transcript version not found');
    if(row.status!=='completed'||!row.transcript_text)throw new ConflictException('Only completed transcripts may be corrected');
    return row;
  }
  async listCorrections(user:AccessTokenPayload,callId:string,jobId:string,limit=10,offset=0){
    if(!Number.isInteger(limit)||limit<1||limit>20||!Number.isInteger(offset)||offset<0||offset>MAX_CORRECTION_VERSIONS)throw new BadRequestException('Invalid correction history page');
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      const role=await this.assertUser(client,user);
      await this.scopedCall(client,user,role,callId);
      await this.correctionJob(client,user.tenantId,callId,jobId);
      const total=(await client.query('SELECT count(*)::int AS total FROM transcription_corrections WHERE tenant_id=$1 AND job_id=$2',[user.tenantId,jobId])).rows[0].total;
      const data=(await client.query('SELECT '+correctionHistoryColumns+' FROM transcription_corrections WHERE tenant_id=$1 AND job_id=$2 ORDER BY version DESC LIMIT $3 OFFSET $4',[user.tenantId,jobId,limit,offset])).rows;
      await this.audit(client,user,'transcript_correction_history_read',jobId);
      return {data,total,limit,offset};
    });
  }
  async getCorrection(user:AccessTokenPayload,callId:string,jobId:string,correctionId:string){
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      const role=await this.assertUser(client,user);
      await this.scopedCall(client,user,role,callId);
      await this.correctionJob(client,user.tenantId,callId,jobId);
      const correction=(await client.query('SELECT '+correctionHistoryColumns+',corrected_text AS text FROM transcription_corrections WHERE tenant_id=$1 AND job_id=$2 AND id=$3',[user.tenantId,jobId,correctionId])).rows[0];
      if(!correction)throw new NotFoundException('Correction version not found');
      await this.audit(client,user,'transcript_correction_read',jobId);
      return correction;
    });
  }
  async correctCall(user:AccessTokenPayload,callId:string,input:TranscriptCorrectionDto){
    if(input.acknowledgeCorrection!==true)throw new BadRequestException('Explicit manual correction acknowledgement is required');
    // A 20,000-character limit keeps even multi-byte text below the API JSON
    // parser's payload limit. Reject unsafe control bytes and lone surrogates.
    if(typeof input.text!=='string'||!input.text.trim()||[...input.text].length>MAX_CORRECTION_LENGTH||/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF]/u.test(input.text))throw new BadRequestException('Invalid correction text (maximum 20,000 characters)');
    if(!Number.isInteger(input.expectedVersion)||input.expectedVersion<0||input.expectedVersion>=MAX_CORRECTION_VERSIONS)throw new BadRequestException('Invalid expected correction version');
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      const role=await this.assertUser(client,user,true);
      await this.scopedCall(client,user,role,callId);
      const job=await this.correctionJob(client,user.tenantId,callId,input.jobId,true);
      const replay=(await client.query('SELECT '+correctionColumns+',corrected_text AS text FROM transcription_corrections WHERE tenant_id=$1 AND job_id=$2 AND id=$3',[user.tenantId,input.jobId,input.requestId])).rows[0];
      if(replay){
        if(replay.correctedBy!==user.sub||replay.version!==input.expectedVersion+1||replay.text!==input.text)throw new ConflictException('Correction request ID has already been used');
        const {text:_,...metadata}=replay;
        return metadata;
      }
      const latest=(await client.query('SELECT version,corrected_text FROM transcription_corrections WHERE tenant_id=$1 AND job_id=$2 ORDER BY version DESC LIMIT 1',[user.tenantId,input.jobId])).rows[0];
      const version=latest?.version??0;
      if(version!==input.expectedVersion)throw new ConflictException('Transcript correction changed. Refresh before editing again.');
      if(version>=MAX_CORRECTION_VERSIONS)throw new ConflictException('Correction history limit reached');
      if((latest?.corrected_text??job.transcript_text)===input.text)throw new ConflictException('Correction has no text changes');
      const correction=(await client.query('INSERT INTO transcription_corrections(tenant_id,job_id,id,version,corrected_text,corrected_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING '+correctionColumns,[user.tenantId,input.jobId,input.requestId,version+1,input.text,user.sub])).rows[0];
      await this.audit(client,user,'transcript_corrected',input.jobId);
      return correction;
    });
  }
  async scopedRecordingId(user:AccessTokenPayload,callId:string):Promise<string>{
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      const role=await this.assertUser(client,user);
      const candidate=await this.scopedCall(client,user,role,callId);
      if(!candidate.recording_id||!candidate.has_recording)throw new NotFoundException('Recording not found');
      await this.audit(client,user,'recording_read',callId);
      return candidate.recording_id;
    });
  }
  async list(user:AccessTokenPayload,filters:TranscriptionListDto){
    if(filters.from&&filters.to&&new Date(filters.from)>new Date(filters.to))throw new BadRequestException('Invalid date range');
    if(filters.minDurationSeconds!==undefined&&filters.maxDurationSeconds!==undefined&&filters.minDurationSeconds>filters.maxDurationSeconds)throw new BadRequestException('Invalid duration range');
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      const role=await this.assertUser(client,user),baseParams:unknown[]=[user.tenantId,role,user.sub],params=[...baseParams],conditions=['j.tenant_id=$1',roleScope];
      const add=(expression:string,value:unknown)=>{params.push(value);conditions.push(expression.replace('?','$'+params.length));};
      if(filters.status!==undefined)add('j.status=?',filters.status);
      if(filters.language!==undefined)add('j.language=?',filters.language);
      if(filters.employeeId!==undefined)add('e.id=?::uuid',filters.employeeId);
      if(filters.teamId!==undefined)add('t.id=?::uuid',filters.teamId);
      if(filters.from!==undefined)add('c.occurred_at>=?::timestamptz',filters.from);
      if(filters.to!==undefined)add('c.occurred_at<=?::timestamptz',filters.to);
      if(filters.minDurationSeconds!==undefined)add('c.duration_seconds>=?::integer',filters.minDurationSeconds);
      if(filters.maxDurationSeconds!==undefined)add('c.duration_seconds<=?::integer',filters.maxDurationSeconds);
      // Literal substring, not wildcard search. Never audit the keyword.
      if(filters.search?.trim())add("strpos(lower(coalesce((SELECT tc.corrected_text FROM transcription_corrections tc WHERE tc.tenant_id=j.tenant_id AND tc.job_id=j.id ORDER BY tc.version DESC LIMIT 1),j.transcript_text,'') || ' ' || coalesce(u.display_name,'') || ' ' || coalesce(c.remote_number_last4,'')),lower(?::text))>0",filters.search.trim());
      const base=' FROM call_transcriptions j JOIN call_events c ON c.tenant_id=j.tenant_id AND c.id=j.call_id '+scopedJoins,where=' WHERE '+conditions.join(' AND ');
      const summaryRow=(await client.query("SELECT count(*)::int AS total,count(*) FILTER(WHERE j.status IN ('queued','retryable_failure'))::int AS queued,count(*) FILTER(WHERE j.status='processing')::int AS processing,count(*) FILTER(WHERE j.status='completed')::int AS completed,count(*) FILTER(WHERE j.status IN ('permanent_failure','needs_review'))::int AS failed,count(*) FILTER(WHERE j.status IN ('cancelled','skipped','disabled','quota_exceeded'))::int AS skipped"+base+where,params)).rows[0];
      const limit=filters.limit??50,offset=filters.offset??0;
      const data=(await client.query('SELECT '+publicJobColumns+',c.occurred_at AS "callOccurredAt",c.remote_number_last4 AS "remoteNumberLast4",u.display_name AS "employeeName",e.id AS "employeeId",t.id AS "teamId"'+base+where+' ORDER BY c.occurred_at DESC,j.created_at DESC,j.id LIMIT $'+(params.length+1)+' OFFSET $'+(params.length+2),[...params,limit,offset])).rows;
      const employeeOptions=(await client.query("SELECT DISTINCT e.id,coalesce(u.display_name,e.employee_code,'Employee') AS name"+base+' WHERE j.tenant_id=$1 AND '+roleScope+' AND e.id IS NOT NULL ORDER BY name,e.id LIMIT 500',baseParams)).rows;
      const teamOptions=(await client.query('SELECT DISTINCT t.id,t.name'+base+' WHERE j.tenant_id=$1 AND '+roleScope+' AND t.id IS NOT NULL ORDER BY t.name,t.id LIMIT 500',baseParams)).rows;
      if(filters.search?.trim())await this.audit(client,user,'transcript_search');
      const {total,...summary}=summaryRow;
      return {total,summary,data,limit,offset,employeeOptions,teamOptions};
    });
  }
  private async enqueue(client:PoolClient,row:SettingsRow,candidate:RecordingCandidate,mode:'manual'|'automatic',requestedBy:string|null){
    if(this.policyReason(row,mode)||callEligibility(candidate,row.threshold_seconds))return null;
    if(mode==='automatic'&&!isNewAutomaticCandidate(candidate,row.automatic_since))return null;
    // A recording already requested may only produce another revision through
    // the explicit retry endpoint, even after a key or language change.
    const existing=(await client.query('SELECT id,status FROM call_transcriptions WHERE tenant_id=$1 AND source_recording_id=$2 AND file_sha256=$3 ORDER BY created_at DESC,config_version DESC,revision DESC,id DESC LIMIT 1',[row.tenant_id,candidate.recording_id,candidate.sha256])).rows[0];
    if(existing)return existing;
    const usage=await this.usage(client,row.tenant_id);
    if(usage.usedSeconds+usage.reservedSeconds>=row.monthly_limit_seconds)return null;
    return (await client.query("INSERT INTO call_transcriptions(tenant_id,call_id,recording_id,source_call_id,source_recording_id,file_sha256,config_version,credential_version,model,language,mode,requested_by,duration_seconds,status) VALUES ($1,$2,$3,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'queued') ON CONFLICT(tenant_id,source_recording_id,file_sha256,config_version,revision) DO NOTHING RETURNING id,status",[row.tenant_id,candidate.id,candidate.recording_id,candidate.sha256,row.config_version,row.credential_version,row.model,row.language,mode,requestedBy,candidate.duration_seconds])).rows[0]??null;
  }
  async enqueueManual(user:AccessTokenPayload,callId:string,acknowledged:boolean){
    if(!acknowledged)throw new BadRequestException('Provider request acknowledgement is required');
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      const role=await this.assertUser(client,user,true),row=await this.settings(client,user.tenantId,true),candidate=await this.scopedCall(client,user,role,callId);
      const reason=this.policyReason(row,'manual')??callEligibility(candidate,row?.threshold_seconds??180);
      if(reason||!row)throw new ConflictException(reason??'not_enabled');
      const job=await this.enqueue(client,row,candidate,'manual',user.sub);
      if(!job)throw new ConflictException('quota_exceeded');
      await this.audit(client,user,'transcription_requested',callId);
      return job;
    });
  }
  async enqueueAutomatic(tenantId:string,callId:string):Promise<void>{
    if(!featureEnabled())return;
    await this.database.inTenantTransaction(tenantId,async client=>{
      const row=await this.settings(client,tenantId,true);
      if(!row||this.policyReason(row,'automatic'))return;
      const candidate=(await client.query<RecordingCandidate>('SELECT '+candidateColumns+' FROM call_events c '+recordingJoin+' WHERE c.tenant_id=$1 AND c.id=$2',[tenantId,callId])).rows[0];
      if(candidate)await this.enqueue(client,row,candidate,'automatic',null);
    });
  }
  /** A paid re-transcription or a definite safe failure is a new immutable
   * revision. An unknown provider outcome may never be retried implicitly. */
  private async safeRetryParent(client:PoolClient,tenantId:string,callId:string,parent:{id:string;status:string;dispatch_started_at:unknown}):Promise<boolean>{
    if(!['completed','cancelled','quota_exceeded','permanent_failure'].includes(parent.status))return false;
    const latest=(await client.query('SELECT id FROM call_transcriptions WHERE tenant_id=$1 AND call_id=$2 ORDER BY created_at DESC,config_version DESC,revision DESC,id DESC LIMIT 1',[tenantId,callId])).rows[0];
    if(latest?.id!==parent.id)return false;
    const usage=(await client.query('SELECT state FROM transcription_usage WHERE tenant_id=$1 AND job_id=$2',[tenantId,parent.id])).rows[0];
    if(usage?.state==='reserved'||usage?.state==='unknown')return false;
    return parent.status==='completed'?usage?.state==='consumed':!parent.dispatch_started_at||usage?.state==='released';
  }
  async retry(user:AccessTokenPayload,parentId:string,acknowledged:boolean){
    if(!acknowledged)throw new BadRequestException('Provider request acknowledgement is required');
    return this.database.inTenantTransaction(user.tenantId,async client=>{
      const role=await this.assertUser(client,user,true),row=await this.settings(client,user.tenantId,true);
      const parent=(await client.query('SELECT * FROM call_transcriptions WHERE tenant_id=$1 AND id=$2',[user.tenantId,parentId])).rows[0];
      if(!parent?.call_id)throw new NotFoundException('Transcript version not found');
      const candidate=await this.scopedCall(client,user,role,parent.call_id);
      const child=(await client.query('SELECT id,status FROM call_transcriptions WHERE tenant_id=$1 AND parent_job_id=$2',[user.tenantId,parentId])).rows[0];
      if(child)return child; // Idempotent replay of the same explicit request.
      if(!row)throw new ConflictException('not_enabled');
      const reason=this.policyReason(row,'manual')??callEligibility(candidate,row.threshold_seconds);
      if(reason)throw new ConflictException(reason);
      if(candidate.recording_id!==parent.source_recording_id||candidate.sha256!==parent.file_sha256||!await this.safeRetryParent(client,user.tenantId,parent.call_id,parent))throw new ConflictException('previous_job_unresolved_or_not_latest');
      const usage=await this.usage(client,user.tenantId);
      if(usage.usedSeconds+usage.reservedSeconds>=row.monthly_limit_seconds)throw new ConflictException('quota_exceeded');
      const revision=(await client.query('SELECT coalesce(max(revision),0)+1 AS n FROM call_transcriptions WHERE tenant_id=$1 AND source_recording_id=$2 AND file_sha256=$3 AND config_version=$4',[user.tenantId,candidate.recording_id,candidate.sha256,row.config_version])).rows[0].n;
      const created=(await client.query("INSERT INTO call_transcriptions(tenant_id,call_id,recording_id,source_call_id,source_recording_id,file_sha256,config_version,credential_version,model,language,mode,requested_by,duration_seconds,status,revision,parent_job_id) VALUES ($1,$2,$3,$2,$3,$4,$5,$6,$7,$8,'manual',$9,$10,'queued',$11,$12) RETURNING id,status",[user.tenantId,candidate.id,candidate.recording_id,candidate.sha256,row.config_version,row.credential_version,row.model,row.language,user.sub,candidate.duration_seconds,revision,parentId])).rows[0];
      await this.audit(client,user,'transcription_revision_requested',candidate.id);
      return created;
    });
  }
/** Durable queue recovery. Dispatched expired leases become uncertain, never requeued. */
  async reconcile(tenantId:string):Promise<void>{
    if(!workerEnabled())return;
    await this.database.inTenantTransaction(tenantId,async client=>{
      const row=await this.settings(client,tenantId,true);
      if(!row)return;
      const expired=(await client.query("UPDATE call_transcriptions SET status=CASE WHEN dispatch_started_at IS NOT NULL THEN 'needs_review' WHEN attempts >= $2 THEN 'permanent_failure' ELSE 'retryable_failure' END,reason=CASE WHEN dispatch_started_at IS NOT NULL THEN 'dispatch_uncertain' ELSE 'worker_lease_expired' END,worker_id=NULL,lease_until=NULL,available_at=now()+interval '30 seconds',updated_at=now() WHERE tenant_id=$1 AND status='processing' AND lease_until<=now() RETURNING id,dispatch_started_at",[tenantId,MAX_ATTEMPTS])).rows;
      for(const job of expired){
        if(job.dispatch_started_at)await this.markUnknown(client,tenantId,job.id);
        else await this.release(client,tenantId,job.id);
      }
      await this.cancelUndispatched(client,row);
      if(this.policyReason(row,'automatic')||!row.automatic_since)return;
      const candidates=(await client.query<RecordingCandidate>(
        "SELECT "+candidateColumns+" FROM call_events c JOIN call_recordings r ON r.tenant_id=c.tenant_id AND r.call_event_id=c.id WHERE c.tenant_id=$1 AND c.created_at>=$2 AND r.created_at>=$2 AND c.result='connected' AND c.ended_at IS NOT NULL AND c.has_recording AND c.duration_seconds>$3 AND r.size_bytes>0 AND r.size_bytes<=52428800 AND r.mime_type IN ('audio/mp4','audio/ogg') AND r.sha256 ~ '^[a-f0-9]{64}$' AND NOT EXISTS(SELECT 1 FROM call_transcriptions j WHERE j.tenant_id=c.tenant_id AND j.source_recording_id=r.id AND j.file_sha256=r.sha256) ORDER BY c.created_at LIMIT 100",
        [tenantId,row.automatic_since,row.threshold_seconds])).rows;
      for(const candidate of candidates)await this.enqueue(client,row,candidate,'automatic',null);
    });
  }
  private async candidate(client:PoolClient,tenantId:string,callId:string):Promise<RecordingCandidate|null>{
    return (await client.query<RecordingCandidate>('SELECT '+candidateColumns+' FROM call_events c '+recordingJoin+' WHERE c.tenant_id=$1 AND c.id=$2',[tenantId,callId])).rows[0]??null;
  }
  async claim(tenantId:string,workerId:string):Promise<ClaimedTranscription|null>{
    if(!workerEnabled())return null;
    return this.database.inTenantTransaction(tenantId,async client=>{
      const row=await this.settings(client,tenantId,true);
      if(!row||this.policyReason(row,'manual'))return null;
      const job=(await client.query("SELECT * FROM call_transcriptions WHERE tenant_id=$1 AND status IN ('queued','retryable_failure') AND available_at<=now() AND attempts<$2 AND dispatch_started_at IS NULL ORDER BY available_at,created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED",[tenantId,MAX_ATTEMPTS])).rows[0];
      if(!job)return null;
      if(this.policyReason(row,job.mode)||job.config_version!==row.config_version||job.credential_version!==row.credential_version){
        await this.closeJob(client,tenantId,job.id,'cancelled','settings_changed');return null;
      }
      const candidate=await this.candidate(client,tenantId,job.call_id);
      if(!candidate||candidate.sha256!==job.file_sha256||candidate.recording_id!==job.recording_id||callEligibility(candidate,row.threshold_seconds)){
        await this.closeJob(client,tenantId,job.id,'permanent_failure','invalid_recording');return null;
      }
      await client.query("UPDATE call_transcriptions SET status='processing',reason=NULL,attempts=attempts+1,worker_id=$3,lease_until=now()+make_interval(secs=>$4),updated_at=now() WHERE tenant_id=$1 AND id=$2",[tenantId,job.id,workerId,LEASE_SECONDS]);
      return {id:job.id,tenantId,workerId,callId:candidate.id,recordingId:candidate.recording_id!,fileSha256:candidate.sha256!,storagePath:candidate.file_path!,mimeType:candidate.mime_type!,sizeBytes:Number(candidate.size_bytes),durationSeconds:candidate.duration_seconds,model:job.model,language:job.language};
    });
  }
  async authorizeDispatch(tenantId:string,jobId:string,workerId:string,actualSeconds:number):Promise<{apiKey:string}|null>{
    if(!workerEnabled())return null;
    return this.database.inTenantTransaction(tenantId,async client=>{
      // Every reservation and release serializes on the settings row.
      const row=await this.settings(client,tenantId,true),job=await this.lockJob(client,tenantId,jobId,workerId);
      if(!job||job.dispatch_started_at)return null;
      if(!row||this.policyReason(row,job.mode)||job.config_version!==row.config_version||job.credential_version!==row.credential_version){
        await this.closeJob(client,tenantId,job.id,'cancelled','settings_changed');return null;
      }
      // Tenant suspension or a manual requester's revoked membership may
      // occur while the worker is validating audio. Recheck before dispatch.
      const tenantActive=(await client.query("SELECT 1 FROM tenants WHERE id=$1 AND status IN ('setup','trial','active','past_due')",[tenantId])).rowCount;
      const requesterActive=job.mode!=='manual'||(await client.query("SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=$1 AND m.user_id=$2 AND m.status='active' AND m.role IN ('owner','admin') AND u.status='active'",[tenantId,job.requested_by])).rowCount;
      if(!tenantActive||!requesterActive){await this.closeJob(client,tenantId,job.id,'cancelled','authorization_revoked');return null;}
      const candidate=await this.candidate(client,tenantId,job.call_id);
      if(!candidate||callEligibility(candidate,row.threshold_seconds)||candidate.recording_id!==job.recording_id||candidate.sha256!==job.file_sha256){
        await this.closeJob(client,tenantId,job.id,'permanent_failure','invalid_recording');return null;
      }
      if(!Number.isSafeInteger(actualSeconds)||actualSeconds<=0||actualSeconds>86400){
        await this.closeJob(client,tenantId,job.id,'permanent_failure','invalid_recording');return null;
      }
      const usage=await this.usage(client,tenantId);
      if(!budgetAllows(row.monthly_limit_seconds,usage.usedSeconds,usage.reservedSeconds,actualSeconds)){
        await this.closeJob(client,tenantId,job.id,'quota_exceeded','quota_exceeded');return null;
      }
      let apiKey:string;
      try {apiKey=decryptCredential(tenantId,row.credential_version!,row.credential_ciphertext!);}
      catch{await this.pauseCredential(client,row);await this.closeJob(client,tenantId,job.id,'permanent_failure','credential_unverified');return null;}
      const reservation=await client.query("INSERT INTO transcription_usage(tenant_id,job_id,month_start,reserved_seconds,state) VALUES ($1,$2,"+monthExpression+",$3,'reserved') ON CONFLICT(tenant_id,job_id) DO UPDATE SET month_start=excluded.month_start,reserved_seconds=excluded.reserved_seconds,state='reserved',updated_at=now() WHERE transcription_usage.state='released' RETURNING job_id",[tenantId,jobId,actualSeconds]);
      if(!reservation.rowCount){
        await this.closeJob(client,tenantId,job.id,'needs_review','dispatch_uncertain');return null;
      }
      await client.query('UPDATE call_transcriptions SET dispatch_started_at=now(),lease_until=now()+make_interval(secs=>$3),updated_at=now() WHERE tenant_id=$1 AND id=$2',[tenantId,jobId,LEASE_SECONDS]);
      return {apiKey};
    });
  }
  private async lockJob(client:PoolClient,tenantId:string,jobId:string,workerId:string){
    return (await client.query("SELECT * FROM call_transcriptions WHERE tenant_id=$1 AND id=$2 AND status='processing' AND worker_id=$3 AND lease_until>now() FOR UPDATE",[tenantId,jobId,workerId])).rows[0]??null;
  }
  private async closeJob(client:PoolClient,tenantId:string,jobId:string,status:string,reason:string){
    await client.query('UPDATE call_transcriptions SET status=$3,reason=$4,worker_id=NULL,lease_until=NULL,updated_at=now() WHERE tenant_id=$1 AND id=$2',[tenantId,jobId,status,reason]);
  }
  private async release(client:PoolClient,tenantId:string,jobId:string){
    await client.query("UPDATE transcription_usage SET reserved_seconds=0,state='released',updated_at=now() WHERE tenant_id=$1 AND job_id=$2 AND state='reserved'",[tenantId,jobId]);
  }
  private async markUnknown(client:PoolClient,tenantId:string,jobId:string){
    await client.query("UPDATE transcription_usage SET state='unknown',updated_at=now() WHERE tenant_id=$1 AND job_id=$2 AND state='reserved'",[tenantId,jobId]);
  }
  private async pauseCredential(client:PoolClient,row:SettingsRow){
    const disabled=(await client.query<SettingsRow>('UPDATE transcription_settings SET enabled=false,automatic_enabled=false,automatic_since=NULL,verified_at=NULL,updated_at=now() WHERE tenant_id=$1 RETURNING *',[row.tenant_id])).rows[0];
    await this.cancelUndispatched(client,disabled);
  }
  async finish(tenantId:string,jobId:string,workerId:string,result:TranscriptionResult):Promise<void>{
    await this.database.inTenantTransaction(tenantId,async client=>{
      // Complete and account for in-flight work even when subsequently disabled.
      await this.settings(client,tenantId,true);
      const job=await this.lockJob(client,tenantId,jobId,workerId);
      if(!job?.dispatch_started_at)return;
      if(!result.text?.trim()||result.text.length>2_000_000||!Array.isArray(result.words)||result.words.length>200_000||result.words.some(w=>typeof w.word!=='string'||w.word.length>1000||!Number.isFinite(w.start)||!Number.isFinite(w.end)||w.start<0||w.end<w.start)){
        await this.markUnknown(client,tenantId,jobId);
        await this.closeJob(client,tenantId,jobId,'needs_review','provider_invalid_response');return;
      }
      const finalized=await client.query("UPDATE transcription_usage SET consumed_seconds=reserved_seconds,reserved_seconds=0,state='consumed',updated_at=now() WHERE tenant_id=$1 AND job_id=$2 AND state='reserved' RETURNING job_id",[tenantId,jobId]);
      if(!finalized.rowCount){await this.closeJob(client,tenantId,jobId,'needs_review','dispatch_uncertain');return;}
      await client.query("UPDATE call_transcriptions SET status='completed',reason=$3,transcript_text=$4,words=$5,provider_request_id=$6,worker_id=NULL,lease_until=NULL,completed_at=now(),updated_at=now() WHERE tenant_id=$1 AND id=$2",[tenantId,jobId,result.incomplete?'incomplete_recording':null,result.text,JSON.stringify(result.words),result.providerRequestId?.slice(0,200)??null]);
    });
  }
  async fail(tenantId:string,jobId:string,workerId:string,failure:TranscriptionFailure):Promise<void>{
    await this.database.inTenantTransaction(tenantId,async client=>{
      const settings=await this.settings(client,tenantId,true),job=await this.lockJob(client,tenantId,jobId,workerId);
      if(!job)return;
      const reason=safeFailureReasons.has(failure.reason)?failure.reason:'dispatch_uncertain';
      const definitelyRejected=['provider_auth','provider_rate_limited','provider_rejected_audio'].includes(reason);
      if(job.dispatch_started_at&&(failure.kind==='unknown'||!definitelyRejected)){
        await this.markUnknown(client,tenantId,jobId);
        await this.closeJob(client,tenantId,jobId,'needs_review',reason);return;
      }
      await this.release(client,tenantId,jobId);
      if(failure.kind==='auth'&&settings&&settings.credential_version===job.credential_version)await this.pauseCredential(client,settings);
      if(failure.kind==='retryable'&&job.attempts<MAX_ATTEMPTS&&settings&&!this.policyReason(settings,job.mode)&&settings.config_version===job.config_version){
        const delay=30*2**(job.attempts-1);
        await client.query("UPDATE call_transcriptions SET status='retryable_failure',reason=$3,dispatch_started_at=NULL,worker_id=NULL,lease_until=NULL,available_at=now()+make_interval(secs=>$4),updated_at=now() WHERE tenant_id=$1 AND id=$2",[tenantId,jobId,reason,delay]);
      }else await this.closeJob(client,tenantId,jobId,failure.kind==='unknown'?'needs_review':'permanent_failure',reason);
    });
  }
}
