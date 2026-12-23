import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { compare, hash } from 'bcrypt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PoolClient } from 'pg';

import { DatabaseService } from '../database/database.service';
import { AccessTokenPayload, JwtService } from './jwt.service';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface LoginResult extends TokenPair {
  user: { id: string; email: string; displayName: string };
  membership: { id: string; tenantId: string; role: string };
  tenant?: { id: string; slug: string; name: string; status: string };
  verifyToken?: string;
}

interface MembershipRow {
  id: string;
  tenant_id: string;
  role: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly database: DatabaseService,
    private readonly jwt: JwtService,
  ) {}

  private readonly bcryptRounds = Number.parseInt(process.env.BCRYPT_ROUNDS ?? '12', 10);

  async register(email: string, password: string, displayName: string): Promise<{ userId: string }> {
    const passwordHash = await hash(password, this.bcryptRounds);
    const userId = randomUUID();
    await this.database.inUserTransaction(userId, async client => {
      await client.query(
        'insert into users (id,email,password_hash,display_name) values ($1,lower(trim($2)),$3,$4)',
        [userId,email,passwordHash,displayName],
      );
    });
    return { userId };
  }

  async login(email: string, password: string, tenantSlug?: string): Promise<LoginResult> {
    // No direct global SELECT of identity tables; this narrow lookup exists
    // only to authenticate the credential before establishing user context.
    const result = await this.database.query(
      'SELECT id,email,display_name,password_hash,status FROM public.auth_user_by_email($1)',
      [email],
    );
    const user = result.rows[0];
    if (!user || !(await compare(password, user.password_hash))) {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
    }
    if (user.status !== 'active') {
      throw new ForbiddenException({ code: 'ACCOUNT_SUSPENDED', message: 'Account is not active.' });
    }

    return this.database.inUserTransaction(user.id, async client => {
      const membershipResult = await client.query<MembershipRow>(
        'SELECT * FROM public.auth_select_membership($1,$2,$3)',
        [user.id, tenantSlug ?? null, null],
      );
      const membership = membershipResult.rows[0];
      if (!membership) throw new ForbiddenException({ code: 'NO_MEMBERSHIP', message: 'No active workspace found.' });
      await client.query("select set_config('app.tenant_id',$1,true)", [membership.tenant_id]);
      await client.query('UPDATE users SET last_login_at=now() WHERE id=$1', [user.id]);
      const payload: AccessTokenPayload = {
        sub: user.id, tenantId: membership.tenant_id, membershipId: membership.id, role: membership.role,
      };
      const tokens = await this.issueTokens(client, payload);
      const tenantResult = await client.query('SELECT id,slug,name,status FROM tenants WHERE id=$1', [membership.tenant_id]);
      return {
        ...tokens, user: { id: user.id, email: user.email, displayName: user.display_name },
        membership: { id: membership.id, tenantId: membership.tenant_id, role: membership.role },
        tenant: tenantResult.rows[0],
      };
    });
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    let payload;
    try { payload = this.jwt.verifyRefresh(refreshToken); }
    catch { throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'Invalid or expired refresh token.' }); }
    const tokenHash = hashToken(refreshToken);
    // Revocation on reuse must be committed even if we subsequently return 401.
    const result = await this.database.inScopedTransaction({ userId: payload.sub, tenantId: payload.tenantId }, async client => {
      const stored = (await client.query<{
        id: string; user_id: string; family_id: string; revoked: boolean;
      }>(
        'SELECT id,user_id,family_id,revoked FROM refresh_tokens WHERE token_hash=$1 AND user_id=$2 AND expires_at>now() FOR UPDATE',
        [tokenHash, payload.sub],
      )).rows[0];
      if (!stored || stored.id !== payload.jti || stored.family_id !== payload.familyId) return { invalid: true as const };
      if (stored.revoked) {
        await client.query('UPDATE refresh_tokens SET revoked=true WHERE family_id=$1', [stored.family_id]);
        return { reuse: true as const };
      }
      await client.query('UPDATE refresh_tokens SET revoked=true WHERE id=$1', [stored.id]);
      const membership = (await client.query<MembershipRow>(
        'SELECT * FROM public.auth_select_membership($1,$2,$3)',
        [stored.user_id, null, payload.tenantId],
      )).rows[0];
      if (!membership || membership.id !== payload.membershipId) return { missingMembership: true as const };
      return { tokens: await this.issueTokens(client, {
        sub: stored.user_id, tenantId: membership.tenant_id, membershipId: membership.id, role: membership.role,
      }, stored.family_id) };
    });
    if (result.invalid) throw new UnauthorizedException({ code: 'TOKEN_EXPIRED', message: 'Refresh token expired.' });
    if (result.reuse) throw new UnauthorizedException({ code: 'TOKEN_REUSE', message: 'Token reuse detected. All sessions revoked.' });
    if (result.missingMembership) throw new ForbiddenException({ code: 'NO_MEMBERSHIP', message: 'No active workspace.' });
    return result.tokens!;
  }

  async signup(email: string, password: string, displayName: string, companyName: string, requestedSlug?: string): Promise<LoginResult> {
    const passwordHash = await hash(password, this.bcryptRounds);
    const tenantId = randomUUID();
    const userId = randomUUID();
    const slug = requestedSlug ?? companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) + '-' + randomBytes(3).toString('hex');
    try {
      return await this.database.inScopedTransaction({ tenantId, userId }, async client => {
        const tenant = (await client.query(
          "INSERT INTO tenants (id,name,slug,status) VALUES ($1,$2,$3,'trial') RETURNING id,slug,name,status",
          [tenantId, companyName, slug],
        )).rows[0];
        const verifyToken = randomBytes(32).toString('hex');
        await client.query(
          "INSERT INTO users (id,email,password_hash,display_name,email_verify_token,email_verify_expires) VALUES ($1,lower(trim($2)),$3,$4,$5,now()+interval '24 hours')",
          [userId,email,passwordHash,displayName,verifyToken],
        );
        const membershipId = (await client.query(
          "INSERT INTO memberships (user_id,tenant_id,role,status) VALUES ($1,$2,'owner','active') RETURNING id",
          [userId,tenantId],
        )).rows[0].id;
        await client.query("INSERT INTO employees (tenant_id,user_id,status) VALUES ($1,$2,'active')", [tenantId,userId]);
        await client.query('INSERT INTO tenant_settings (tenant_id) VALUES ($1)', [tenantId]);
        // Authoritative free plan is seeded in migration 012. Avoid falling
        // back to a paid plan when it is unavailable.
        await client.query(
          "INSERT INTO subscriptions (tenant_id,plan_id,status,billing_cycle,current_period_end) SELECT $1,id,'active','monthly',now()+interval '1 year' FROM plans WHERE name='free' AND status='active'",
          [tenantId],
        );
        const tokens = await this.issueTokens(client, { sub: userId, tenantId, membershipId, role: 'owner' });
        return {
          ...tokens, verifyToken, tenant,
          user: { id: userId, email: email.trim().toLowerCase(), displayName },
          membership: { id: membershipId, tenantId, role: 'owner' },
        };
      });
    } catch (err: any) {
      if (err.code === '23505') throw new ConflictException({ code: 'ACCOUNT_OR_WORKSPACE_EXISTS', message: 'Email or workspace already exists.' });
      throw err;
    }
  }

  async verifyEmail(token: string): Promise<void> {
    const result = await this.database.query('SELECT id FROM public.auth_verify_email($1)', [token]);
    if (result.rowCount === 0) throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Verification link is invalid or expired.' });
  }

  async resendVerification(userId: string): Promise<{ token: string; email: string }> {
    const token = randomBytes(32).toString('hex');
    return this.database.inUserTransaction(userId, async client => {
      const result = await client.query(
        "UPDATE users SET email_verify_token=$1,email_verify_expires=now()+interval '24 hours' WHERE id=$2 RETURNING email",
        [token,userId],
      );
      if (!result.rows[0]) throw new UnauthorizedException();
      return { token, email: result.rows[0].email };
    });
  }

  async requestPasswordReset(email: string): Promise<{ sent: boolean; token?: string }> {
    const user = (await this.database.query('SELECT id FROM public.auth_invite_user($1)', [email])).rows[0];
    if (!user) return { sent: true };
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    await this.database.inUserTransaction(user.id, client => client.query(
      "INSERT INTO password_resets(user_id,token_hash,expires_at) VALUES ($1,$2,now()+interval '1 hour')",
      [user.id,tokenHash],
    ));
    return { sent: true, token };
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const user = (await this.database.query('SELECT id FROM public.auth_reset_user($1)', [tokenHash])).rows[0];
    if (!user) throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Reset token is invalid or expired.' });
    const passwordHash = await hash(newPassword, this.bcryptRounds);
    await this.database.inUserTransaction(user.id, async client => {
      // Re-check and lock within the write transaction to prevent concurrent reuse.
      const tokenRow = (await client.query(
        'SELECT id FROM password_resets WHERE token_hash=$1 AND expires_at>now() AND used_at IS NULL FOR UPDATE',
        [tokenHash],
      )).rows[0];
      if (!tokenRow) throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Reset token is invalid or expired.' });
      await client.query('UPDATE users SET password_hash=$1 WHERE id=$2', [passwordHash,user.id]);
      await client.query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [user.id]);
      await client.query('UPDATE refresh_tokens SET revoked=true WHERE user_id=$1', [user.id]);
    });
  }

  async logout(refreshToken: string): Promise<void> {
    let payload;
    try { payload = this.jwt.verifyRefresh(refreshToken); } catch { return; }
    await this.database.inUserTransaction(payload.sub, client => client.query(
      'UPDATE refresh_tokens SET revoked=true WHERE token_hash=$1 AND user_id=$2',
      [hashToken(refreshToken), payload.sub],
    ));
  }

  private async issueTokens(client: PoolClient, accessPayload: AccessTokenPayload, familyId?: string): Promise<TokenPair> {
    const accessToken = this.jwt.signAccess(accessPayload);
    const jti = randomUUID();
    const family = familyId ?? randomUUID();
    const refreshToken = this.jwt.signRefresh({
      sub: accessPayload.sub, tenantId: accessPayload.tenantId, membershipId: accessPayload.membershipId, jti, familyId: family,
    });
    await client.query(
      "INSERT INTO refresh_tokens(id,user_id,token_hash,family_id,expires_at) VALUES ($1,$2,$3,$4,now()+interval '1 second' * $5)",
      [jti,accessPayload.sub,hashToken(refreshToken),family,this.jwt.refreshExpiresSeconds],
    );
    return { accessToken, refreshToken, expiresIn: this.jwt.accessExpiresSeconds };
  }
}

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
