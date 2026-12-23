import { Body, Controller, ForbiddenException, Get, Header, Param, Post, Query } from '@nestjs/common';
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

class InviteEmployeeDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  displayName: string;

  @IsOptional()
  @IsIn(['admin','manager','agent','viewer'])
  role?: string;
}

import { CurrentUser, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { EmployeesService } from './employees.service';

@Controller('employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Post('invite')
  @Roles('owner', 'admin')
  @Header('Cache-Control', 'private, no-store')
  async invite(
    @CurrentUser() user: AccessTokenPayload,
    @Body() body: InviteEmployeeDto,
  ) {
    if (user.role !== 'owner' && body.role === 'admin') throw new ForbiddenException();
    return this.employees.invite(user.tenantId, body.email, body.displayName, body.role);
  }

  @Get()
  @Roles('owner', 'admin', 'manager')
  async list(
    @CurrentUser() user: AccessTokenPayload,
    @Query('teamId') teamId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.employees.list(
      user.tenantId,
      teamId,
      Math.min(Number(limit) || 50, 200),
      Number(offset) || 0,
    );
  }

  @Get(':id')
  async findOne(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
  ) {
    return this.employees.findById(user.tenantId, id);
  }

  @Get(':id/metrics')
  async metrics(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Query('date') date?: string,
  ) {
    return this.employees.getMetrics(user.tenantId, id, date);
  }
}
