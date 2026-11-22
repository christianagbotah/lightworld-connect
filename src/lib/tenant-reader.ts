import { Pool, type PoolClient } from 'pg';
import { getDatabase } from './database';
import { isUuid } from './console-policy';

// The deployment role may read only tenant-scoped rows. For production use
// a distinct PostgreSQL LOGIN which cannot SET ROLE to the table owner.
// The transitional SET ROLE path is only available to isolated dev servers.
let restrictedPool: Pool | undefined;

function restrictedDatabase(): Pool {
  const source = process.env.LWC_TENANT_READER_DATABASE_URL;
  if (!source) throw new Error('Dedicated tenant reader database credentials are required.');
  if (source === process.env.DATABASE_URL) {
    throw new Error('Tenant reader must not share the application database credentials.');
  }
  if (!restrictedPool) {
    restrictedPool = new Pool({
      connectionString: source,
      max: 4,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 10000,
      statement_timeout: 5000,
      application_name: 'lightworld_connect_tenant_reader',
      ...(process.env.DATABASE_SSL_MODE === 'require'
        ? { ssl: { rejectUnauthorized: true } } : {}),
    });
    restrictedPool.on('error', () => { /* External database monitoring is a launch requirement. */ });
  }
  return restrictedPool;
}

export async function withTenantReader<T>(
  authenticatedCustomerId: string,
  sessionTokenHash: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (!isUuid(authenticatedCustomerId)) throw new Error('Invalid authenticated tenant principal.');
  if (!/^[a-f0-9]{64}$/.test(sessionTokenHash)) {
    throw new Error('An authenticated session hash is required for restricted reads.');
  }
  const role = process.env.LWC_TENANT_READER_ROLE;
  if (!role || !/^[a-z_][a-z0-9_]{0,62}$/.test(role)) {
    throw new Error('A valid dedicated tenant reader role has not been configured.');
  }
  const dedicatedLogin = Boolean(process.env.LWC_TENANT_READER_DATABASE_URL);
  if (!dedicatedLogin && process.env.NODE_ENV === 'production') {
    throw new Error('Refusing production tenant reads without separate restricted database credentials.');
  }
  const client = await (dedicatedLogin ? restrictedDatabase() : getDatabase()).connect();
  try {
    await client.query('BEGIN READ ONLY');
    // Compatibility for local non-production development only.
    if (!dedicatedLogin) await client.query('SET LOCAL ROLE "' + role + '"');

    const permission = await client.query<{
      actual_role: string; login_role: string; superuser: boolean; bypass_rls: boolean;
      create_role: boolean; create_db: boolean; row_security: string;
      owned_table_count: string; owner_memberships: string;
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
           AND pg_has_role(current_user,c.relowner,'MEMBER')) AS owner_memberships
      FROM pg_roles r WHERE r.rolname=current_user
    `, [['organizations','organization_memberships','organization_contacts',
      'sites','gateways','partner_settlements',
      'customers','customer_devices','demo_customer_quotes','sandbox_payment_intents',
      'sandbox_payment_events','orders','entitlements','wifi_sessions','payment_events',
      'provider_operations','customer_sessions','customer_credentials',
      'ci_esim_payment_evidence']]);
    const current = permission.rows[0];
    if (!current || current.actual_role !== role ||
        (dedicatedLogin && current.login_role !== role) ||
        current.superuser || current.bypass_rls || current.create_role || current.create_db ||
        current.row_security !== 'on' ||
        Number(current.owned_table_count) > 0 || Number(current.owner_memberships) > 0) {
      throw new Error('Tenant reader is not an independently restricted PostgreSQL login.');
    }

    // The session identifier is server-side only, transaction-scoped, and
    // resolved by a SECURITY DEFINER function to the actual customer.
    await client.query("SELECT set_config('lwc.session_hash',$1,true)",[sessionTokenHash]);
    const identity = await client.query<{ authenticated_id: string | null }>(
      'SELECT public.lwc_authenticated_customer() AS authenticated_id',
    );
    if (identity.rows[0]?.authenticated_id !== authenticatedCustomerId) {
      throw new Error('The restricted reader session is invalid, revoked or belongs to another account.');
    }
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* Release a failed transaction. */ }
    throw error;
  } finally {
    client.release();
  }
}
