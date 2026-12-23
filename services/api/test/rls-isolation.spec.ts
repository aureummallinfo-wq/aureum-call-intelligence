import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';

type Auth = { accessToken: string; tenantId: string };

describe('RLS cross-tenant isolation (red team)', () => {
  let app: INestApplication;
  let tenantA: Auth;
  let tenantB: Auth;
  let contactA: string;
  let contactB: string;
  let employeeA: string;
  let employeeB: string;

  const headers = (a: Auth) => ({ Authorization: `Bearer ${a.accessToken}`, 'X-Tenant-Id': a.tenantId });
  const get = (url: string, a: Auth) => request(app.getHttpServer()).get(url).set(headers(a));
  async function makeTenant(suffix: string): Promise<Auth> {
    const id = randomUUID();
    const res = await request(app.getHttpServer()).post('/v1/auth/signup').send({
      email: `rls-${suffix}-${id}@example.com`, password: 'testpass123',
      displayName: `RLS ${suffix}`, companyName: `RLS Corp ${suffix}`, slug: `rls-${id}`,
    }).expect(201);
    return { accessToken: res.body.accessToken, tenantId: res.body.tenant.id };
  }
  async function makeContact(a: Auth, displayName: string): Promise<string> {
    const res = await request(app.getHttpServer()).post('/v1/contacts').set(headers(a))
      .send({ displayName, phoneE164: '+923001234567' }).expect(201);
    expect(res.body.id).toBeTruthy();
    return res.body.id;
  }
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    tenantA = await makeTenant('a');
    tenantB = await makeTenant('b');
    contactA = await makeContact(tenantA, 'Alice tenant A');
    contactB = await makeContact(tenantB, 'Bob tenant B');
    expect(contactA).not.toBe(contactB);
    employeeA = (await get('/v1/employees', tenantA).expect(200)).body.data[0].id;
    employeeB = (await get('/v1/employees', tenantB).expect(200)).body.data[0].id;
    expect(employeeA).not.toBe(employeeB);
  }, 30000);
  afterAll(async () => { await app?.close(); });

  it('each tenant sees its own actual records and not the other tenant records', async () => {
    for (const [auth, ownContact, otherContact, ownEmployee, otherEmployee] of [
      [tenantA, contactA, contactB, employeeA, employeeB],
      [tenantB, contactB, contactA, employeeB, employeeA],
    ] as const) {
      const contacts = (await get('/v1/contacts', auth).expect(200)).body.data.map((c: any) => c.id);
      expect(contacts).toContain(ownContact);
      expect(contacts).not.toContain(otherContact);
      const employees = (await get('/v1/employees', auth).expect(200)).body.data.map((e: any) => e.id);
      expect(employees).toContain(ownEmployee);
      expect(employees).not.toContain(otherEmployee);
    }
  });

  it.each(['/v1/employees','/v1/devices','/v1/contacts','/v1/calls','/v1/webhooks','/v1/api-keys','/v1/teams'])(
    '%s rejects a forged tenant header', async url => {
      await get(url, tenantA).set('X-Tenant-Id', tenantB.tenantId).expect(403);
    });

  it('prevents cross-tenant direct reads, updates and deletes', async () => {
    await get(`/v1/contacts/${contactB}`, tenantA).expect(404);
    await get(`/v1/employees/${employeeB}`, tenantA).expect(404);
    await request(app.getHttpServer()).patch(`/v1/contacts/${contactB}`).set(headers(tenantA)).send({displayName:'Forbidden'}).expect(404);
    await request(app.getHttpServer()).delete(`/v1/contacts/${contactB}`).set(headers(tenantA)).expect(404);
    const intact = await get(`/v1/contacts/${contactB}`, tenantB).expect(200);
    expect(intact.body.displayName).toBe('Bob tenant B');
  });

  it('database itself uses a non-owner, non-bypass role and enforces tenant RLS', async () => {
    if (!process.env.DATABASE_URL) throw new Error('Restricted DATABASE_URL is required for isolation QA');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const client = await pool.connect();
    try {
      const role = (await client.query(`SELECT rolsuper, rolbypassrls, (SELECT tableowner FROM pg_tables WHERE schemaname='public' AND tablename='contacts') = current_user AS owns_contacts FROM pg_roles WHERE rolname=current_user`)).rows[0];
      expect(role).toEqual({ rolsuper: false, rolbypassrls: false, owns_contacts: false });
      await client.query('BEGIN');
      const unscoped = await client.query('SELECT id FROM contacts WHERE id = ANY($1::uuid[])', [[contactA, contactB]]);
      expect(unscoped.rows).toEqual([]);
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA.tenantId]);
      const own = await client.query('SELECT id FROM contacts WHERE id = ANY($1::uuid[])', [[contactA, contactB]]);
      expect(own.rows).toEqual([{ id: contactA }]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
      await pool.end();
    }
  });
});
