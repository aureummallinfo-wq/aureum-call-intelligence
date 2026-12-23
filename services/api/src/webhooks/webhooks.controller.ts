import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ArrayNotEmpty, IsArray, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';

import { CurrentUser, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { WebhooksService } from './webhooks.service';

class CreateEndpointDto {
  @IsUrl()
  url: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  events: string[];

  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;
}

@Controller('webhooks')
@Roles('owner', 'admin')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Post()
  async create(
    @CurrentUser() user: AccessTokenPayload,
    @Body() body: CreateEndpointDto,
  ) {
    return this.webhooks.createEndpoint(user.tenantId, body.url, body.events, body.description);
  }

  @Get()
  async list(@CurrentUser() user: AccessTokenPayload) {
    return this.webhooks.listEndpoints(user.tenantId);
  }

  @Get(':endpointId/deliveries')
  async deliveries(
    @CurrentUser() user: AccessTokenPayload,
    @Param('endpointId') endpointId: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.webhooks.listDeliveries(
      user.tenantId,
      endpointId,
      Math.min(Number(limit) || 50, 200),
      Number(offset) || 0,
    );
  }

  @Post(':endpointId/deliveries/:deliveryId/retry')
  async retry(
    @CurrentUser() user: AccessTokenPayload,
    @Param('endpointId') endpointId: string,
    @Param('deliveryId') deliveryId: string,
  ) {
    return this.webhooks.retryDelivery(user.tenantId, endpointId, deliveryId);
  }

  @Delete(':id')
  async remove(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
  ) {
    return this.webhooks.deleteEndpoint(user.tenantId, id);
  }
}
