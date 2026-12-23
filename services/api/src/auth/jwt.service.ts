import { Injectable } from '@nestjs/common';
import { sign, verify } from 'jsonwebtoken';

export interface AccessTokenPayload {
  sub: string;
  tenantId: string;
  membershipId: string;
  role: string;
  deviceId?: string;
  exp?: number;
}

export interface RefreshTokenPayload {
  sub: string;
  tenantId: string;
  membershipId: string;
  jti: string;
  familyId: string;
}

@Injectable()
export class JwtService {
  private readonly secret = requireEnv('JWT_SECRET');
  private readonly accessExpires = Number.parseInt(
    process.env.JWT_ACCESS_EXPIRES_SECONDS ?? '900',
    10,
  );
  private readonly refreshExpires = Number.parseInt(
    process.env.JWT_REFRESH_EXPIRES_SECONDS ?? '604800',
    10,
  );

  signAccess(payload: AccessTokenPayload): string {
    return sign({ ...payload, token_use: 'access' }, this.secret, {
      expiresIn: this.accessExpires,
      algorithm: 'HS256',
    });
  }

  signRefresh(payload: RefreshTokenPayload): string {
    return sign({ ...payload, token_use: 'refresh' }, this.secret, {
      expiresIn: this.refreshExpires,
      algorithm: 'HS256',
    });
  }

  verifyAccess(token: string): AccessTokenPayload {
    const payload = verify(token, this.secret, { algorithms: ['HS256'] });
    if (typeof payload === 'string' || payload.token_use !== 'access' ||
        !isUuid(payload.sub) || !isUuid(payload.tenantId) || !isUuid(payload.membershipId) ||
        !['owner', 'admin', 'manager', 'agent', 'viewer'].includes(payload.role) ||
        typeof payload.exp !== 'number') {
      throw new Error('Invalid access token claims');
    }
    return payload as AccessTokenPayload;
  }

  verifyRefresh(token: string): RefreshTokenPayload {
    const payload = verify(token, this.secret, { algorithms: ['HS256'] });
    if (typeof payload === 'string' || payload.token_use !== 'refresh' ||
        !isUuid(payload.sub) || !isUuid(payload.tenantId) || !isUuid(payload.membershipId) ||
        !isUuid(payload.jti) || !isUuid(payload.familyId) || typeof payload.exp !== 'number') {
      throw new Error('Invalid refresh token claims');
    }
    return payload as RefreshTokenPayload;
  }

  get refreshExpiresSeconds(): number {
    return this.refreshExpires;
  }

  get accessExpiresSeconds(): number {
    return this.accessExpires;
  }
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be configured`);
  return value;
}
