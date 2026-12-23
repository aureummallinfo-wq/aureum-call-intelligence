import { ValidationPipe, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { CartesiaProvider } from '../src/transcription/cartesia.provider';
import { TranscriptionService } from '../src/transcription/transcription.service';

type Fixture = { id:string; slug:string; token:string; deviceId:string; deviceToken:string };

describe('Manual transcript correction integration (isolated DB only)', () => {
  let app:INestApplication, db:DatabaseService, core:TranscriptionService, a:Fixture, b:Fixture;
  const fixtureTenants:Fixture[]=[];
  const mockedProvider = {testConnection:jest.fn().mockResolvedValue(undefined),transcribe:jest.fn()};
  const original = {feature:process.env.TRANSCRIPTION_ENABLED,worker:process.env.TRANSCRIPTION_WORKER_ENABLED};
  const auth = (tenant:Fixture) => ({ Authorization:'Bearer '+tenant.token,'X-Tenant-Id':tenant.id });
  const get = (tenant:Fixture,path:string) => request(app.getHttpServer()).get('/v1/transcriptions'+path).set(auth(tenant));
  const post = (tenant:Fixture,path:string,body:object) => request(app.getHttpServer()).post('/v1/transcriptions'+path).set(auth(tenant)).send(body);
  const put = (tenant:Fixture,body:object) => request(app.getHttpServer()).put('/v1/transcriptions/settings').set(auth(tenant)).send(body);

  async function fixture():Promise<Fixture> {
    const uid=randomUUID();
    const signup=await request(app.getHttpServer()).post('/v1/auth/signup').send({email:`qa-corrections-${uid}@example.com`,password:'testpass123',displayName:'QA Owner',companyName:'QA '+uid,slug:'qa-'+uid}).expect(201);
    const tenant:Fixture={id:signup.body.tenant.id,slug:signup.body.tenant.slug,token:signup.body.accessToken,deviceId:'',deviceToken:''};
    fixtureTenants.push(tenant);
    const employees=await request(app.getHttpServer()).get('/v1/employees').set(auth(tenant)).expect(200);
    const code=await request(app.getHttpServer()).post('/v1/devices/enrollment-code').set(auth(tenant)).send({employeeId:employees.body.data[0].id}).expect(201);
    const device=await request(app.getHttpServer()).post('/v1/devices/enroll').set(auth(tenant)).send({tenantSlug:tenant.slug,enrollmentCode:code.body.code,deviceModel:'QA',manufacturer:'QA',androidVersion:'14',appVersion:'1.0.0',appBuildNumber:1,simCount:1}).expect(200);
    tenant.deviceId=device.body.deviceId;tenant.deviceToken=device.body.deviceToken;
    return tenant;
  }
  async function call(tenant:Fixture):Promise<string> {
    const eventId=randomUUID(),endedAt=new Date(),occurredAt=new Date(endedAt.getTime()-181000);
    const events={events:[{eventId,sourceCallId:'qa-'+eventId,occurredAt:occurredAt.toISOString(),endedAt:endedAt.toISOString(),durationSeconds:181,direction:'incoming',result:'connected',remoteNumberState:'present',remoteNumberE164:'+923001234567',hasRecording:true,simEvidence:{source:'phone_account',confidence:'high'}}]};
    const result=await request(app.getHttpServer()).post('/v1/calls/batch').set('X-Tenant-Id',tenant.id).set('X-Device-Id',tenant.deviceId).set('X-Device-Token',tenant.deviceToken).set('Idempotency-Key',randomUUID()).attach('events',Buffer.from(JSON.stringify(events)),{filename:'events.json',contentType:'application/json'}).attach('recording_'+eventId,Buffer.from('synthetic-correction-fixture-'+eventId),{filename:'fixture.m4a',contentType:'audio/mp4'}).expect(200);
    return result.body.acknowledgements[0].callId;
  }

  beforeAll(async()=>{
    // Refuse accidental execution on production or any external database. This
    // suite creates synthetic tenants and operates only on its own fixture rows.
    if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL||!process.env.REDIS_URL)throw new Error('Dedicated local integration test services are required');
    const pg=new URL(process.env.DATABASE_URL),redis=new URL(process.env.REDIS_URL);
    if(!['localhost','127.0.0.1','[::1]'].includes(pg.hostname)||pg.pathname!=='/aureum_test'||!['localhost','127.0.0.1','[::1]'].includes(redis.hostname))throw new Error('Refusing non-isolated transcript correction integration services');
    process.env.TRANSCRIPTION_ENABLED='true';process.env.TRANSCRIPTION_WORKER_ENABLED='true';
    const mod=await Test.createTestingModule({imports:[AppModule]}).overrideProvider(CartesiaProvider).useValue(mockedProvider).compile();
    app=mod.createNestApplication();app.setGlobalPrefix('v1');app.useGlobalPipes(new ValidationPipe({whitelist:true,transform:true,forbidNonWhitelisted:true}));
    await app.init();db=app.get(DatabaseService);core=app.get(TranscriptionService);a=await fixture();b=await fixture();
  },60000);
  afterAll(async()=>{
    try{
      // Only this suite's synthetic owners may be changed. This allows the
      // real worker smoke test to retain its strict pre-existing-tenant guard
      // regardless of Jest's suite order, including partially failed setup.
      if(app){
        const cleanup=await Promise.allSettled(fixtureTenants.map(async tenant=>{
          const {body}=await get(tenant,'/settings').expect(200);
          if(body.enabled||body.automaticEnabled)await put(tenant,{enabled:false,automaticEnabled:false}).expect(200);
        }));
        const failures=cleanup.filter(result=>result.status==='rejected');
        if(failures.length)throw new AggregateError(failures.map(result=>result.reason),'Failed to disable owned QA correction tenants');
      }
    }finally{try{await app?.close();}finally{
      if(original.feature===undefined)delete process.env.TRANSCRIPTION_ENABLED;else process.env.TRANSCRIPTION_ENABLED=original.feature;
      if(original.worker===undefined)delete process.env.TRANSCRIPTION_WORKER_ENABLED;else process.env.TRANSCRIPTION_WORKER_ENABLED=original.worker;
    }}
  },30000);

  it('keeps original and corrections immutable, rejects stale edits, isolates tenants, and never changes usage',async()=>{
    await put(a,{apiKey:'synthetic-qa-correction-key-not-real',consentConfirmed:true,monthlyLimitSeconds:2000}).expect(200);
    await post(a,'/settings/test',{acknowledgeProviderRequest:true}).expect(201);
    await put(a,{enabled:true}).expect(200);
    const callId=await call(a),path='/call/'+callId;
    const jobId=(await post(a,path,{acknowledgeProviderRequest:true}).expect(201)).body.id;
    const base={jobId,requestId:randomUUID(),expectedVersion:0,text:'Corrected synthetic Urdu متن',acknowledgeCorrection:true};
    await post(a,path+'/corrections',base).expect(409);
    const claim=await core.claim(a.id,'corrections-qa');expect(claim?.id).toBe(jobId);
    expect(await core.authorizeDispatch(a.id,jobId,'corrections-qa',181)).toBeTruthy();
    const words=[{word:'Synthetic',start:0,end:0.5}];
    await core.finish(a.id,jobId,'corrections-qa',{text:'Synthetic provider original',words});
    const usage=(await get(a,'/settings').expect(200)).body.usedSeconds;
    await post(a,path+'/corrections',{...base,acknowledgeCorrection:false}).expect(400);
    await post(a,path+'/corrections',{...base,text:'   '}).expect(400);
    await post(a,path+'/corrections',{...base,text:'\u0000'}).expect(400);
    await post(a,path+'/corrections',{...base,text:'x'.repeat(20001)}).expect(400);
    await post(a,path+'/corrections',{...base,text:'Synthetic provider original'}).expect(409);
    await post(b,path+'/corrections',base).expect(404);

    const other={...base,requestId:randomUUID(),text:'Other corrected fixture'};
    const results=await Promise.all([post(a,path+'/corrections',base),post(a,path+'/corrections',other)]);
    expect(results.map(r=>r.status).sort()).toEqual([201,409]);
    const winner=results[0].status===201?base:other;
    const first=(await post(a,path+'/corrections',winner).expect(201)).body;
    expect(first).toMatchObject({id:winner.requestId,version:1});expect(first.text).toBeUndefined();
    await post(a,path+'/corrections',{...winner,text:'Cannot change replay'}).expect(409);
    const secondInput={...base,requestId:randomUUID(),expectedVersion:1,text:'Final corrected search target'};
    const second=(await post(a,path+'/corrections',secondInput).expect(201)).body;
    expect(second.version).toBe(2);
    const latest=(await get(a,path+'?jobId='+jobId).expect(200)).body.job;
    expect(latest).toMatchObject({text:secondInput.text,originalText:'Synthetic provider original',words,correctionVersion:2,correctionId:second.id});
    const history=(await get(a,path+'/corrections?jobId='+jobId).expect(200)).body;
    expect(history.total).toBe(2);expect(history.data.map((x:any)=>x.version)).toEqual([2,1]);expect(history.data.every((x:any)=>x.text===undefined)).toBe(true);
    expect((await get(a,path+'/corrections/'+first.id+'?jobId='+jobId).expect(200)).body.text).toBe(winner.text);
    expect((await get(a,path+'/export?jobId='+jobId).expect(200)).body.text).toBe(secondInput.text);
    expect((await get(a,path+'/export?jobId='+jobId+'&source=original').expect(200)).body.text).toBe('Synthetic provider original');
    expect((await get(a,path+'/export?jobId='+jobId+'&correctionId='+first.id).expect(200)).body.text).toBe(winner.text);
    expect((await post(a,'/query',{search:secondInput.text}).expect(201)).body.total).toBe(1);
    expect((await post(a,'/query',{search:'Synthetic provider original'}).expect(201)).body.total).toBe(0);
    await get(b,path+'/corrections?jobId='+jobId).expect(404);
    await get(b,path+'/corrections/'+first.id+'?jobId='+jobId).expect(404);
    await get(b,path+'/export?jobId='+jobId+'&correctionId='+first.id).expect(404);
    expect((await post(b,'/query',{search:secondInput.text}).expect(201)).body.total).toBe(0);

    const email='qa-correction-agent-'+randomUUID()+'@example.com';
    const invite=await request(app.getHttpServer()).post('/v1/employees/invite').set(auth(a)).send({email,displayName:'QA Agent',role:'agent'}).expect(201);
    const login=await request(app.getHttpServer()).post('/v1/auth/login').send({email,password:invite.body.tempPassword,tenantSlug:a.slug}).expect(200);
    const agent={...a,token:login.body.accessToken};
    await post(agent,path+'/corrections',{...base,requestId:randomUUID(),expectedVersion:2}).expect(403);
    await get(agent,path+'/corrections?jobId='+jobId).expect(404);
    await get(agent,path+'/export?jobId='+jobId).expect(403);

    expect((await db.tenantQuery(b.id,'SELECT id FROM transcription_corrections WHERE job_id=$1',[jobId])).rowCount).toBe(0);
    expect((await db.query('SELECT id FROM transcription_corrections WHERE job_id=$1',[jobId])).rowCount).toBe(0);
    await expect(db.tenantQuery(a.id,'UPDATE transcription_corrections SET corrected_text=$1 WHERE job_id=$2',['fixture overwrite',jobId])).rejects.toMatchObject({code:'42501'});
    await expect(db.tenantQuery(a.id,'DELETE FROM transcription_corrections WHERE job_id=$1',[jobId])).rejects.toMatchObject({code:'42501'});
    const provider=(await db.tenantQuery(a.id,'SELECT transcript_text,words FROM call_transcriptions WHERE id=$1',[jobId])).rows[0];
    expect(provider).toEqual({transcript_text:'Synthetic provider original',words});
    expect((await get(a,'/settings').expect(200)).body.usedSeconds).toBe(usage);
    expect(mockedProvider.transcribe).not.toHaveBeenCalled();
    const audit=await db.tenantQuery(a.id,"SELECT action,details FROM audit_logs WHERE resource_id=$1 AND action='transcript_corrected'",[jobId]);
    expect(audit.rows).toHaveLength(2);expect(audit.rows.every(r=>JSON.stringify(r.details)==='{}')).toBe(true);
  },60000);
});
