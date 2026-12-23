import { randomUUID } from 'node:crypto';
import { sign } from 'jsonwebtoken';
import { JwtService } from '../src/auth/jwt.service';

describe('JWT purpose and tenant claims', () => {
  const secret = 'test-purpose-secret-that-is-not-used-in-production';
  const old = process.env.JWT_SECRET;
  beforeAll(() => { process.env.JWT_SECRET = secret; });
  afterAll(() => {
    if (old === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = old;
  });
  const identity = { sub: randomUUID(), tenantId: randomUUID(), membershipId: randomUUID() };

  it('verifies access only for HTTP/socket access', () => {
    const jwt = new JwtService();
    const token = jwt.signAccess({ ...identity, role: 'owner' });
    expect(jwt.verifyAccess(token)).toMatchObject({ ...identity, role: 'owner', exp: expect.any(Number) });
    expect(() => jwt.verifyRefresh(token)).toThrow();
  });

  it('binds a refresh token to original workspace and rejects it as access', () => {
    const jwt = new JwtService();
    const refresh = { ...identity, familyId: randomUUID(), jti: randomUUID() };
    const token = jwt.signRefresh(refresh);
    expect(jwt.verifyRefresh(token)).toMatchObject(refresh);
    expect(() => jwt.verifyAccess(token)).toThrow();
  });

  it('rejects signed malformed, purpose-free, and expired tokens', () => {
    const jwt = new JwtService();
    const signed = (payload: Record<string, unknown>) => sign(payload, secret, { algorithm: 'HS256', expiresIn: 60 });
    expect(() => jwt.verifyAccess(signed({ ...identity, role: 'owner' }))).toThrow();
    expect(() => jwt.verifyAccess(signed({ ...identity, role: 'superadmin', token_use: 'access' }))).toThrow();
    expect(() => jwt.verifyAccess(signed({ ...identity, tenantId: 'not-a-uuid', role: 'owner', token_use: 'access' }))).toThrow();
    expect(() => jwt.verifyAccess(sign({ ...identity, role: 'owner', token_use: 'access' }, secret, { expiresIn: -1 }))).toThrow();
  });
});
