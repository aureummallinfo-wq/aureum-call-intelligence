import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

import { CurrentUser } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { DispositionsService } from './dispositions.service';

const VALID_DISPOSITIONS = [
  'interested', 'not_interested', 'callback', 'no_answer',
  'wrong_number', 'do_not_call', 'sale_closed', 'follow_up',
] as const;

class SetDispositionDto {
  @IsString()
  @IsIn(VALID_DISPOSITIONS)
  disposition: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsString()
  followUpAt?: string;
}

@Controller('calls')
export class DispositionsController {
  constructor(private readonly dispositions: DispositionsService) {}

  @Post(':callId/disposition')
  async set(
    @CurrentUser() user: AccessTokenPayload,
    @Param('callId') callId: string,
    @Body() body: SetDispositionDto,
  ) {
    return this.dispositions.setDisposition(user.tenantId, callId, user.sub, body);
  }

  @Get(':callId/disposition')
  async get(@CurrentUser() user: AccessTokenPayload, @Param('callId') callId: string) {
    return this.dispositions.getDisposition(user.tenantId, callId);
  }

  @Get('follow-ups')
  async followUps(
    @CurrentUser() user: AccessTokenPayload,
    @Query('employeeId') employeeId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.dispositions.listFollowUps(user.tenantId, { employeeId, from, to });
  }
}
