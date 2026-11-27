import { Pool } from 'pg';

// A separate LOGIN with only EXECUTE on the tightly scoped security-definer
// profile update procedure. It must not inherit schema-owner privileges.
let writerPool: Pool | undefined;

export type UpdatedProfileRow = {
  id: string;
  email: string;
  display_name: string;
  identity_status: string;
  email_verified_at: Date | null;
  mfa_enabled_at: Date | null;
};

function restrictedWriter(): Pool {
  const url = process.env.LWC_PROFILE_WRITER_DATABASE_URL;
  const role = process.env.LWC_PROFILE_WRITER_ROLE;
  if (!url || !role || !/^[a-z_][a-z0-9_]{0,62}$/.test(role)) {
    throw new Error('Restricted profile writer credentials are not configured.');
  }
  if (url === process.env.DATABASE_URL || url === process.env.LWC_TENANT_READER_DATABASE_URL) {
    throw new Error('Profile writer login must not reuse a privileged or reader connection.');
  }
  if (!writerPool) {
    writerPool = new Pool({
      connectionString:url,
      max:2,connectionTimeoutMillis:5000,idleTimeoutMillis:10000,
      statement_timeout:5000,
      application_name:'lightworld_connect_profile_writer',
      ...(process.env.DATABASE_SSL_MODE === 'require'
        ? { ssl:{rejectUnauthorized:true} } : {}),
    });
    writerPool.on('error', () => { /* Alert through external monitoring in production. */ });
  }
  return writerPool;
}

export async function updateProfileThroughRestrictedWriter(
  sessionHash: string, displayName: string,
): Promise<UpdatedProfileRow> {
  if (!/^[a-f0-9]{64}$/.test(sessionHash)) throw new Error('An authenticated session is required.');
  const client = await restrictedWriter().connect();
  try {
    const status = await client.query<{
      actual_role:string; login_role:string;
      superuser:boolean; bypass_rls:boolean; create_role:boolean;
      create_db:boolean; row_security:string; owner_memberships:string;
      owned_table_count:string; forbidden_dml_count:string;
      can_update:boolean; can_read_sessions:boolean; can_run:boolean;
    }>(`
      SELECT current_user AS actual_role, session_user AS login_role,
        r.rolsuper AS superuser, r.rolbypassrls AS bypass_rls,
        r.rolcreaterole AS create_role, r.rolcreatedb AS create_db,
        current_setting('row_security') AS row_security,
        (SELECT count(*)::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relname = ANY($1::text[])
           AND c.relowner=current_user::regrole) AS owned_table_count,
        (SELECT count(*)::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relname = ANY($1::text[])
           AND c.relkind IN ('r','p') AND
           (has_table_privilege(current_user,c.oid,'INSERT') OR
            has_table_privilege(current_user,c.oid,'UPDATE') OR
            has_table_privilege(current_user,c.oid,'DELETE') OR
            has_table_privilege(current_user,c.oid,'TRUNCATE'))) AS forbidden_dml_count,
        (SELECT count(*)::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relname = ANY($1::text[])
           AND pg_has_role(current_user,c.relowner,'MEMBER')) AS owner_memberships,
        has_table_privilege(current_user,'public.customers','UPDATE') AS can_update,
        has_table_privilege(current_user,'public.customer_sessions','SELECT') AS can_read_sessions,
        has_function_privilege(current_user,
          'public.lwc_update_customer_display_name(text,text)','EXECUTE') AS can_run
      FROM pg_roles r WHERE r.rolname=current_user
    `, [['customers','customer_sessions','customer_credentials','customer_mfa',
      'orders','entitlements','organization_memberships','platform_staff','audit_events',
      'organizations','organization_contacts','sites','gateways','plans','suppliers',
      'customer_devices','demo_customer_quotes','sandbox_payment_intents',
      'sandbox_payment_events','payment_events','provider_operations','wifi_sessions',
      'partner_settlements','outbox_messages','pilot_site_review_events',
      'lab_wifi_accounting_events','lab_wifi_accounting_sessions',
      'ci_esim_payment_evidence']]);
    const permitted = status.rows[0];
    const expected = process.env.LWC_PROFILE_WRITER_ROLE;
    if (!permitted || permitted.actual_role !== expected ||
        permitted.login_role !== expected || permitted.superuser ||
        permitted.bypass_rls || permitted.create_role || permitted.create_db ||
        permitted.row_security !== 'on' ||
        Number(permitted.owned_table_count) > 0 ||
        Number(permitted.owner_memberships) > 0 ||
        Number(permitted.forbidden_dml_count) > 0 || permitted.can_update ||
        permitted.can_read_sessions || !permitted.can_run) {
      throw new Error('Configured profile writer has unsafe privileges.');
    }
    const result = await client.query<UpdatedProfileRow>(
      'SELECT * FROM public.lwc_update_customer_display_name($1,$2)',
      [sessionHash,displayName],
    );
    if (!result.rows[0]) throw new Error('Profile update returned no customer.');
    return result.rows[0];
  } finally {
    client.release();
  }
}
