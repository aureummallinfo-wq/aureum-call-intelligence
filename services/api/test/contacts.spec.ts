import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';

import { AppModule } from '../src/app.module';

describe('Contacts endpoints', () => {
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
        email: `contacts-${Date.now()}@example.com`,
        password: 'contactspass123',
        displayName: 'Contacts Tester',
        companyName: 'Contacts Corp',
        slug: `contacts-${Date.now()}`,
      }).expect(201);

    accessToken = res.body.accessToken;
    tenantId = res.body.tenant?.id || res.body.tenantId;
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('CRUD', () => {
    let contactId: string;

    it('POST /v1/contacts should create a contact', async () => {
      const res = await request(app.getHttpServer())
        .post('/v1/contacts')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .send({ displayName: 'Ali Khan', phoneE164: '+923001234567', company: 'Aureum' })
        .expect(201);

      expect(res.body).toHaveProperty('id');
      expect(res.body.displayName).toBe('Ali Khan');
      expect(res.body.phoneLast4).toBe('4567');
      contactId = res.body.id;
    });

    it('GET /v1/contacts should list contacts', async () => {
      const res = await request(app.getHttpServer())
        .get('/v1/contacts')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(200);

      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.total).toBeGreaterThanOrEqual(1);
      expect(res.body.data.some((c: any) => c.id === contactId)).toBe(true);
    });

    it('GET /v1/contacts?search=Ali should find the contact', async () => {
      const res = await request(app.getHttpServer())
        .get('/v1/contacts?search=Ali')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(200);

      expect(res.body.data.some((c: any) => c.displayName === 'Ali Khan')).toBe(true);
    });

    it('GET /v1/contacts/:id should return detail', async () => {
      const res = await request(app.getHttpServer())
        .get(`/v1/contacts/${contactId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(200);

      expect(res.body.displayName).toBe('Ali Khan');
    });

    it('PATCH /v1/contacts/:id should update', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/v1/contacts/${contactId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .send({ company: 'Aureum Sales' })
        .expect(200);

      expect(res.body.company).toBe('Aureum Sales');
    });

    it('DELETE /v1/contacts/:id should delete', async () => {
      await request(app.getHttpServer())
        .delete(`/v1/contacts/${contactId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('X-Tenant-Id', tenantId)
        .expect(204);
    });
  });
});
