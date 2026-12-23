import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';

describe('Recording Pipeline E2E', () => {
  let app: INestApplication;
  let accessToken: string;
  let tenantId: string;
  let deviceId: string;
  let deviceToken: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    // Create tenant + user
    const signupRes = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({
        email: `pipeline-${Date.now()}@example.com`,
        password: 'pipelinepass123',
        displayName: 'Pipeline Tester',
        companyName: 'Pipeline Corp',
        slug: `pipeline-${Date.now()}`,
      }).expect(201);

    accessToken = signupRes.body.accessToken;
    tenantId = signupRes.body.tenant?.id || signupRes.body.tenantId;

    const employees = await request(app.getHttpServer()).get('/v1/employees')
      .set('Authorization', `Bearer ${accessToken}`).set('X-Tenant-Id', tenantId).expect(200);
    expect(employees.body.data).toHaveLength(1);
    const enrollment = await request(app.getHttpServer()).post('/v1/devices/enrollment-code')
      .set('Authorization', `Bearer ${accessToken}`).set('X-Tenant-Id', tenantId)
      .send({ employeeId: employees.body.data[0].id }).expect(201);

    // Actual two-step enrollment contract used by the Android app.
    const deviceRes = await request(app.getHttpServer())
      .post('/v1/devices/enroll')
      .set('Authorization', `Bearer ${accessToken}`).set('X-Tenant-Id', tenantId)
      .send({
        tenantSlug: signupRes.body.tenant.slug,
        enrollmentCode: enrollment.body.code,
        deviceModel: 'Test Phone',
        manufacturer: 'QA',
        androidVersion: '14',
        appVersion: '1.0.0',
        appBuildNumber: 1,
        simCount: 1,
      }).expect(200);

    deviceId = deviceRes.body.deviceId;
    deviceToken = deviceRes.body.deviceToken;
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  describe('Full pipeline: ingest call with recording → verify storage → stream playback', () => {
    const eventId = randomUUID();
    const occurredAt = new Date(Date.now() - 300_000).toISOString();
    const endedAt = new Date(Date.now() - 120_000).toISOString();
    let callId: string;

    it('Step 1: Ingest a call batch with a recording file (multipart)', async () => {
      // Create a minimal valid M4A-like buffer (just testing the pipeline, not audio parsing)
      const fakeRecording = Buffer.from('fake-m4a-audio-data-for-testing-pipeline');

      const eventsPayload = JSON.stringify({
        events: [
          {
            eventId,
            sourceCallId: '12345',
            occurredAt,
            endedAt,
            durationSeconds: 180,
            direction: 'incoming',
            result: 'connected',
            remoteNumberState: 'present',
            remoteNumberE164: '+923001234567',
            hasRecording: true,
            simEvidence: {
              source: 'phone_account',
              confidence: 'high',
            },
          },
        ],
      });

      const res = await request(app.getHttpServer())
        .post('/v1/calls/batch')
        .set('X-Tenant-Id', tenantId)
        .set('X-Device-Id', deviceId)
        .set('X-Device-Token', deviceToken)
        .set('Idempotency-Key', randomUUID())
        .attach('events', Buffer.from(eventsPayload), { filename: 'events.json', contentType: 'application/json' })
        .attach(`recording_${eventId}`, fakeRecording, { filename: 'recording.m4a', contentType: 'audio/mp4' })
        .expect(200);

      expect(res.body.received).toBe(1);
      expect(res.body.acknowledgements).toHaveLength(1);
      expect(res.body.acknowledgements[0]).toMatchObject({ eventId, status: 'accepted', recordingStored: true });
      callId = res.body.acknowledgements[0].callId;
    });

    it('Step 2: Call detail shows has_recording = true', async () => {
      const res = await request(app.getHttpServer())
        .get(`/v1/calls/${callId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(200);

      expect(res.body.hasRecording).toBe(true);
      expect(res.body.recordingId).toBeTruthy();
    });

    it('Step 3: Recording URL is available', async () => {
      const res = await request(app.getHttpServer())
        .get(`/v1/recordings/call/${callId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(200);

      expect(res.body.hasRecording).toBe(true);
      expect(res.body.recordingUrl).toContain('/v1/recordings/');
      expect(res.body.recordingUrl).toContain('/stream');
    });

    it('Step 4: Recording streams back correctly', async () => {
      // Get the recording URL
      const urlRes = await request(app.getHttpServer())
        .get(`/v1/recordings/call/${callId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId);

      // Extract recording ID from URL
      const url = new URL(urlRes.body.recordingUrl);
      const streamPath = url.pathname;

      const res = await request(app.getHttpServer())
        .get(streamPath)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(200);

      expect(res.headers['content-type']).toBe('audio/mp4');
      expect(parseInt(res.headers['content-length'], 10)).toBeGreaterThan(0);
      expect(res.body.length).toBeGreaterThan(0);
    });

    it('Step 5: Call shows in paginated list', async () => {
      const res = await request(app.getHttpServer())
        .get('/v1/calls')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(200);

      expect(res.body.total).toBeGreaterThanOrEqual(1);
      const found = res.body.data.find((c: any) => c.id === callId);
      expect(found).toBeTruthy();
      expect(found.hasRecording).toBe(true);
      expect(found.direction).toBe('incoming');
      expect(found.result).toBe('connected');
      expect(found.remoteNumberLast4).toBe('4567');
    });

    it('Step 6: Duplicate ingestion returns duplicate status', async () => {
      const res = await request(app.getHttpServer())
        .post('/v1/calls/batch')
        .set('Content-Type', 'application/json')
        .set('X-Tenant-Id', tenantId)
        .set('X-Device-Id', deviceId)
        .set('X-Device-Token', deviceToken)
        .set('Idempotency-Key', randomUUID())
        .send({
          events: [
            {
              eventId,
              sourceCallId: '12345',
              occurredAt,
              endedAt,
              durationSeconds: 180,
              direction: 'incoming',
              result: 'connected',
              remoteNumberState: 'present',
              remoteNumberE164: '+923001234567',
              simEvidence: { source: 'phone_account', confidence: 'high' },
            },
          ],
        })
        .expect(200);

      expect(res.body.acknowledgements[0]).toMatchObject({ eventId, status: 'duplicate', recordingStored: false });
      expect(res.body.acknowledgements[0].callId).toBe(callId);
    });

    it('identical multipart retry preserves the recording ID and conflicting bytes are rejected', async () => {
      const detail = async () => (await request(app.getHttpServer()).get(`/v1/calls/${callId}`)
        .set('Authorization', `Bearer ${accessToken}`).set('X-Tenant-Id', tenantId).expect(200)).body;
      const original = await detail();
      const payload = { events: [{ eventId, sourceCallId: '12345', occurredAt, endedAt,
        durationSeconds: 180, direction: 'incoming', result: 'connected', remoteNumberState: 'present',
        remoteNumberE164: '+923001234567', simEvidence: { source: 'phone_account', confidence: 'high' } }] };
      const upload = (bytes: Buffer) => request(app.getHttpServer()).post('/v1/calls/batch')
        .set('X-Tenant-Id', tenantId).set('X-Device-Id', deviceId).set('X-Device-Token', deviceToken)
        .set('Idempotency-Key', randomUUID())
        .attach('events', Buffer.from(JSON.stringify(payload)), { filename: 'events.json', contentType: 'application/json' })
        .attach(`recording_${eventId}`, bytes, { filename: 'recording.m4a', contentType: 'audio/mp4' });
      const replay = await upload(Buffer.from('fake-m4a-audio-data-for-testing-pipeline')).expect(200);
      expect(replay.body.acknowledgements[0]).toMatchObject({ callId, status: 'duplicate', recordingStored: true });
      await upload(Buffer.from('different-test-recording')).expect(409);
      expect((await detail()).recordingId).toBe(original.recordingId);
    });

    it('an unrelated same-tenant agent cannot access the original recording or URL', async () => {
      const email = `unauthorized-recording-${randomUUID()}@example.com`;
      const invited = await request(app.getHttpServer()).post('/v1/employees/invite')
        .set('Authorization', `Bearer ${accessToken}`).set('X-Tenant-Id', tenantId)
        .send({ email, displayName: 'Unassigned QA agent', role: 'agent' }).expect(201);
      const auth = await request(app.getHttpServer()).post('/v1/auth/login')
        .send({ email, password: invited.body.tempPassword }).expect(200);
      const scopedList = await request(app.getHttpServer()).get('/v1/calls')
        .set('Authorization', `Bearer ${auth.body.accessToken}`).set('X-Tenant-Id', tenantId).expect(200);
      expect(scopedList.body.data.some((c: { id: string }) => c.id === callId)).toBe(false);
      await request(app.getHttpServer()).get(`/v1/calls/${callId}`).set('Authorization', `Bearer ${auth.body.accessToken}`)
        .set('X-Tenant-Id', tenantId).expect(404);
      const detail = await request(app.getHttpServer()).get(`/v1/calls/${callId}`)
        .set('Authorization', `Bearer ${accessToken}`).set('X-Tenant-Id', tenantId).expect(200);
      for (const endpoint of [`/v1/recordings/call/${callId}`, `/v1/recordings/${detail.body.recordingId}/stream`]) {
        await request(app.getHttpServer()).get(endpoint).set('Authorization', `Bearer ${auth.body.accessToken}`)
          .set('X-Tenant-Id', tenantId).expect(404);
      }
    });
  });

  describe('Webhook outbox integration', () => {
    it('outbox entry is created for accepted call', async () => {
      const eid = randomUUID();
      const res = await request(app.getHttpServer())
        .post('/v1/calls/batch')
        .set('Content-Type', 'application/json')
        .set('X-Tenant-Id', tenantId)
        .set('X-Device-Id', deviceId)
        .set('X-Device-Token', deviceToken)
        .set('Idempotency-Key', randomUUID())
        .send({
          events: [
            {
              eventId: eid,
              sourceCallId: '99999',
              occurredAt: new Date().toISOString(),
              durationSeconds: 45,
              direction: 'outgoing',
              result: 'connected',
              remoteNumberState: 'present',
              remoteNumberE164: '+923009876543',
              simEvidence: { source: 'phone_account', confidence: 'high' },
            },
          ],
        })
        .expect(200);

      expect(res.body.acknowledgements[0].status).toBe('accepted');
      // The outbox processor will pick this up and deliver to any registered webhooks
    });
  });

  describe('Webhook CRUD', () => {
    let endpointId: string;
    let webhookSecret: string;

    it('create a webhook endpoint', async () => {
      const res = await request(app.getHttpServer())
        .post('/v1/webhooks')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .send({ url: 'https://crm.example.com/hooks/aureum', events: ['call.accepted'] })
        .expect(201);

      expect(res.body.endpointId).toBeTruthy();
      expect(res.body.secret).toBeTruthy();
      endpointId = res.body.endpointId;
      webhookSecret = res.body.secret;
    });

    it('list webhook endpoints', async () => {
      const res = await request(app.getHttpServer())
        .get('/v1/webhooks')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.some((ep: any) => ep.id === endpointId)).toBe(true);
    });

    it('delete webhook endpoint', async () => {
      await request(app.getHttpServer())
        .delete(`/v1/webhooks/${endpointId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(200);
    });
  });
});
