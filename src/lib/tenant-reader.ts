import type { PoolClient } from 'pg';
import { getDatabase } from './database';
import { isUuid } from './console-policy';

// Defense in depth for partner organization reads. The deployment operator
// must separately create and GRANT a non-owner/non-BYPASSRLS reader role.
// No customer-controlled name or value enters the SQL role identifier.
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
    throw new Error('A dedicated tenant reader role has not been safely configured.');
  }
  const client = await getDatabase().connect();
  try {
    await client.query('BEGIN READ ONLY');
    // Strict identifier validation prevents any SQL identifier injection.
    await client.query('SET LOCAL ROLE "' + role + '"');
    // Refuse misconfigured reader roles that could bypass table RLS.
    // SET ROLE alone is insufficient when the target is a superuser,
    // BYPASSRLS role or the owner of any tenant-protected table.
    const permission = await client.query<{
      actual_role: string; superuser: boolean; bypass_rls: boolean;
      row_security: string; owned_table_count: string;
    }>(`
      SELECT current_user AS actual_role,
        r.rolsuper AS superuser, r.rolbypassrls AS bypass_rls,
        current_setting('row_security') AS row_security,
        (SELECT count(*)::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relname = ANY($1::text[])
           AND c.relowner=current_user::regrole) AS owned_table_count
      FROM pg_roles r WHERE r.rolname=current_user
    `, [['organizations','organization_memberships','organization_contacts',
      'customers','customer_devices','demo_customer_quotes','sandbox_payment_intents',
      'sandbox_payment_events','orders','entitlements','wifi_sessions']]);
    const verified = permission.rows[0];
    if (!verified || verified.actual_role !== role || verified.superuser ||
        verified.bypass_rls || verified.row_security !== 'on' ||
        Number(verified.owned_table_count) > 0) {
      throw new Error('Configured tenant reader is not a restricted RLS-safe database role.');
    }
    // The database binds identity to the opaque session's server-side
    // customer record, rather than trusting an arbitrary customer-id GUC.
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
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
