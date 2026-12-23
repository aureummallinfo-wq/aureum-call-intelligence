import { Body, Controller, Delete, Get, HttpCode, Patch, Post, Query } from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength, Matches } from 'class-validator';

import { CurrentUser, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { TenantsService } from './tenants.service';

class CreateTenantDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name: string;

  @IsString()
  @MinLength(3)
  @MaxLength(50)
  @Matches(/^[a-z0-9-]+$/, { message: 'Slug must be lowercase alphanumeric with hyphens.' })
  slug: string;
}

class DeletionRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Post()
  async create(
    @Body() body: CreateTenantDto,
    @CurrentUser() user: AccessTokenPayload,
  ) {
    return this.tenants.create(body.name, body.slug, user.sub);
  }

  @Get()
  @Roles('owner', 'admin')
  async list(@CurrentUser() user: AccessTokenPayload) {
    return this.tenants.list(user.tenantId);
  }

  @Get('settings')
  async getSettings(@CurrentUser() user: AccessTokenPayload) {
    return this.tenants.getSettings(user.tenantId);
  }

  @Patch('settings')
  @Roles('owner', 'admin')
  async updateSettings(
    @Body() body: Record<string, any>,
    @CurrentUser() user: AccessTokenPayload,
  ) {
    return this.tenants.updateSettings(user.tenantId, body);
  }

  @Get('export')
  @Roles('owner')
  async exportData(@CurrentUser() user: AccessTokenPayload) {
    return this.tenants.exportData(user.tenantId);
  }

  @Post('request-deletion')
  @Roles('owner')
  @HttpCode(200)
  async requestDeletion(
    @CurrentUser() user: AccessTokenPayload,
    @Body() body: DeletionRequestDto,
  ) {
    return this.tenants.requestDeletion(user.tenantId, user.sub, body.reason);
  }

  @Delete('cancel-deletion')
  @Roles('owner')
  async cancelDeletion(@CurrentUser() user: AccessTokenPayload) {
    return this.tenants.cancelDeletion(user.tenantId);
  }
}
