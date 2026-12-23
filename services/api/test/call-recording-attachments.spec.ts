import { INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import * as request from 'supertest';
import { CallsController } from '../src/calls/calls.controller';
import { CallsService } from '../src/calls/calls.service';

// The realtime gateway is a dependency token only in this suite; no sockets
// or network notifications should start as a side effect of testing uploads.
jest.mock('../src/realtime/realtime.gateway',()=>({RealtimeGateway:class RealtimeGateway {}}));

// Isolate the HTTP contract from production services. The full recording and
// transcription pipeline suites additionally verify durable PostgreSQL/storage.
describe('Device recording attachment and acknowledgement contract', () => {
  let app: INestApplication;
  const tenantId = randomUUID(), deviceId = randomUUID();
  const token = 'synthetic-device-token-for-unit-test';
  const bytes = Buffer.from('unit-test-recording');
  const events = new Map<string, {id:string,device_id:string,event_fingerprint:Buffer}>();
  const client = { query: jest.fn(async (sql:string, args:any[]) => {
    if (sql.includes('from devices')) return { rowCount: 1, rows: [{ id:deviceId }] };
    if (sql.includes('insert into call_events')) {
      if (events.has(args[3])) return { rowCount: 0, rows: [] };
      events.set(args[3], {id:args[0],device_id:args[2],event_fingerprint:args[16]});
      return {rowCount:1,rows:[{id:args[0]}]};
    }
    if (sql.includes('select id, device_id, event_fingerprint')) return {rowCount:1,rows:[events.get(args[1])]};
    return {rowCount:1,rows:[]};
  }) };
  const db = {inTenantTransaction:async (_tenant:string, fn:any)=>fn(client),tenantQuery:jest.fn().mockResolvedValue({rowCount:1})};
  const storage = {storeRecording:jest.fn().mockResolvedValue({id:randomUUID()})};
  const realtime = {emitCallIngested:jest.fn()};
  const notifications = {notifyNewCall:jest.fn().mockResolvedValue(undefined)};
  const transcription = {enqueueAutomatic:jest.fn().mockResolvedValue(undefined)};
  const service = new CallsService(db as any, {} as any, storage as any, realtime as any, notifications as any, transcription as any);
  const ingestion = jest.spyOn(service,'ingestBatch');

  const event = (hasRecording?:boolean) => ({
    eventId:randomUUID(),sourceCallId:'42',occurredAt:'2026-01-01T00:00:00.000Z',
    endedAt:'2026-01-01T00:03:01.000Z',durationSeconds:181,direction:'incoming',
    result:'connected',remoteNumberState:'unknown',hasRecording,
  });
  const batch = () => request(app.getHttpServer()).post('/v1/calls/batch')
    .set('X-Tenant-Id',tenantId).set('X-Device-Id',deviceId).set('X-Device-Token',token)
    .set('Idempotency-Key',randomUUID());
  const multipart = (body:object) => batch().field('events',JSON.stringify(body));

  beforeAll(async()=>{
    @Module({controllers:[CallsController],providers:[{provide:CallsService,useValue:service}]})
    class RecordingContractModule {}
    app=await NestFactory.create(RecordingContractModule,{logger:false});
    app.setGlobalPrefix('v1');
    await app.init();
  });
  beforeEach(()=>{
    jest.clearAllMocks();
    events.clear();
  });
  afterAll(async()=>{ await app?.close(); });

  it('never acknowledges a JSON or multipart recording claim with no file',async()=>{
    const body={events:[event(true)]};
    for(const request of [batch().send(body),multipart(body)]) {
      const result=await request.expect(400);
      expect(result.body.code).toBe('INVALID_RECORDING_ATTACHMENT');
    }
    expect(ingestion).not.toHaveBeenCalled();
  });

  it('rejects wrong, duplicate, empty, wrong-MIME and explicitly denied attachments before ingestion',async()=>{
    const e=event(true),denied=event(false);
    const attach=(test:request.Test,id:string,content=bytes,mime='audio/mp4')=>test.attach('recording_'+id,content,{filename:'qa.m4a',contentType:mime});
    const body={events:[e]};
    for(const request of [
      attach(multipart(body),randomUUID()),
      attach(attach(multipart(body),e.eventId),e.eventId),
      attach(multipart(body),e.eventId,Buffer.alloc(0)),
      attach(multipart(body),e.eventId,bytes,'audio/ogg'),
      attach(multipart({events:[denied]}),denied.eventId),
    ]) {
      const result=await request.expect(400);
      expect(result.body.code).toBe('INVALID_RECORDING_ATTACHMENT');
    }
    expect(ingestion).not.toHaveBeenCalled();
    expect(storage.storeRecording).not.toHaveBeenCalled();
  });

  it('rejects duplicate event IDs and ambiguous events parts before ingestion',async()=>{
    const e=event(false);
    await batch().send({events:[e,{...e,eventId:e.eventId.toUpperCase()}]}).expect(400);
    await multipart({events:[e]}).attach('events',Buffer.from(JSON.stringify({events:[e]})),{filename:'events.json',contentType:'application/json'}).expect(400);
    expect(ingestion).not.toHaveBeenCalled();
  });

  it('reports recordingStored only for acknowledged exact bytes, including duplicate uploads',async()=>{
    const e=event(true);
    const upload=()=>multipart({events:[e]}).attach('recording_'+e.eventId,bytes,{filename:'qa.m4a',contentType:'audio/mp4'});
    const first=(await upload().expect(200)).body.acknowledgements[0];
    expect(first).toMatchObject({eventId:e.eventId,status:'accepted',recordingStored:true});
    const replay=(await upload().expect(200)).body.acknowledgements[0];
    expect(replay).toMatchObject({eventId:e.eventId,callId:first.callId,status:'duplicate',recordingStored:true});
    const metadata=(await batch().send({events:[{...e,hasRecording:false}]}).expect(200)).body.acknowledgements[0];
    expect(metadata).toMatchObject({eventId:e.eventId,callId:first.callId,status:'duplicate',recordingStored:false});
    expect(storage.storeRecording).toHaveBeenCalledTimes(2);
    expect(storage.storeRecording).toHaveBeenCalledWith(tenantId,first.callId,bytes,'audio/mp4');
  });

  it('returns no successful acknowledgement when storage fails and repairs via identical replay',async()=>{
    const e=event(); // legacy payloads may omit the optional flag with a valid attachment
    const upload=()=>multipart({events:[e]}).attach('recording_'+e.eventId,bytes,{filename:'qa.m4a',contentType:'audio/mp4'});
    storage.storeRecording.mockRejectedValueOnce(new Error('synthetic storage failure'));
    const failed=await upload().expect(500);
    expect(failed.body.acknowledgements).toBeUndefined();
    const replay=(await upload().expect(200)).body.acknowledgements[0];
    expect(replay).toMatchObject({eventId:e.eventId,status:'duplicate',recordingStored:true});
  });
});
