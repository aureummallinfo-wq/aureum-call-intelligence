import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { AccessTokenPayload, JwtService } from './jwt.service';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES_KEY = 'roles';
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AccessTokenPayload => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) throw new UnauthorizedException();
    return request.user;
  },
);

export interface AuthenticatedRequest extends Request {
  user?: AccessTokenPayload;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException({ code: 'TOKEN_REQUIRED', message: 'Authorization header required.' });
    }
    const token = header.slice(7);
    try {
      request.user = this.jwt.verifyAccess(token);
    } catch {
      throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'Invalid or expired token.' });
    }

    // Some legacy endpoints use the optional tenant header. It may never
    // override the tenant cryptographically bound to the access token.
    const requestedTenant = request.headers['x-tenant-id'];
    if (requestedTenant !== undefined && requestedTenant !== request.user.tenantId) {
      throw new ForbiddenException({ code: 'TENANT_MISMATCH', message: 'Tenant header does not match authenticated workspace.' });
    }
    request.headers['x-tenant-id'] = request.user.tenantId;

    const requiredRoles = this.reflector.getAllAndOverride<string[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requiredRoles && !requiredRoles.includes(request.user.role)) {
      throw new ForbiddenException({ code: 'INSUFFICIENT_ROLE', message: 'Insufficient permissions.' });
    }

    return true;
  }
}
