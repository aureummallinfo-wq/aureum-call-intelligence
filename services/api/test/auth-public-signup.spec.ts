import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { EmailService } from '../src/email/email.service';
import { TenantsService } from '../src/tenants/tenants.service';

describe('Public signup production pilot gate', () => {
  let app: INestApplication;
  const signup = jest.fn();
  const sendWelcome = jest.fn();
  const sendEmailVerification = jest.fn();
  const originalNodeEnv = process.env.NODE_ENV;
  const originalSignup = process.env.PUBLIC_SIGNUP_ENABLED;
  const payload = {
    email: 'public-signup-test@example.invalid',
    password: 'synthetic-test-password-123',
    displayName: 'Synthetic Test User',
    companyName: 'Synthetic Test Workspace',
    slug: 'synthetic-test-workspace',
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: { signup } },
        { provide: TenantsService, useValue: {} },
        { provide: EmailService, useValue: { sendWelcome, sendEmailVerification } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    signup.mockResolvedValue({ accessToken: 'synthetic-access', verifyToken: 'synthetic-verification' });
    sendWelcome.mockResolvedValue(undefined);
    sendEmailVerification.mockResolvedValue(undefined);
  });

  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalSignup === undefined) delete process.env.PUBLIC_SIGNUP_ENABLED;
    else process.env.PUBLIC_SIGNUP_ENABLED = originalSignup;
  });

  afterAll(async () => { await app?.close(); });

  it.each([undefined, 'false', 'TRUE', '1'])('rejects production signup for flag %s without side effects', async (value) => {
    process.env.NODE_ENV = 'production';
    if (value === undefined) delete process.env.PUBLIC_SIGNUP_ENABLED;
    else process.env.PUBLIC_SIGNUP_ENABLED = value;
    const res = await request(app.getHttpServer()).post('/v1/auth/signup').send(payload).expect(403);
    expect(res.body.code).toBe('PUBLIC_SIGNUP_DISABLED');
    expect(signup).not.toHaveBeenCalled();
    expect(sendWelcome).not.toHaveBeenCalled();
    expect(sendEmailVerification).not.toHaveBeenCalled();
  });

  it('permits signup when production explicitly opts in', async () => {
    process.env.NODE_ENV = 'production';
    process.env.PUBLIC_SIGNUP_ENABLED = 'true';
    const res = await request(app.getHttpServer()).post('/v1/auth/signup').send(payload).expect(201);
    expect(signup).toHaveBeenCalledWith(payload.email, payload.password, payload.displayName, payload.companyName, payload.slug);
    expect(res.body.accessToken).toBe('synthetic-access');
    expect(res.body).not.toHaveProperty('verifyToken');
    expect(sendWelcome).toHaveBeenCalled();
    expect(sendEmailVerification).toHaveBeenCalled();
  });

  it.each(['development', 'test'])('keeps normal %s signup behavior', async (env) => {
    process.env.NODE_ENV = env;
    process.env.PUBLIC_SIGNUP_ENABLED = 'false';
    await request(app.getHttpServer()).post('/v1/auth/signup').send(payload).expect(201);
    expect(signup).toHaveBeenCalledTimes(1);
  });
});
