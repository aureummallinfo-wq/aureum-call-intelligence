import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';

import { AppModule } from '../src/app.module';

describe('Webhooks endpoints', () => {
  let app: INestApplication;
  let auth: { accessToken: string; tenantId: string };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const suffix = Date.now();
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({
        email: `wh-${suffix}@example.com`,
        password: 'testpass123',
        displayName: 'Webhook Owner',
        companyName: `WH Corp ${suffix}`,
        slug: `wh-corp-${suffix}`,
      })
      .expect(201);
    auth = { accessToken: res.body.accessToken, tenantId: res.body.tenant.id };
  });

  afterAll(async () => {
    await app?.close();
  });

  const headers = () => ({
    Authorization: `Bearer ${auth.accessToken}`,
    'X-Tenant-Id': auth.tenantId,
  });

  let endpointId: string;

  it('creates a webhook endpoint with secret', async () => {
    const res = await request(app.getHttpServer())
      .post('/v1/webhooks')
      .set(headers())
      .send({
        url: 'https://example.com/hook',
        events: ['call.accepted', 'call.rejected'],
        description: 'test endpoint',
      })
      .expect(201);

    expect(res.body).toHaveProperty('endpointId');
    expect(res.body).toHaveProperty('secret');
    expect(typeof res.body.secret).toBe('string');
    endpointId = res.body.endpointId;
  });

  it('lists webhook endpoints', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/webhooks')
      .set(headers())
      .expect(200);

    const rows = Array.isArray(res.body) ? res.body : res.body.data ?? [];
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.find((r: any) => r.id === endpointId)).toBeDefined();
  });

  it('lists deliveries for endpoint (initially empty)', async () => {
    const res = await request(app.getHttpServer())
      .get(`/v1/webhooks/${endpointId}/deliveries`)
      .set(headers())
      .expect(200);

    expect(res.body).toHaveProperty('total');
    expect(res.body).toHaveProperty('deliveries');
    expect(Array.isArray(res.body.deliveries)).toBe(true);
  });

  it('rejects retry of non-existent delivery with 404', async () => {
    await request(app.getHttpServer())
      .post(`/v1/webhooks/${endpointId}/deliveries/00000000-0000-0000-0000-000000000000/retry`)
      .set(headers())
      .expect(404);
  });

  it('rejects webhook creation with invalid URL', async () => {
    await request(app.getHttpServer())
      .post('/v1/webhooks')
      .set(headers())
      .send({ url: 'not-a-url', events: ['call.accepted'] })
      .expect(400);
  });

  it('rejects webhook creation with empty events array', async () => {
    await request(app.getHttpServer())
      .post('/v1/webhooks')
      .set(headers())
      .send({ url: 'https://example.com/hook', events: [] })
      .expect(400);
  });

  it('deletes a webhook endpoint', async () => {
    await request(app.getHttpServer())
      .delete(`/v1/webhooks/${endpointId}`)
      .set(headers())
      .expect(200);
  });

  it('returns 404 for deleted endpoint', async () => {
    await request(app.getHttpServer())
      .delete(`/v1/webhooks/${endpointId}`)
      .set(headers())
      .expect(404);
  });
});
