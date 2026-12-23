import { Body, Controller, Delete, Get, Post } from '@nestjs/common';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { CurrentUser, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { BillingService } from './billing.service';

class SubscribeDto {
  @IsString()
  plan: string;

  @IsOptional()
  @IsIn(['monthly', 'yearly'])
  billingCycle?: 'monthly' | 'yearly';
}

@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('plans')
  getPlans() {
    return this.billing.getPlans();
  }

  @Get('subscription')
  getSubscription(@CurrentUser() user: AccessTokenPayload) {
    return this.billing.getSubscription(user.tenantId);
  }

  @Post('subscribe')
  @Roles('owner', 'admin')
  subscribe(@CurrentUser() user: AccessTokenPayload, @Body() body: SubscribeDto) {
    return this.billing.createSubscription(user.tenantId, body.plan, body.billingCycle);
  }

  @Delete('subscription')
  @Roles('owner', 'admin')
  cancel(@CurrentUser() user: AccessTokenPayload) {
    return this.billing.cancelSubscription(user.tenantId);
  }

  @Get('usage')
  getUsage(@CurrentUser() user: AccessTokenPayload) {
    return this.billing.getUsage(user.tenantId);
  }

  @Get('limits')
  async getLimits(@CurrentUser() user: AccessTokenPayload) {
    const limits = await this.billing.getLimits(user.tenantId);
    const checks = await Promise.all([
      this.billing.checkLimit(user.tenantId, 'employees'),
      this.billing.checkLimit(user.tenantId, 'devices'),
      this.billing.checkLimit(user.tenantId, 'calls'),
    ]);
    return { limits, usage: { employees: checks[0], devices: checks[1], calls: checks[2] } };
  }
}
