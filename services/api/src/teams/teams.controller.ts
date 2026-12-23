import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

import { CurrentUser, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { TeamsService } from './teams.service';

class CreateTeamDto {
  @IsString() @MinLength(2) @MaxLength(100) name: string;
  @IsOptional() @IsUUID() managerId?: string;
}

class UpdateTeamDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(100) name?: string;
  @IsOptional() @IsUUID() managerId?: string;
}

class AssignEmployeeDto {
  @IsUUID() employeeId: string;
}

@Controller('teams')
@Roles('owner', 'admin', 'manager')
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  @Post()
  @Roles('owner', 'admin')
  async create(@CurrentUser() user: AccessTokenPayload, @Body() body: CreateTeamDto) {
    return this.teams.create(user, body.name, body.managerId);
  }

  @Get()
  async list(@CurrentUser() user: AccessTokenPayload) {
    return this.teams.list(user.tenantId);
  }

  @Patch(':id')
  @Roles('owner', 'admin')
  async update(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() body: UpdateTeamDto) {
    return this.teams.update(user, id, body.name, body.managerId);
  }

  @Post(':id/members')
  @Roles('owner', 'admin')
  async assign(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string, @Body() body: AssignEmployeeDto) {
    return this.teams.assignEmployee(user, id, body.employeeId);
  }

  @Delete(':id/members/:employeeId')
  @Roles('owner', 'admin')
  async removeMember(@CurrentUser() user: AccessTokenPayload, @Param('id') teamId: string, @Param('employeeId') employeeId: string) {
    return this.teams.removeEmployee(user, teamId, employeeId);
  }

  @Delete(':id')
  @Roles('owner', 'admin')
  async delete(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.teams.delete(user, id);
  }
}
