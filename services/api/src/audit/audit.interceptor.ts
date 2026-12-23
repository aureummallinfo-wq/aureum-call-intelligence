import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';

import { AuthenticatedRequest } from '../auth/auth.guard';
import { AuditService } from './audit.service';

const AUDITED_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!AUDITED_METHODS.has(request.method) || !request.user) {
      return next.handle();
    }

    const action = `${request.method} ${request.route?.path ?? request.url}`;
    const resourceType = context.getClass().name.replace('Controller', '').toLowerCase();

    return next.handle().pipe(
      tap(() => {
        this.audit.log({
          tenantId: request.user!.tenantId,
          actorId: request.user!.sub,
          actorType: 'user',
          action,
          resourceType,
          resourceId: request.params?.id as string | undefined,
          ipAddress: request.ip,
        });
      }),
    );
  }
}
