import { ValidationPipe, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path = require('node:path');
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { AudioPayload, CartesiaProvider } from '../src/transcription/cartesia.provider';
import { TranscriptionService } from '../src/transcription/transcription.service';
import { startWorker } from '../src/transcription/transcription-worker';

interface TenantFixture { token:string; id:string; slug:string; deviceId:string; deviceToken:string; }

// Runs against the real PostgreSQL 16 restricted runtime and Redis CI services.
// Cartesia is mocked; no live key, real audio or network call is ever required.
describe('Transcription durable queue, usage, revisions and tenant isolation',()=>{
  let app:INestApplication, db:DatabaseService, core:TranscriptionService, a:TenantFixture,b:TenantFixture;
  const fixtureTenants:TenantFixture[]=[];
  const mockProvider={testConnection:jest.fn().mockResolvedValue(undefined),transcribe:jest.fn()};
  const original={feature:process.env.TRANSCRIPTION_ENABLED,worker:process.env.TRANSCRIPTION_WORKER_ENABLED,storage:process.env.RECORDING_STORAGE_PATH};
  let recordingRoot:string|undefined;
  const key='fixture-credential-not-real-0001';
  const auth=(tenant:TenantFixture)=>({Authorization:'Bearer '+tenant.token,'X-Tenant-Id':tenant.id});
  const endpoint='/v1/transcriptions';
  const put=(tenant:TenantFixture,body:object)=>request(app.getHttpServer()).put(endpoint+'/settings').set(auth(tenant)).send(body);
  const post=(tenant:TenantFixture,path:string,body:object)=>request(app.getHttpServer()).post(endpoint+path).set(auth(tenant)).send(body);
  const get=(tenant:TenantFixture,path:string)=>request(app.getHttpServer()).get(endpoint+path).set(auth(tenant));

  async function fixture():Promise<TenantFixture>{
    const id=randomUUID();
    const signup=await request(app.getHttpServer()).post('/v1/auth/signup').send({email:'transcription-'+id+'@example.com',password:'testpass123',displayName:'QA Owner',companyName:'QA '+id,slug:'qa-'+id}).expect(201);
    const tenant={token:signup.body.accessToken,id:signup.body.tenant.id,slug:signup.body.tenant.slug,deviceId:'',deviceToken:''};
    fixtureTenants.push(tenant);
    const employees=await request(app.getHttpServer()).get('/v1/employees').set(auth(tenant)).expect(200);
    const code=await request(app.getHttpServer()).post('/v1/devices/enrollment-code').set(auth(tenant)).send({employeeId:employees.body.data[0].id}).expect(201);
    const device=await request(app.getHttpServer()).post('/v1/devices/enroll').set(auth(tenant)).send({tenantSlug:tenant.slug,enrollmentCode:code.body.code,deviceModel:'QA',manufacturer:'QA',androidVersion:'14',appVersion:'1.0.0',appBuildNumber:1,simCount:1}).expect(200);
    tenant.deviceId=device.body.deviceId;tenant.deviceToken=device.body.deviceToken;
    return tenant;
  }
  async function call(tenant:TenantFixture,durationSeconds:number,result='connected',recorded=true,recordingBytes?:Buffer,retry=false):Promise<string>{
    const eventId=randomUUID(),endedAt=new Date(),occurredAt=new Date(endedAt.getTime()-durationSeconds*1000);
    const events={events:[{eventId,sourceCallId:'qa-'+eventId,occurredAt:occurredAt.toISOString(),endedAt:endedAt.toISOString(),durationSeconds,direction:'incoming',result,remoteNumberState:'present',remoteNumberE164:'+923001234567',hasRecording:recorded,simEvidence:{source:'phone_account',confidence:'high'}}]};
    const batchKey=randomUUID();
    const bytes=recordingBytes??Buffer.from('synthetic-storage-fixture-'+eventId);
    const upload=()=>{
      const payload=request(app.getHttpServer()).post('/v1/calls/batch').set('X-Tenant-Id',tenant.id).set('X-Device-Id',tenant.deviceId).set('X-Device-Token',tenant.deviceToken).set('Idempotency-Key',batchKey).attach('events',Buffer.from(JSON.stringify(events)),{filename:'events.json',contentType:'application/json'});
      if(recorded)payload.attach('recording_'+eventId,bytes,{filename:'fixture.m4a',contentType:'audio/mp4'});
      return payload;
    };
    const response=await upload().expect(200);
    const ack=response.body.acknowledgements[0];
    expect(ack).toMatchObject({eventId,status:'accepted',recordingStored:recorded});
    if(retry){
      const replay=await upload().expect(200);
      expect(replay.body.acknowledgements).toHaveLength(1);
      expect(replay.body.acknowledgements[0]).toMatchObject({eventId,callId:ack.callId,status:'duplicate',recordingStored:recorded});
    }
    return ack.callId;
  }

  async function staff(owner:TenantFixture,role:'manager'|'agent'){
    const email='qa-staff-'+randomUUID()+'@example.com';
    const invite=await request(app.getHttpServer()).post('/v1/employees/invite').set(auth(owner)).send({email,displayName:'QA '+role,role}).expect(201);
    const login=await request(app.getHttpServer()).post('/v1/auth/login').send({email,password:invite.body.tempPassword,tenantSlug:owner.slug}).expect(200);
    const user:TenantFixture={...owner,token:login.body.accessToken,deviceId:'',deviceToken:''};
    return {user,employeeId:invite.body.employeeId};
  }

  beforeAll(async()=>{
    // These tests create synthetic tenants. Refuse production or ambiguous
    // endpoints, even if somebody accidentally supplies a production .env.
    const database=new URL(process.env.DATABASE_URL??'http://invalid');
    const redis=new URL(process.env.REDIS_URL??'http://invalid');
    const loopback=(host:string)=>['localhost','127.0.0.1','[::1]'].includes(host);
    if(process.env.NODE_ENV!=='test'||!['postgres:','postgresql:'].includes(database.protocol)||
      !loopback(database.hostname)||!/^\/[a-z][a-z0-9_]*_test$/.test(database.pathname)||database.search||database.hash||
      redis.protocol!=='redis:'||!loopback(redis.hostname)||!['','/','/0'].includes(redis.pathname)||redis.search||redis.hash||
      process.env.STORAGE_BACKEND!=='local'){
      throw new Error('Integration QA requires a local *_test PostgreSQL database, dedicated loopback Redis DB 0, and local storage');
    }
    // Never write fixtures into a pre-existing (possibly production) media path.
    recordingRoot=await mkdtemp(path.join(tmpdir(),'aureum-transcription-integration-qa-'));
    process.env.RECORDING_STORAGE_PATH=recordingRoot;
    process.env.TRANSCRIPTION_ENABLED='true';
    process.env.TRANSCRIPTION_WORKER_ENABLED='true';
    const mod=await Test.createTestingModule({imports:[AppModule]}).overrideProvider(CartesiaProvider).useValue(mockProvider).compile();
    app=mod.createNestApplication();
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(new ValidationPipe({whitelist:true,transform:true,forbidNonWhitelisted:true}));
    await app.init();
    db=app.get(DatabaseService);core=app.get(TranscriptionService);
    a=await fixture();b=await fixture();
  },60000);
  afterAll(async()=>{
    try{
      // Jest may execute either integration suite first. Disable only owners
      // created by this guarded suite, even when a test/setup failed midway.
      // Leave the worker's refusal to process other enabled tenants intact.
      if(app){
        const cleanup=await Promise.allSettled(fixtureTenants.map(async tenant=>{
          const {body}=await get(tenant,'/settings').expect(200);
          if(body.enabled||body.automaticEnabled)await put(tenant,{enabled:false,automaticEnabled:false}).expect(200);
        }));
        const failures=cleanup.filter(result=>result.status==='rejected');
        if(failures.length)throw new AggregateError(failures.map(result=>result.reason),'Failed to disable owned QA transcription tenants');
      }
    }finally{try{await app?.close();}finally{
      if(original.feature===undefined)delete process.env.TRANSCRIPTION_ENABLED;else process.env.TRANSCRIPTION_ENABLED=original.feature;
      if(original.worker===undefined)delete process.env.TRANSCRIPTION_WORKER_ENABLED;else process.env.TRANSCRIPTION_WORKER_ENABLED=original.worker;
      if(original.storage===undefined)delete process.env.RECORDING_STORAGE_PATH;else process.env.RECORDING_STORAGE_PATH=original.storage;
      // Clean only UUID-named fixture folders and files in the temporary root
      // we created above; never recursively delete an arbitrary storage path.
      if(recordingRoot){
        for(const folder of await readdir(recordingRoot,{withFileTypes:true})){
          if(!folder.isDirectory()||!/^[0-9a-f-]{36}$/i.test(folder.name))continue;
          const directory=path.join(recordingRoot,folder.name);
          for(const file of await readdir(directory,{withFileTypes:true})){
            if(file.isFile()&&/^[0-9a-f-]{36}\.(m4a|ogg)$/i.test(file.name))await unlink(path.join(directory,file.name));
          }
          await rmdir(directory);
        }
        await rmdir(recordingRoot);
      }
    }}
  },30000);

  // Exercise the production startWorker implementation (including its actual
  // BullMQ recurring scheduler), real PostgreSQL/RLS, local storage and decoder.
  // Redis DB 15 is reserved for this smoke test; DB 0 and existing queues are
  // never cleared. The CI runner supplies a fresh isolated Redis instance.
  it('runs recurring BullMQ transcription ticks through real Redis and PostgreSQL without external provider traffic',async()=>{
    const redisUrl=new URL(process.env.REDIS_URL!);
    const originalRedis=process.env.REDIS_URL!;
    redisUrl.pathname='/15';
    const connection={host:redisUrl.hostname.replace(/^\[|\]$/g,''),port:Number(redisUrl.port||6379),db:15,
      username:redisUrl.username?decodeURIComponent(redisUrl.username):undefined,
      password:redisUrl.password?decodeURIComponent(redisUrl.password):undefined,
      maxRetriesPerRequest:1,connectTimeout:5000,retryStrategy:()=>null};
    // Own a raw, lazy client for the QA guard and cleanup, separate from the
    // actual BullMQ worker/queue connections created by startWorker().
    // This preserves an initialization error instead of masking it with a
    // BullMQ RedisConnection.close() call before its internal driver exists.
    const redis=new Redis({...connection,lazyConnect:true});
    redis.on('error',()=>undefined);
    let monitor:Queue|undefined,stopWorker:(()=>Promise<void>)|undefined;
    let workerTenant:TenantFixture|undefined,sampleDirectory:string|undefined,sampleFile:string|undefined;
    let isolatedQueue=false;
    const queueName='aureum-transcription-reconcile',schedulerId='transcription-reconciliation-v1';
    const observed:{digest:string;seconds:number;incomplete:boolean;model:string;language:string;keyMatched:boolean}[]=[];
    async function keys(pattern:string){
      let cursor='0';const found:string[]=[];
      do{const page=await redis.scan(cursor,'MATCH',pattern,'COUNT',100);cursor=page[0];found.push(...page[1]);}while(cursor!=='0');
      return found;
    }
    try{
      await redis.connect();
      expect(await redis.ping()).toBe('PONG');
      if((await keys('*')).length)throw new Error('Refusing to run on non-empty Redis QA database 15');
      // The real worker enumerates all active tenants, so a dirty QA database
      // with another enabled provider configuration must not be used.
      for(const id of await db.workerTenantIds()){
        if((await db.tenantQuery(id,'SELECT 1 FROM transcription_settings WHERE enabled')).rowCount){
          throw new Error('Refusing worker smoke test with pre-existing enabled transcription tenant');
        }
      }
      isolatedQueue=true;
      workerTenant=await fixture();
      await put(workerTenant,{apiKey:key,consentConfirmed:true,monthlyLimitSeconds:1000}).expect(200);
      await post(workerTenant,'/settings/test',{acknowledgeProviderRequest:true}).expect(201);
      await put(workerTenant,{enabled:true}).expect(200);

      // Generate synthetic 181-second mono AAC locally, no customer recording.
      sampleDirectory=await mkdtemp(path.join(tmpdir(),'aureum-transcription-worker-qa-'));
      sampleFile=path.join(sampleDirectory,'synthetic.m4a');
      execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=500:sample_rate=16000:duration=181','-c:a','aac','-b:a','24k','-n',sampleFile],{windowsHide:true,timeout:25000});
      const audio=await readFile(sampleFile);
      const digest=createHash('sha256').update(audio).digest('hex');
      const callId=await call(workerTenant,181,'connected',true,audio);
      const invalidCall=await call(workerTenant,181); // corrupt container, never dispatched
      const job=(await post(workerTenant,'/call/'+callId,{acknowledgeProviderRequest:true}).expect(201)).body;
      const invalidJob=(await post(workerTenant,'/call/'+invalidCall,{acknowledgeProviderRequest:true}).expect(201)).body;
      mockProvider.transcribe.mockImplementation(async (suppliedKey:string,payload:AudioPayload,language:string,model:string)=>{
        observed.push({digest:createHash('sha256').update(payload.file).digest('hex'),seconds:payload.actualSeconds,
          incomplete:payload.incomplete,language,model,keyMatched:suppliedKey===key});
        return {text:'Synthetic scheduled worker QA transcript',words:[{word:'Synthetic',start:0,end:1}]};
      });
      expect(observed).toEqual([]);
      process.env.REDIS_URL=redisUrl.toString();
      monitor=new Queue(queueName,{connection});
      monitor.on('error',()=>undefined);
      stopWorker=await startWorker(db,core,app.get(CartesiaProvider));
      expect(await monitor.getGlobalConcurrency()).toBe(1);
      expect(await monitor.getJobScheduler(schedulerId)).toMatchObject({name:'reconcile',every:10000});

      // No direct core.claim/finish calls here: both durable jobs must be
      // processed by recurrent scheduled ticks, one valid and one rejected.
      const deadline=Date.now()+45000;
      let statuses:string[]=[];
      do{
        const result=await db.tenantQuery(workerTenant.id,'SELECT id,status FROM call_transcriptions WHERE id=ANY($1::uuid[])',[[job.id,invalidJob.id]]);
        statuses=[job.id,invalidJob.id].map(id=>result.rows.find(row=>row.id===id)?.status);
        if(statuses[0]==='completed'&&statuses[1]==='permanent_failure')break;
        await new Promise(resolve=>setTimeout(resolve,250));
      }while(Date.now()<deadline);
      expect(statuses).toEqual(['completed','permanent_failure']);
      expect(observed).toHaveLength(1);
      expect(observed[0]).toMatchObject({digest,incomplete:false,language:'ur',model:'ink-whisper',keyMatched:true});
      expect(observed[0].seconds).toBeGreaterThanOrEqual(181);
      expect(observed[0].seconds).toBeLessThanOrEqual(183);
      const completed=(await get(workerTenant,'/call/'+callId+'?jobId='+job.id).expect(200)).body.job;
      expect(completed).toMatchObject({status:'completed',text:'Synthetic scheduled worker QA transcript'});
      expect((await get(workerTenant,'/settings').expect(200)).body).toMatchObject({usedSeconds:observed[0].seconds,reservedSeconds:0});
      expect((await db.tenantQuery(b.id,'SELECT id FROM call_transcriptions WHERE id=$1',[job.id])).rowCount).toBe(0);
      await get(b,'/call/'+callId).expect(404);
      // All retained Redis jobs are identifier/audio/secret-free scheduler ticks.
      await stopWorker();stopWorker=undefined;
      expect(await monitor.getJobs(['completed'])).toHaveLength(2);
      const jobs=await monitor.getJobs(['completed','active','delayed','waiting','failed']);
      for(const item of jobs){expect(item.name).toBe('reconcile');expect(item.data).toEqual({});}
    }finally{
      try{
        await stopWorker?.();
        if(workerTenant)await put(workerTenant,{enabled:false}).expect(200);
        if(monitor)await monitor.removeJobScheduler(schedulerId);
      }finally{
        // Only our known, freshly created queue keys in the guarded empty DB 15.
        // No FLUSHDB, queue obliteration, database reset, or other queue deletion.
        try{
          await monitor?.close();
          if(isolatedQueue){const ownedKeys=await keys('bull:'+queueName+':*');if(ownedKeys.length)await redis.del(...ownedKeys);}
        }finally{
          process.env.REDIS_URL=originalRedis;
          mockProvider.testConnection.mockClear();mockProvider.transcribe.mockReset();
          if(sampleFile)await unlink(sampleFile).catch(()=>undefined);
          if(sampleDirectory)await rmdir(sampleDirectory).catch(()=>undefined);
          // Disconnect only our own guard client, including after a failed
          // connect. Never clear the database or touch another queue.
          redis.disconnect();
        }
      }
    }
  },90000);

  it('enforces strict duration, secure settings, race-safe quota, immutable revisions and real cross-tenant RLS',async()=>{
    const defaults=(await get(a,'/settings').expect(200)).body;
    expect(defaults).toMatchObject({enabled:false,automaticEnabled:false,thresholdSeconds:180,configured:false,verified:false,monthlyLimitSeconds:0});
    const saved=(await put(a,{apiKey:key,consentConfirmed:true,monthlyLimitSeconds:360}).expect(200)).body;
    expect(saved.configured).toBe(true);
    expect(JSON.stringify(saved)).not.toContain(key);
    await put(a,{enabled:true}).expect(409);
    await post(a,'/settings/test',{acknowledgeProviderRequest:true}).expect(201);
    await post(a,'/settings/test',{acknowledgeProviderRequest:true}).expect(429);
    expect(mockProvider.testConnection).toHaveBeenCalledTimes(1);
    await put(a,{enabled:true}).expect(200);
    await put(a,{automaticEnabled:true}).expect(400);
    await put(b,{monthlyLimitSeconds:10}).expect(200);
    const threshold179=await call(a,179),threshold180=await call(a,180),first=await call(a,181),second=await call(a,300);
    const missing=await call(a,300,'connected',false);
    expect((await get(a,'/call/'+threshold179).expect(200)).body.eligible).toBe(false);
    expect((await get(a,'/call/'+threshold180).expect(200)).body.eligible).toBe(false);
    expect((await get(a,'/call/'+missing).expect(200)).body.eligible).toBe(false);
    expect((await get(a,'/call/'+first).expect(200)).body.eligible).toBe(true);
    await post(a,'/call/'+threshold180,{acknowledgeProviderRequest:true}).expect(409);
    const j1=(await post(a,'/call/'+first,{acknowledgeProviderRequest:true}).expect(201)).body;
    const duplicate=(await post(a,'/call/'+first,{acknowledgeProviderRequest:true}).expect(201)).body;
    expect(duplicate.id).toBe(j1.id);
    const j2=(await post(a,'/call/'+second,{acknowledgeProviderRequest:true}).expect(201)).body;
    const w1=await core.claim(a.id,'worker-1'),w2=await core.claim(a.id,'worker-2');
    expect(w1).toBeTruthy();expect(w2).toBeTruthy();expect(w1!.id).not.toBe(w2!.id);
    const authorizations=await Promise.all([core.authorizeDispatch(a.id,w1!.id,'worker-1',200),core.authorizeDispatch(a.id,w2!.id,'worker-2',200)]);
    expect(authorizations.filter(Boolean)).toHaveLength(1);
    const completed=authorizations[0]?w1!:w2!,denied=authorizations[0]?w2!:w1!;
    await core.finish(a.id,completed.id,completed.workerId,{text:'Synthetic QA transcript',words:[{word:'Synthetic',start:0,end:1}]});
    const usage=(await get(a,'/settings').expect(200)).body;
    expect(usage).toMatchObject({usedSeconds:200,reservedSeconds:0});
    expect((await get(a,'/call/'+completed.callId+'?jobId='+completed.id).expect(200)).body.job).toMatchObject({text:'Synthetic QA transcript',canRetry:true,status:'completed'});
    expect((await get(a,'/call/'+denied.callId+'?jobId='+denied.id).expect(200)).body.job.status).toBe('quota_exceeded');
    expect((await post(a,'/query',{search:'Synthetic QA transcript'}).expect(201)).body.total).toBe(1);
    expect((await post(b,'/query',{search:'Synthetic QA transcript'}).expect(201)).body.total).toBe(0);
    await get(b,'/call/'+completed.callId).expect(404);
    await get(b,'/call/'+completed.callId+'/export?jobId='+completed.id).expect(404);
    await post(b,'/jobs/'+completed.id+'/retry',{acknowledgeProviderRequest:true}).expect(404);
    expect((await db.tenantQuery(b.id,'SELECT id FROM call_transcriptions WHERE id=ANY($1::uuid[])',[[j1.id,j2.id]])).rowCount).toBe(0);
    expect((await db.tenantQuery(b.id,'SELECT tenant_id FROM transcription_settings WHERE tenant_id=$1',[a.id])).rowCount).toBe(0);
    expect((await db.tenantQuery(b.id,'SELECT job_id FROM transcription_usage WHERE job_id=$1',[completed.id])).rowCount).toBe(0);
    expect((await db.tenantQuery(a.id,'SELECT job_id FROM transcription_usage WHERE job_id=$1',[completed.id])).rowCount).toBe(1);
    expect((await db.query('SELECT id FROM call_transcriptions WHERE id=$1',[completed.id])).rowCount).toBe(0);
    await put(a,{monthlyLimitSeconds:2000}).expect(200);
    const rerun=(await post(a,'/jobs/'+completed.id+'/retry',{acknowledgeProviderRequest:true}).expect(201)).body;
    expect(rerun.id).not.toBe(completed.id);
    expect((await post(a,'/jobs/'+completed.id+'/retry',{acknowledgeProviderRequest:true}).expect(201)).body.id).toBe(rerun.id);
    const claim=await core.claim(a.id,'worker-3');expect(claim?.id).toBe(rerun.id);
    expect(await core.authorizeDispatch(a.id,rerun.id,'worker-3',210)).toBeTruthy();
    await core.fail(a.id,rerun.id,'worker-3',{kind:'unknown',reason:'dispatch_uncertain'});
    expect((await get(a,'/settings').expect(200)).body).toMatchObject({usedSeconds:200,reservedSeconds:210});
    await post(a,'/jobs/'+rerun.id+'/retry',{acknowledgeProviderRequest:true}).expect(409);
    expect((await get(a,'/call/'+completed.callId+'/export?jobId='+completed.id).expect(200)).body.text).toBe('Synthetic QA transcript');
    await put(a,{automaticEnabled:true,acknowledgeAutomaticPilot:true}).expect(200);
    await core.reconcile(a.id); // No historical auto backfill.
    // A retry with the original event/idempotency ID and identical audio may
    // repair an interrupted upload but must not produce duplicate jobs.
    const newlyRecorded=await call(a,181,'connected',true,undefined,true);
    const newlyShort=await call(a,179),newlyBoundary=await call(a,180);
    const newlyMissed=await call(a,300,'missed'),newlyMissing=await call(a,300,'connected',false);
    const list=(await post(a,'/query',{}).expect(201)).body;
    expect(list.data.filter((j:any)=>j.callId===newlyRecorded)).toHaveLength(1);
    for(const ineligible of [threshold179,threshold180,missing,newlyShort,newlyBoundary,newlyMissed,newlyMissing]){
      expect(list.data.filter((j:any)=>j.callId===ineligible)).toHaveLength(0);
    }
    expect(mockProvider.transcribe).not.toHaveBeenCalled();

    // Real employees in the same tenant: agent sees own calls, manager sees
    // only assigned teams; settings and export remain owner/admin-only.
    const agent=await staff(a,'agent'),manager=await staff(a,'manager');
    const enrollment=await request(app.getHttpServer()).post('/v1/devices/enrollment-code').set(auth(a)).send({employeeId:agent.employeeId}).expect(201);
    const enrollmentPayload={tenantSlug:a.slug,enrollmentCode:enrollment.body.code,deviceModel:'Agent QA',manufacturer:'QA',androidVersion:'14',appVersion:'1.0.0',appBuildNumber:1,simCount:1};
    const enroll=()=>request(app.getHttpServer()).post('/v1/devices/enroll');
    // Neither a leaked code nor a valid JWT belonging to an owner, another
    // employee, or another tenant can consume the assigned employee's code.
    await enroll().send(enrollmentPayload).expect(401);
    await enroll().set(auth(a)).send(enrollmentPayload).expect(401);
    await enroll().set(auth(manager.user)).send(enrollmentPayload).expect(401);
    await enroll().set(auth(b)).send(enrollmentPayload).expect(401);
    await enroll().set(auth(agent.user)).send({...enrollmentPayload,tenantSlug:b.slug}).expect(401);
    await enroll().set(auth(agent.user)).set('X-Tenant-Id',b.id).send(enrollmentPayload).expect(403);
    const redemption=await Promise.all([enroll().set(auth(agent.user)).send(enrollmentPayload),enroll().set(auth(agent.user)).send(enrollmentPayload)]);
    expect(redemption.map(response=>response.status).sort()).toEqual([200,401]);
    const device=redemption.find(response=>response.status===200)!;
    expect(device.body).toMatchObject({tenantId:a.id});
    await enroll().set(auth(agent.user)).send(enrollmentPayload).expect(401);
    agent.user.deviceId=device.body.deviceId;agent.user.deviceToken=device.body.deviceToken;
    const agentCall=await call(agent.user,181);
      const apiGet=(user:TenantFixture,path:string)=>request(app.getHttpServer()).get('/v1'+path).set(auth(user));
      const apiPost=(user:TenantFixture,path:string)=>request(app.getHttpServer()).post('/v1'+path).set(auth(user));
      const eventRow=await db.tenantQuery(a.id,'SELECT client_event_id FROM call_events WHERE id=$1',[agentCall]);
      const clientEventId=eventRow.rows[0].client_event_id;
      expect((await apiGet(agent.user,'/calls/client-event/'+clientEventId).expect(200)).body.id).toBe(agentCall);
      await apiGet(manager.user,'/calls/client-event/'+clientEventId).expect(404);
      await apiGet(agent.user,'/employees/'+manager.employeeId).expect(404);
      await apiGet(manager.user,'/employees/'+agent.employeeId).expect(404);
      const agentReport=await apiGet(agent.user,'/reports/calls').expect(200);
      expect(agentReport.body.calls.map((c:any)=>c.id)).toEqual([agentCall]);
      await apiPost(agent.user,'/calls/'+agentCall+'/disposition')
        .send({disposition:'follow_up',note:'Synthetic QA',followUpAt:'2030-01-01T10:00:00Z'}).expect(201);
      await apiPost(agent.user,'/calls/'+completed.callId+'/disposition')
        .send({disposition:'interested'}).expect(404);
      const followUps=await apiGet(agent.user,'/calls/follow-ups').expect(200);
      expect(followUps.body.map((c:any)=>c.call_event_id)).toContain(agentCall);
      await apiGet(agent.user,'/calls/'+completed.callId+'/disposition').expect(200)
        .then(response=>expect(response.body).toEqual({}));
      await apiGet(agent.user,'/analytics/summary').expect(403);
    expect((await post(agent.user,'/query',{}).expect(201)).body.data.map((j:any)=>j.callId)).toEqual([agentCall]);
    await get(agent.user,'/call/'+agentCall).expect(200);
    await get(agent.user,'/call/'+completed.callId).expect(404);
    await get(agent.user,'/settings').expect(403);
    await get(agent.user,'/call/'+agentCall+'/export').expect(403);
    expect((await post(manager.user,'/query',{}).expect(201)).body.total).toBe(0);
    const team=await request(app.getHttpServer()).post('/v1/teams').set(auth(a)).send({name:'QA team '+randomUUID(),managerId:manager.employeeId}).expect(201);
    await request(app.getHttpServer()).post('/v1/teams/'+team.body.teamId+'/members').set(auth(a)).send({employeeId:agent.employeeId}).expect(201);
    await request(app.getHttpServer()).post('/v1/teams').set(auth(manager.user)).send({name:'Unauthorized team',managerId:manager.employeeId}).expect(403);
    await request(app.getHttpServer()).patch('/v1/teams/'+team.body.teamId).set(auth(manager.user)).send({name:'Unauthorized rename'}).expect(403);
    await request(app.getHttpServer()).post('/v1/teams/'+team.body.teamId+'/members').set(auth(manager.user)).send({employeeId:manager.employeeId}).expect(403);
    await request(app.getHttpServer()).post('/v1/devices/enrollment-code').set(auth(manager.user)).send({employeeId:agent.employeeId}).expect(403);
    expect((await post(manager.user,'/query',{}).expect(201)).body.data.map((j:any)=>j.callId)).toEqual([agentCall]);
    await get(manager.user,'/call/'+agentCall).expect(200);
    await get(manager.user,'/call/'+completed.callId).expect(404);
    await get(manager.user,'/call/'+completed.callId+'/recording').expect(404);
    await get(manager.user,'/settings').expect(403);
  },60000);
});
