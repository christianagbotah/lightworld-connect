import type { PoolClient } from 'pg';
import { getDatabase } from './database';
import { isUuid } from './console-policy';

// Defense in depth for partner organization reads. The deployment operator
// must separately create and GRANT a non-owner/non-BYPASSRLS reader role.
// No customer-controlled name or value enters the SQL role identifier.
export async function withTenantReader<T>(
  authenticatedCustomerId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (!isUuid(authenticatedCustomerId)) throw new Error('Invalid authenticated tenant principal.');
  const role = process.env.LWC_TENANT_READER_ROLE;
  if (!role || !/^[a-z_][a-z0-9_]{0,62}$/.test(role)) {
    throw new Error('A dedicated tenant reader role has not been safely configured.');
  }
  const client = await getDatabase().connect();
  try {
    await client.query('BEGIN READ ONLY');
    // Strict identifier validation prevents any SQL identifier injection.
    await client.query('SET LOCAL ROLE "' + role + '"');
    await client.query("SELECT set_config('lwc.customer_id',$1,true)",[authenticatedCustomerId]);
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
