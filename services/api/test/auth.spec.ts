import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';

import { AppModule } from '../src/app.module';

describe('Auth endpoints', () => {
  let app: INestApplication;
  const loginEmail = `login-test-${Date.now()}@example.com`;
  const loginPassword = 'loginpass123';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('POST /v1/auth/signup', () => {
    const payload = {
      email: `test-${Date.now()}@example.com`,
      password: 'testpass123',
      displayName: 'Test User',
      companyName: 'Test Corp',
      slug: `test-corp-${Date.now()}`,
    };

    it('should create a new tenant and return tokens', async () => {
      const res = await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send(payload)
        .expect(201);

      expect(res.body).toHaveProperty('accessToken');
      expect(res.body).toHaveProperty('refreshToken');
      expect(res.body).toHaveProperty('tenant');
      expect(res.body.tenant).toHaveProperty('id');
    });

    it('should reject duplicate email', async () => {
      await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send(payload)
        .expect(409);
    });

    it('should reject invalid email', async () => {
      await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send({ ...payload, email: 'not-an-email' })
        .expect(400);
    });

    it('should reject short password', async () => {
      await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send({ ...payload, email: 'short@test.com', password: '123' })
        .expect(400);
    });
  });

  describe('POST /v1/auth/login', () => {
    const email = loginEmail;
    const password = loginPassword;

    beforeAll(async () => {
      await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send({ email, password, displayName: 'Login Test', companyName: 'Login Corp', slug: `login-${Date.now()}` })
        .expect(201);
    });

    it('should return tokens for valid credentials', async () => {
      const res = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email, password })
        .expect(200);

      expect(res.body).toHaveProperty('accessToken');
      expect(res.body).toHaveProperty('refreshToken');
    });

    it('should reject wrong password', async () => {
      await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email, password: 'wrongpassword' })
        .expect(401);
    });

    it('should reject non-existent email', async () => {
      await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email: 'nobody@nowhere.com', password: 'whatever' })
        .expect(401);
    });
  });

  describe('POST /v1/auth/refresh', () => {
    it('should refresh tokens', async () => {
      const signupRes = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email: loginEmail, password: loginPassword })
        .expect(200);

      await request(app.getHttpServer()).get('/v1/contacts')
        .set('Authorization', `Bearer ${signupRes.body.refreshToken}`).expect(401);
      await request(app.getHttpServer()).post('/v1/auth/refresh')
        .send({ refreshToken: signupRes.body.accessToken }).expect(401);

      const res = await request(app.getHttpServer())
        .post('/v1/auth/refresh')
        .send({ refreshToken: signupRes.body.refreshToken })
        .expect(200);

      expect(res.body).toHaveProperty('accessToken');
      expect(res.body).toHaveProperty('refreshToken');
      await request(app.getHttpServer()).get('/v1/contacts')
        .set('Authorization', `Bearer ${res.body.accessToken}`).expect(200);
    });

    it('should reject invalid refresh token', async () => {
      await request(app.getHttpServer())
        .post('/v1/auth/refresh')
        .send({ refreshToken: 'invalid-token' })
        .expect(401);
    });
  });
});
