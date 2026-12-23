import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

import { CurrentUser, Public, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { DatabaseService } from '../database/database.service';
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
    private readonly database: DatabaseService,
  ) {}

  @Post('enrollment-code')
  @Roles('owner', 'admin')
  async generateCode(
    @CurrentUser() user: AccessTokenPayload,
    @Body() body: GenerateCodeDto,
  ) {
    return this.devices.generateEnrollmentCode(user, body.employeeId);
  }

  @Post('enroll')
  @Public()
  @HttpCode(200)
  async completeEnrollment(@Body() body: CompleteEnrollmentDto) {
    const tenantResult = await this.database.query(
      `select id from public.enrollment_tenant($1, $2)`,
      [body.tenantSlug, createHash('sha256').update(body.enrollmentCode).digest()],
    );
    if (tenantResult.rowCount === 0) {
      throw new UnauthorizedException({ code: 'INVALID_ENROLLMENT_CODE', message: 'Invalid or expired enrollment code.' });
    }
    return this.devices.completeEnrollment(tenantResult.rows[0].id, body.enrollmentCode, {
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
