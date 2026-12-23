import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { AnalyticsModule } from './analytics/analytics.module';
import { BillingModule } from './billing/billing.module';
import { ApiKeysModule } from './apikeys/apikeys.module';
import { AuditInterceptor } from './audit/audit.interceptor';
import { AuditModule } from './audit/audit.module';
import { AuthGuard } from './auth/auth.guard';
import { AuthModule } from './auth/auth.module';
import { CallsModule } from './calls/calls.module';
import { ContactsModule } from './contacts/contacts.module';
import { DatabaseModule } from './database/database.module';
import { DevicesModule } from './devices/devices.module';
import { DispositionsModule } from './dispositions/dispositions.module';
import { EmployeesModule } from './employees/employees.module';
import { HealthController } from './health/health.controller';
import { NotificationsModule } from './notifications/notifications.module';
import { PaymentsModule } from './payments/payments.module';
import { QueueModule } from './queue/queue.module';
import { RealtimeModule } from './realtime/realtime.module';
import { RecordingsModule } from './recordings/recordings.module';
import { SearchModule } from './search/search.module';
import { TeamsModule } from './teams/teams.module';
import { TenantsModule } from './tenants/tenants.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { AlertingExceptionFilter } from './common/alerting-exception.filter';
import { ErrorAlertingService } from './common/error-alerting.service';
import { RequestLoggerMiddleware } from './common/request-logger.middleware';
import { TenantRateLimitGuard } from './common/tenant-rate-limit.guard';

function rateLimit(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 && value <= 100000 ? value : fallback;
}

@Module({
  imports: [
    ThrottlerModule.forRoot([
      { name: 'short', ttl: 1000, limit: rateLimit('THROTTLE_SHORT_LIMIT', 20) },
      { name: 'medium', ttl: 60_000, limit: rateLimit('THROTTLE_MEDIUM_LIMIT', 200) },
      { name: 'long', ttl: 3600_000, limit: rateLimit('THROTTLE_LONG_LIMIT', 5000) },
    ]),
    DatabaseModule,
    AuthModule,
    AuditModule,
    CallsModule,
    ContactsModule,
    TenantsModule,
    TeamsModule,
    EmployeesModule,
    DevicesModule,
    DispositionsModule,
    AnalyticsModule,
    WebhooksModule,
    ApiKeysModule,
    RecordingsModule,
    QueueModule,
    RealtimeModule,
    SearchModule,
    BillingModule,
    NotificationsModule,
    PaymentsModule,
  ],
  controllers: [HealthController],
  providers: [
    ErrorAlertingService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: TenantRateLimitGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_FILTER, useClass: AlertingExceptionFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes('*');
  }
}
