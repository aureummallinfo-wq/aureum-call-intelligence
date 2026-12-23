import 'reflect-metadata';

import { BadRequestException, ValidationError, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Pool } from 'pg';
import { timingSafeEqual } from 'node:crypto';

import { AppModule } from './app.module';
import { runMigrations } from './database/migrator';
import { verifyRuntimeRole } from './database/runtime-role';

async function bootstrap(): Promise<void> {
  const production = process.env.NODE_ENV === 'production';
  const externalMigrations = process.env.MIGRATIONS_EXTERNAL === 'true';
  if (production && !externalMigrations) {
    throw new Error('Production API requires the separate privileged migration job (MIGRATIONS_EXTERNAL=true)');
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    if (!externalMigrations) await runMigrations(pool);
    if (production) {
      const client = await pool.connect();
      try { await verifyRuntimeRole(client); } finally { client.release(); }
    }
  } finally {
    await pool.end();
  }

  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });
  app.setGlobalPrefix('v1');
  app.useGlobalPipes(
    new ValidationPipe({
      exceptionFactory: (errors) => new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed.',
        details: flattenValidationErrors(errors),
      }),
      forbidNonWhitelisted: true,
      transform: true,
      whitelist: true,
    }),
  );
  app.enableShutdownHooks();

  const docsEnabled = process.env.NODE_ENV !== 'production' || process.env.SWAGGER_ENABLED === 'true';
  if (docsEnabled) {
    const swaggerUser = process.env.SWAGGER_USERNAME;
    const swaggerPassword = process.env.SWAGGER_PASSWORD;
    if (production && Boolean(swaggerUser) !== Boolean(swaggerPassword)) {
      throw new Error('Provide both SWAGGER_USERNAME and SWAGGER_PASSWORD, or neither');
    }
    if (production && swaggerUser && swaggerPassword) {
      const expressApp = app.getHttpAdapter().getInstance();
      const expected = Buffer.from('Basic ' + Buffer.from(`${swaggerUser}:${swaggerPassword}`).toString('base64'));
      expressApp.use(['/v1/docs', '/v1/docs-json', '/v1/docs-yaml'], (req: any, res: any, next: any) => {
        const auth = Buffer.from(typeof req.headers.authorization === 'string' ? req.headers.authorization : '');
        if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
          res.setHeader('WWW-Authenticate', 'Basic realm="API docs"');
          return res.status(401).send('Authentication required');
        }
        next();
      });
    }

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Aureum Call Intelligence API')
    .setDescription('Multi-tenant call tracking, recording and analytics SaaS platform')
    .setVersion('1.0.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'access-token')
    .addApiKey({ type: 'apiKey', in: 'header', name: 'X-Tenant-Id' }, 'tenant-id')
    .addTag('Auth', 'Authentication & registration')
    .addTag('Calls', 'Call events & CSV export')
    .addTag('Analytics', 'Dashboard & reports')
    .addTag('Employees', 'Employee management')
    .addTag('Teams', 'Team management')
    .addTag('Devices', 'Device registration & provisioning')
    .addTag('Contacts', 'Contact management')
    .addTag('Recordings', 'Call recording storage & playback')
    .addTag('Dispositions', 'Call disposition tagging')
    .addTag('Webhooks', 'Webhook endpoints & delivery')
    .addTag('API Keys', 'API key management')
    .addTag('Billing', 'Subscription & payment')
    .addTag('Tenants', 'Multi-tenant management')
    .addTag('Health', 'System health checks')
    .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document, {
      useGlobalPrefix: true,
      swaggerOptions: { persistAuthorization: true },
    });
  }

  const allowedOrigins = (process.env.CORS_ORIGINS || '*').split(',').map((o) => o.trim());
  app.enableCors({
    origin: allowedOrigins.length === 1 && allowedOrigins[0] === '*' ? true : allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Tenant-Id',
      'X-Device-Id',
      'X-Device-Token',
      'Idempotency-Key',
      'X-Correlation-Id',
    ],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    credentials: true,
    maxAge: 3600,
  });

  const port = Number.parseInt(process.env.PORT ?? '3000', 10);
  await app.listen(port, '0.0.0.0');
}

function flattenValidationErrors(
  errors: ValidationError[],
  parent = '',
): Array<{ field: string; messages: string[] }> {
  return errors.flatMap((error) => {
    const field = parent ? `${parent}.${error.property}` : error.property;
    const own = error.constraints
      ? [{ field, messages: Object.values(error.constraints) }]
      : [];
    return [
      ...own,
      ...flattenValidationErrors(error.children ?? [], field),
    ];
  });
}

void bootstrap();
