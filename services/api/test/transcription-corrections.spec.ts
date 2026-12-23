import { randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AccessTokenPayload } from '../src/auth/jwt.service';
import { DatabaseService } from '../src/database/database.service';
import { CartesiaProvider } from '../src/transcription/cartesia.provider';
import { TranscriptCorrectionDto } from '../src/transcription/transcription.dto';
import { TranscriptionService } from '../src/transcription/transcription.service';

const user:AccessTokenPayload={sub:randomUUID(),tenantId:randomUUID(),membershipId:randomUUID(),role:'owner'};
const callId=randomUUID(),jobId=randomUUID();
const request = ():TranscriptCorrectionDto=>({jobId,requestId:randomUUID(),text:'Corrected fixture متن',expectedVersion:0,acknowledgeCorrection:true});

function fixture({role='owner',scoped=true,completed=true,latest=null,replay=null}:{role?:string;scoped?:boolean;completed?:boolean;latest?:any;replay?:any}={}){
  const query=jest.fn(async(sql:string,params:any[])=>{
    if(sql.startsWith('SELECT m.role '))return {rows:[{role}]};
    if(sql.includes('FROM call_events c'))return {rows:scoped?[{id:callId}]:[]};
    if(sql.startsWith('SELECT id,status,transcript_text FROM call_transcriptions'))return {rows:[{id:jobId,status:completed?'completed':'queued',transcript_text:completed?'Original fixture':null}]};
    if(sql.startsWith('SELECT id,version,created_at AS'))return {rows:replay?[replay]:[]};
    if(sql.startsWith('SELECT version,corrected_text'))return {rows:latest?[latest]:[]};
    if(sql.startsWith('INSERT INTO transcription_corrections'))return {rows:[{id:params[2],version:params[3],correctedBy:params[5]}]};
    if(sql.startsWith('INSERT INTO audit_logs'))return {rows:[]};
    throw new Error('Unexpected query');
  });
  const database={inTenantTransaction:jest.fn(async(_:string,fn:(c:{query:typeof query})=>Promise<unknown>)=>fn({query}))};
  const provider={transcribe:jest.fn(),testConnection:jest.fn()};
  const service=new TranscriptionService(database as unknown as DatabaseService,provider as unknown as CartesiaProvider);
  return {service,query,database,provider};
}

describe('Manual transcript correction contract',()=>{
  it('validates explicit acknowledgement, UUIDs, numeric base revision and text length',()=>{
    expect(validateSync(plainToInstance(TranscriptCorrectionDto,request()))).toEqual([]);
    for(const patch of [{requestId:'invalid'},{jobId:null},{acknowledgeCorrection:false},{expectedVersion:-1},{expectedVersion:100},{text:'x'.repeat(20001)}])expect(validateSync(plainToInstance(TranscriptCorrectionDto,{...request(),...patch})).length).toBeGreaterThan(0);
  });
  it.each(['   ','\u0000','X\u0001Y','\uD800'])('rejects blank/invalid content without querying the database',async(text)=>{
    const f=fixture();
    await expect(f.service.correctCall(user,callId,{...request(),text})).rejects.toBeInstanceOf(BadRequestException);
    expect(f.database.inTenantTransaction).not.toHaveBeenCalled();
  });
  it('appends only the corrected overlay and metadata audit, using a parent lock and no provider calls',async()=>{
    const input=request(),f=fixture();
    expect(await f.service.correctCall(user,callId,input)).toMatchObject({id:input.requestId,version:1,correctedBy:user.sub});
    expect(f.database.inTenantTransaction).toHaveBeenCalledWith(user.tenantId,expect.any(Function));
    expect(f.query.mock.calls.some(([sql])=>sql.includes('call_transcriptions')&&sql.endsWith('FOR UPDATE'))).toBe(true);
    const writes=f.query.mock.calls.filter(([sql])=>/^(INSERT|UPDATE|DELETE)/.test(sql));
    expect(writes).toHaveLength(2);
    expect(writes[0][0]).toContain('INSERT INTO transcription_corrections');
    expect(writes[0][1]).toEqual([user.tenantId,jobId,input.requestId,1,input.text,user.sub]);
    expect(writes[1][0]).toContain('INSERT INTO audit_logs');
    expect(writes[1][1]).not.toContain(input.text);
    expect(f.provider.transcribe).not.toHaveBeenCalled();expect(f.provider.testConnection).not.toHaveBeenCalled();
  });
  it('returns exact idempotent replays but never changes their content or actor',async()=>{
    const input=request(),replay={id:input.requestId,version:1,correctedBy:user.sub,text:input.text};
    const f=fixture({replay});
    expect(await f.service.correctCall(user,callId,input)).toEqual({id:input.requestId,version:1,correctedBy:user.sub});
    expect(f.query.mock.calls.some(([sql])=>sql.startsWith('INSERT'))).toBe(false);
    await expect(f.service.correctCall(user,callId,{...input,text:'Another correction'})).rejects.toBeInstanceOf(ConflictException);
    const differentActor=fixture({replay:{...replay,correctedBy:randomUUID()}});
    await expect(differentActor.service.correctCall(user,callId,input)).rejects.toBeInstanceOf(ConflictException);
  });
  it('rejects non-owner/admin, out-of-scope, unfinished, stale, and unchanged requests',async()=>{
    await expect(fixture({role:'agent'}).service.correctCall({...user,role:'agent'},callId,request())).rejects.toBeInstanceOf(ForbiddenException);
    await expect(fixture({scoped:false}).service.correctCall(user,callId,request())).rejects.toBeInstanceOf(NotFoundException);
    await expect(fixture({completed:false}).service.correctCall(user,callId,request())).rejects.toBeInstanceOf(ConflictException);
    await expect(fixture({latest:{version:1,corrected_text:'Earlier edit'}}).service.correctCall(user,callId,request())).rejects.toBeInstanceOf(ConflictException);
    await expect(fixture().service.correctCall(user,callId,{...request(),text:'Original fixture'})).rejects.toBeInstanceOf(ConflictException);
  });
});
