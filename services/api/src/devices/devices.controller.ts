import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

import { CurrentUser, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { DevicesService } from './devices.service';

class GenerateCodeDto {
  @IsString()
  employeeId: string;
}

class CompleteEnrollmentDto {
  @IsString()
  tenantSlug: string;

  @IsString()
  @MinLength(8)
  @MaxLength(20)
  enrollmentCode: string;

  @IsString()
  deviceModel: string;

  @IsString()
  manufacturer: string;

  @IsString()
  androidVersion: string;

  @IsString()
  appVersion: string;

  @IsInt()
  @Min(1)
  appBuildNumber: number;

  @IsInt()
  @Min(1)
  @Max(4)
  simCount: number;
}

class HeartbeatDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  batteryLevel?: number;

  @IsOptional()
  batteryOptimizationDisabled?: boolean;
}

@Controller('devices')
export class DevicesController {
  constructor(
    private readonly devices: DevicesService,
  ) {}

  @Post('enrollment-code')
  @Roles('owner', 'admin')
  @Header('Cache-Control', 'private, no-store')
  async generateCode(
    @CurrentUser() user: AccessTokenPayload,
    @Body() body: GenerateCodeDto,
  ) {
    return this.devices.generateEnrollmentCode(user, body.employeeId);
  }

  @Post('enroll')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async completeEnrollment(
    @CurrentUser() user: AccessTokenPayload,
    @Body() body: CompleteEnrollmentDto,
  ) {
    return this.devices.completeEnrollment(user, body.tenantSlug, body.enrollmentCode, {
      deviceModel: body.deviceModel,
      manufacturer: body.manufacturer,
      androidVersion: body.androidVersion,
      appVersion: body.appVersion,
      appBuildNumber: body.appBuildNumber,
      simCount: body.simCount,
    });
  }

  @Get()
  @Roles('owner', 'admin', 'manager')
  async list(
    @CurrentUser() user: AccessTokenPayload,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.devices.list(
      user.tenantId,
      Math.min(Number(limit) || 50, 200),
      Number(offset) || 0,
    );
  }

  @Delete(':id')
  @Roles('owner', 'admin')
  async revoke(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
  ) {
    return this.devices.revoke(user.tenantId, id);
  }

  @Post(':id/heartbeat')
  @HttpCode(200)
  async heartbeat(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() body: HeartbeatDto,
  ) {
    await this.devices.heartbeat(user.tenantId, id, body.batteryLevel, body.batteryOptimizationDisabled);
    return { status: 'ok' };
  }
}
