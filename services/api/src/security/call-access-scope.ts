/** SQL authorization for call queries using alias ce with parameters
 * $1 tenant ID, $2 user ID, $3 membership ID, $4 token role. Keep each call
 * direct read and search scoped; tenant RLS alone is not employee/team access. */
export const CALL_ACCESS_SCOPE = `EXISTS (SELECT 1 FROM memberships m
    JOIN users u ON u.id=m.user_id AND u.status='active'
    JOIN tenants te ON te.id=m.tenant_id AND te.status IN ('setup','trial','active','past_due')
    LEFT JOIN devices d ON d.tenant_id=ce.tenant_id AND d.id=ce.device_id
    LEFT JOIN employees e ON e.tenant_id=ce.tenant_id AND e.id=d.employee_id
    LEFT JOIN teams t ON t.tenant_id=ce.tenant_id AND t.id=e.team_id
    WHERE m.tenant_id=ce.tenant_id AND m.user_id=$2 AND m.id=$3 AND m.role=$4 AND m.status='active'
      AND (m.role IN ('owner','admin') OR (m.role='agent' AND e.user_id=m.user_id AND e.status='active')
        OR (m.role='manager' AND t.manager_user_id=m.user_id AND e.status='active')))`;

/** Employee report scope using alias e and the same first four parameters. */
export const EMPLOYEE_REPORT_SCOPE = `EXISTS (SELECT 1 FROM memberships m
    JOIN users u ON u.id=m.user_id AND u.status='active'
    JOIN tenants te ON te.id=m.tenant_id AND te.status IN ('setup','trial','active','past_due')
    WHERE m.tenant_id=$1 AND m.user_id=$2 AND m.id=$3 AND m.role=$4 AND m.status='active'
      AND e.tenant_id=m.tenant_id AND (m.role IN ('owner','admin') OR
        (m.role='agent' AND e.user_id=m.user_id AND e.status='active') OR
        (m.role='manager' AND e.status='active' AND EXISTS (SELECT 1 FROM teams t
          WHERE t.tenant_id=e.tenant_id AND t.id=e.team_id AND t.manager_user_id=m.user_id))))`;
