import { Body, Controller, Headers, HttpCode, Post, RawBodyRequest, Req } from '@nestjs/common';
import { IsIn, IsString, IsUrl } from 'class-validator';

import { PaymentsService } from './payments.service';
import { CurrentUser, Public, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';

class CreateCheckoutDto {
  @IsString()
  planName: string;

  @IsIn(['monthly', 'yearly'])
  billingCycle: 'monthly' | 'yearly';

  @IsUrl()
  successUrl: string;

  @IsUrl()
  cancelUrl: string;
}

class PortalDto {
  @IsUrl()
  returnUrl: string;
}

@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('checkout')
  @Roles('owner', 'admin')
  async createCheckout(@CurrentUser() user: AccessTokenPayload, @Body() body: CreateCheckoutDto) {
    return this.payments.createCheckoutSession({
      tenantId: user.tenantId,
      userId: user.sub,
      planName: body.planName,
      billingCycle: body.billingCycle,
      successUrl: body.successUrl,
      cancelUrl: body.cancelUrl,
    });
  }

  @Post('portal')
  @Roles('owner', 'admin')
  async customerPortal(@CurrentUser() user: AccessTokenPayload, @Body() body: PortalDto) {
    const url = await this.payments.getCustomerPortalUrl(user.tenantId, user.sub, body.returnUrl);
    return { portalUrl: url };
  }

  @Public()
  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Req() req: RawBodyRequest<any>,
    @Headers('stripe-signature') signature: string,
  ) {
    await this.payments.handleWebhook(req.rawBody, signature);
    return { received: true };
  }
}
