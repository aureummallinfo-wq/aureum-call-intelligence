import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';

@Injectable()
export class AnalyticsService {
  constructor(private readonly database: DatabaseService) {}

  async recomputeDailyMetrics(tenantId: string, employeeId: string, date: string) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      await client.query(
        `insert into daily_agent_metrics (
           tenant_id, employee_id, metric_date,
           total_calls, connected_calls, missed_calls, rejected_calls,
           incoming_calls, outgoing_calls, unique_customers,
           total_duration_seconds, avg_duration_seconds,
           first_call_at, last_call_at, computed_at
         )
         select
           ce.tenant_id,
           d.employee_id,
           $3::date,
           count(*)::int,
           count(*) filter (where ce.result = 'connected')::int,
           count(*) filter (where ce.result = 'missed')::int,
           count(*) filter (where ce.result = 'rejected')::int,
           count(*) filter (where ce.direction = 'incoming')::int,
           count(*) filter (where ce.direction = 'outgoing')::int,
           count(distinct ce.remote_number_hash)::int,
           coalesce(sum(ce.duration_seconds), 0)::bigint,
           coalesce(avg(ce.duration_seconds) filter (where ce.duration_seconds > 0), 0)::int,
           min(ce.occurred_at),
           max(ce.occurred_at),
           now()
         from call_events ce
         join devices d on d.id = ce.device_id and d.tenant_id = ce.tenant_id
         where ce.tenant_id = $1
           and d.employee_id = $2
           and ce.occurred_at::date = $3::date
           and ce.ingestion_state = 'accepted'
         group by ce.tenant_id, d.employee_id
         on conflict (tenant_id, employee_id, metric_date) do update set
           total_calls = excluded.total_calls,
           connected_calls = excluded.connected_calls,
           missed_calls = excluded.missed_calls,
           rejected_calls = excluded.rejected_calls,
           incoming_calls = excluded.incoming_calls,
           outgoing_calls = excluded.outgoing_calls,
           unique_customers = excluded.unique_customers,
           total_duration_seconds = excluded.total_duration_seconds,
           avg_duration_seconds = excluded.avg_duration_seconds,
           first_call_at = excluded.first_call_at,
           last_call_at = excluded.last_call_at,
           computed_at = now()`,
        [tenantId, employeeId, date],
      );
    });
  }

  async getDashboard(tenantId: string, dateFrom: string, dateTo: string) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const summary = await client.query(
        `select
           coalesce(sum(total_calls), 0)::int as total_calls,
           coalesce(sum(connected_calls), 0)::int as connected_calls,
           coalesce(sum(missed_calls), 0)::int as missed_calls,
           coalesce(sum(rejected_calls), 0)::int as rejected_calls,
           coalesce(sum(incoming_calls), 0)::int as incoming_calls,
           coalesce(sum(outgoing_calls), 0)::int as outgoing_calls,
           coalesce(sum(unique_customers), 0)::int as unique_customers,
           coalesce(sum(total_duration_seconds), 0)::bigint as total_duration_seconds,
           count(distinct employee_id)::int as active_agents
         from daily_agent_metrics
         where tenant_id = $1 and metric_date between $2 and $3`,
        [tenantId, dateFrom, dateTo],
      );

      const byAgent = await client.query(
        `select
           dam.employee_id, u.display_name,
           sum(dam.total_calls)::int as total_calls,
           sum(dam.connected_calls)::int as connected_calls,
           sum(dam.missed_calls)::int as missed_calls,
           sum(dam.total_duration_seconds)::bigint as total_duration_seconds
         from daily_agent_metrics dam
         join employees e on e.id = dam.employee_id and e.tenant_id = dam.tenant_id
         join users u on u.id = e.user_id
         where dam.tenant_id = $1 and dam.metric_date between $2 and $3
         group by dam.employee_id, u.display_name
         order by sum(dam.total_calls) desc`,
        [tenantId, dateFrom, dateTo],
      );

      const deviceHealth = await client.query(
        `select status, count(*)::int as count from devices
         where tenant_id = $1 and status not in ('pending', 'revoked', 'replaced')
         group by status`,
        [tenantId],
      );

      return {
        summary: summary.rows[0],
        agentPerformance: byAgent.rows,
        deviceHealth: deviceHealth.rows,
      };
    });
  }

  async getSummary(tenantId: string, range: string) {
    const days = range === '1d' ? 1 : range === '30d' ? 30 : range === '90d' ? 90 : 7;
    const result = await this.database.tenantQuery(tenantId,
      `SELECT
         count(*)::int AS "totalCalls",
         count(*) FILTER (WHERE result IN ('connected', 'answered'))::int AS "answered",
         count(*) FILTER (WHERE result = 'missed')::int AS "missed",
         coalesce(avg(duration_seconds) FILTER (WHERE duration_seconds > 0), 0)::int AS "avgDuration",
         count(*) FILTER (WHERE has_recording = true)::int AS "recordings"
       FROM call_events
       WHERE tenant_id = $1 AND occurred_at >= now() - make_interval(days => $2)`,
      [tenantId, days],
    );

    const devicesResult = await this.database.tenantQuery(tenantId,
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE last_seen_at > now() - interval '5 minutes')::int AS online
       FROM devices WHERE tenant_id = $1 AND status IN ('healthy', 'warning')`,
      [tenantId],
    );

    const employeesResult = await this.database.tenantQuery(tenantId,
      `SELECT count(*)::int AS total FROM employees WHERE tenant_id = $1 AND status = 'active'`,
      [tenantId],
    );

    const webhooksResult = await this.database.tenantQuery(tenantId,
      `SELECT count(*)::int AS total FROM webhook_deliveries
       WHERE tenant_id = $1 AND status = 'delivered' AND created_at >= now() - make_interval(days => $2)`,
      [tenantId, days],
    );

    const topEmployees = await this.database.tenantQuery(tenantId,
      `SELECT tm.id, u.display_name AS "displayName", u.email,
              count(ce.id)::int AS "totalCalls",
              count(ce.id) FILTER (WHERE ce.result IN ('connected', 'answered'))::int AS "answered",
              coalesce(avg(ce.duration_seconds) FILTER (WHERE ce.duration_seconds > 0), 0)::int AS "avgDuration"
       FROM employees tm
       JOIN users u ON u.id = tm.user_id
       JOIN devices d ON d.employee_id = tm.id AND d.tenant_id = tm.tenant_id
       JOIN call_events ce ON ce.device_id = d.id AND ce.tenant_id = d.tenant_id
         AND ce.occurred_at >= now() - make_interval(days => $2)
       WHERE tm.tenant_id = $1
       GROUP BY tm.id, u.display_name, u.email
       ORDER BY count(ce.id) DESC LIMIT 10`,
      [tenantId, days],
    );

    const stats = result.rows[0];
    const devices = devicesResult.rows[0];

    return {
      ...stats,
      activeEmployees: employeesResult.rows[0]?.total ?? 0,
      devicesOnline: devices?.online ?? 0,
      webhooksSent: webhooksResult.rows[0]?.total ?? 0,
      topEmployees: topEmployees.rows,
    };
  }

  async getTeamDrilldown(tenantId: string, teamId: string, dateFrom: string, dateTo: string) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const teamInfo = await client.query(
        `select t.id, t.name, count(tm.id)::int as member_count
         from teams t
         left join employees tm on tm.team_id = t.id and tm.tenant_id = t.tenant_id
         where t.tenant_id = $1 and t.id = $2
         group by t.id`,
        [tenantId, teamId],
      );
      if (teamInfo.rowCount === 0) return null;

      const memberStats = await client.query(
        `select
           e.id as employee_id, u.display_name, u.email,
           coalesce(sum(dam.total_calls), 0)::int as total_calls,
           coalesce(sum(dam.connected_calls), 0)::int as connected_calls,
           coalesce(sum(dam.missed_calls), 0)::int as missed_calls,
           coalesce(sum(dam.total_duration_seconds), 0)::bigint as total_duration_seconds,
           coalesce(avg(dam.avg_duration_seconds), 0)::int as avg_duration_seconds,
           coalesce(sum(dam.unique_customers), 0)::int as unique_customers
         from employees e
         join users u on u.id = e.user_id
         left join daily_agent_metrics dam on dam.employee_id = e.id
           and dam.tenant_id = e.tenant_id
           and dam.metric_date between $3 and $4
         where e.tenant_id = $1 and e.team_id = $2
         group by e.id, u.display_name, u.email
         order by coalesce(sum(dam.total_calls), 0) desc`,
        [tenantId, teamId, dateFrom, dateTo],
      );

      const dailyTrend = await client.query(
        `select
           dam.metric_date::text as date,
           sum(dam.total_calls)::int as total_calls,
           sum(dam.connected_calls)::int as connected_calls,
           sum(dam.missed_calls)::int as missed_calls,
           sum(dam.total_duration_seconds)::bigint as total_duration_seconds
         from daily_agent_metrics dam
         join employees tm on tm.id = dam.employee_id and tm.tenant_id = dam.tenant_id
         where dam.tenant_id = $1 and tm.team_id = $2
           and dam.metric_date between $3 and $4
         group by dam.metric_date
         order by dam.metric_date`,
        [tenantId, teamId, dateFrom, dateTo],
      );

      const dispositions = await client.query(
        `select cd.disposition, count(*)::int as count
         from call_dispositions cd
         join call_events ce on ce.id = cd.call_event_id and ce.tenant_id = cd.tenant_id
         join devices d on d.id = ce.device_id and d.tenant_id = ce.tenant_id
         join employees tm on tm.id = d.employee_id and tm.tenant_id = d.tenant_id
         where cd.tenant_id = $1 and tm.team_id = $2
           and ce.occurred_at::date between $3 and $4
         group by cd.disposition
         order by count(*) desc`,
        [tenantId, teamId, dateFrom, dateTo],
      );

      return {
        team: teamInfo.rows[0],
        members: memberStats.rows,
        dailyTrend: dailyTrend.rows,
        dispositionBreakdown: dispositions.rows,
      };
    });
  }

  async getEmployeeReport(tenantId: string, employeeId: string, dateFrom: string, dateTo: string) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const empInfo = await client.query(
        `select e.id, u.display_name, u.email, m.role
         from employees e
         join users u on u.id = e.user_id
         join memberships m on m.user_id = e.user_id and m.tenant_id = e.tenant_id
         where e.tenant_id = $1 and e.id = $2`,
        [tenantId, employeeId],
      );
      if (empInfo.rowCount === 0) return null;

      const dailyMetrics = await client.query(
        `select metric_date::text as date,
                total_calls, connected_calls, missed_calls, rejected_calls,
                incoming_calls, outgoing_calls, unique_customers,
                total_duration_seconds, avg_duration_seconds,
                first_call_at, last_call_at
         from daily_agent_metrics
         where tenant_id = $1 and employee_id = $2
           and metric_date between $3 and $4
         order by metric_date`,
        [tenantId, employeeId, dateFrom, dateTo],
      );

      const totals = await client.query(
        `select
           coalesce(sum(total_calls), 0)::int as total_calls,
           coalesce(sum(connected_calls), 0)::int as connected_calls,
           coalesce(sum(missed_calls), 0)::int as missed_calls,
           coalesce(sum(incoming_calls), 0)::int as incoming_calls,
           coalesce(sum(outgoing_calls), 0)::int as outgoing_calls,
           coalesce(sum(unique_customers), 0)::int as unique_customers,
           coalesce(sum(total_duration_seconds), 0)::bigint as total_duration_seconds,
           coalesce(avg(avg_duration_seconds), 0)::int as avg_duration_seconds
         from daily_agent_metrics
         where tenant_id = $1 and employee_id = $2
           and metric_date between $3 and $4`,
        [tenantId, employeeId, dateFrom, dateTo],
      );

      const dispositions = await client.query(
        `select cd.disposition, count(*)::int as count
         from call_dispositions cd
         join call_events ce on ce.id = cd.call_event_id and ce.tenant_id = cd.tenant_id
         join devices d on d.id = ce.device_id and d.tenant_id = ce.tenant_id
         where cd.tenant_id = $1 and d.employee_id = $2
           and ce.occurred_at::date between $3 and $4
         group by cd.disposition
         order by count(*) desc`,
        [tenantId, employeeId, dateFrom, dateTo],
      );

      return {
        employee: empInfo.rows[0],
        totals: totals.rows[0],
        dailyMetrics: dailyMetrics.rows,
        dispositionBreakdown: dispositions.rows,
      };
    });
  }

  async getCallList(
    tenantId: string,
    options: { limit: number; offset: number; direction?: string; result?: string; employeeId?: string },
  ) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const conditions = ['ce.tenant_id = $1'];
      const params: any[] = [tenantId];
      let idx = 2;

      if (options.direction) {
        conditions.push(`ce.direction = $${idx++}`);
        params.push(options.direction);
      }
      if (options.result) {
        conditions.push(`ce.result = $${idx++}`);
        params.push(options.result);
      }
      if (options.employeeId) {
        conditions.push(`d.employee_id = $${idx++}`);
        params.push(options.employeeId);
      }

      const where = conditions.join(' and ');
      const countResult = await client.query(
        `select count(*)::int as total from call_events ce
         join devices d on d.id = ce.device_id and d.tenant_id = ce.tenant_id
         where ${where}`,
        params,
      );

      const dataResult = await client.query(
        `select ce.id, ce.direction, ce.result, ce.duration_seconds,
                ce.occurred_at, ce.ended_at, ce.remote_number_last4,
                ce.remote_number_state, ce.sim_evidence,
                ce.ingestion_state, ce.created_at,
                d.device_model, d.manufacturer
         from call_events ce
         join devices d on d.id = ce.device_id and d.tenant_id = ce.tenant_id
         where ${where}
         order by ce.occurred_at desc
         limit $${idx++} offset $${idx++}`,
        [...params, options.limit, options.offset],
      );

      return {
        total: countResult.rows[0].total,
        limit: options.limit,
        offset: options.offset,
        calls: dataResult.rows,
      };
    });
  }
}
