import { CanActivate, ExecutionContext, HttpException, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';

const PLAN_LIMITS: Record<string, number> = {
  free: 100,
  starter: 500,
  professional: 2000,
  enterprise: Number.MAX_SAFE_INTEGER,
};

@Injectable()
export class TenantRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(TenantRateLimitGuard.name);
  private readonly window = new Map<string, { count: number; resetAt: number }>();
  private lastCleanup = Date.now();

  constructor(private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { user?: any }>();
    const tenantId: string | undefined = req.user?.tenantId;
    if (!tenantId) return true;

    const plan: string = req.user?.plan || 'free';
    const limit = PLAN_LIMITS[plan] ?? PLAN_LIMITS.free;
    if (limit === Number.MAX_SAFE_INTEGER) return true;

    const now = Date.now();
    const windowMs = 60_000;

    if (now - this.lastCleanup > 300_000) this.cleanup(now);

    const key = `${tenantId}`;
    const entry = this.window.get(key);
    if (!entry || entry.resetAt < now) {
      this.window.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    entry.count++;
    if (entry.count > limit) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      throw new HttpException(
        {
          code: 'TENANT_RATE_LIMIT',
          message: `Rate limit exceeded for plan "${plan}" (${limit}/min). Try again in ${retryAfter}s.`,
          plan,
          limit,
          retryAfter,
        },
        429,
      );
    }
    return true;
  }

  private cleanup(now: number) {
    for (const [k, v] of this.window) if (v.resetAt < now) this.window.delete(k);
    this.lastCleanup = now;
  }
}
