import { Controller, Get, Param, Query } from '@nestjs/common';
import { IsOptional, IsString } from 'class-validator';

import { CurrentUser, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { AnalyticsService } from './analytics.service';

@Controller()
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('analytics/summary')
  @Roles('owner', 'admin')
  async summary(
    @CurrentUser() user: AccessTokenPayload,
    @Query('range') range?: string,
  ) {
    return this.analytics.getSummary(user, range || '7d');
  }

  @Get('reports/dashboard')
  @Roles('owner', 'admin', 'manager')
  async dashboard(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') dateFrom?: string,
    @Query('to') dateTo?: string,
  ) {
    const from = dateFrom ?? new Date().toISOString().slice(0, 10);
    const to = dateTo ?? from;
    return this.analytics.getDashboard(user, from, to);
  }

  @Get('reports/team/:teamId')
  @Roles('owner', 'admin', 'manager')
  async teamDrilldown(
    @CurrentUser() user: AccessTokenPayload,
    @Param('teamId') teamId: string,
    @Query('from') dateFrom?: string,
    @Query('to') dateTo?: string,
  ) {
    const from = dateFrom ?? new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const to = dateTo ?? new Date().toISOString().slice(0, 10);
    return this.analytics.getTeamDrilldown(user, teamId, from, to);
  }

  @Get('reports/employee/:employeeId')
  @Roles('owner', 'admin', 'manager')
  async employeeReport(
    @CurrentUser() user: AccessTokenPayload,
    @Param('employeeId') employeeId: string,
    @Query('from') dateFrom?: string,
    @Query('to') dateTo?: string,
  ) {
    const from = dateFrom ?? new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const to = dateTo ?? new Date().toISOString().slice(0, 10);
    return this.analytics.getEmployeeReport(user, employeeId, from, to);
  }

  @Get('reports/calls')
  async listCalls(
    @CurrentUser() user: AccessTokenPayload,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('direction') direction?: string,
    @Query('result') result?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.analytics.getCallList(user, {
      limit: Math.max(1, Math.min(Number.parseInt(limit ?? '50', 10) || 50, 200)),
      offset: Math.max(0, Number.parseInt(offset ?? '0', 10) || 0),
      direction,
      result,
      employeeId,
    });
  }
}
