import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';

import { AppModule } from '../src/app.module';

describe('Calls endpoints', () => {
  let app: INestApplication;
  let accessToken: string;
  let tenantId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({
        email: `calls-${Date.now()}@example.com`,
        password: 'callspass123',
        displayName: 'Calls Tester',
        companyName: 'Calls Corp',
        slug: `calls-${Date.now()}`,
      });

    accessToken = res.body.accessToken;
    tenantId = res.body.tenant?.id || res.body.tenantId;
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('GET /v1/calls', () => {
    it('should return paginated empty list', async () => {
      const res = await request(app.getHttpServer())
        .get('/v1/calls')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(200);

      expect(res.body).toHaveProperty('data');
      expect(res.body).toHaveProperty('total');
      expect(res.body).toHaveProperty('page', 1);
      expect(Array.isArray(res.body.data)).toBe(true);
    });

    it('should respect pagination params', async () => {
      const res = await request(app.getHttpServer())
        .get('/v1/calls?page=2&limit=10')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(200);

      expect(res.body.page).toBe(2);
      expect(res.body.limit).toBe(10);
    });

    it('should require auth', async () => {
      await request(app.getHttpServer())
        .get('/v1/calls')
        .set('X-Tenant-Id', tenantId)
        .expect(401);
    });
  });

  describe('GET /v1/calls/:id', () => {
    it('should return 404 for non-existent call', async () => {
      await request(app.getHttpServer())
        .get('/v1/calls/00000000-0000-4000-8000-000000000000')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(404);
    });
  });
});
