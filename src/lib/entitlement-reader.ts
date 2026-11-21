import { withTenantReader } from './tenant-reader';

/**
 * Customer-visible, read-only projection of a real entitlement record.
 * Never add supplier_reference, encrypted_activation_data or SELECT * here.
 *
 * This path REQUIRES a distinct, RLS-restricted database login even in
 * development. A table-owner fallback would defeat secret column isolation.
 */
export type CustomerEntitlement = {
  id: string;
  orderId: string;
  channel: 'wifi' | 'esim';
  status: 'pending' | 'active' | 'exhausted' | 'expired' | 'revoked' | 'failed';
  allocatedBytes: string | null;
  usedBytes: string;
  startsAt: string | null;
  expiresAt: string | null;
  createdAt: string;
};

type EntitlementRow = {
  id: string;
  order_id: string;
  channel: CustomerEntitlement['channel'];
  status: CustomerEntitlement['status'];
  allocated_bytes: string | null;
  used_bytes: string;
  starts_at: Date | null;
  expires_at: Date | null;
  created_at: Date;
};

export async function listCustomerEntitlements(
  customerId: string,
  sessionTokenHash: string,
): Promise<CustomerEntitlement[]> {
  // Never run this query as the schema owner or permit SQL to return
  // sensitive supplier references, even if the client ignores them.
  const result = await withTenantReader(customerId, sessionTokenHash, (reader) =>
    reader.query<EntitlementRow>(
      `SELECT id,order_id,channel,status,
        allocated_bytes::text AS allocated_bytes,
        used_bytes::text AS used_bytes,
        starts_at,expires_at,created_at
      FROM public.entitlements
      WHERE customer_id=$1
      ORDER BY created_at DESC,id DESC
      LIMIT 50`,
      [customerId],
    ),
  );
  return result.rows.map((row) => ({
    id: row.id,
    orderId: row.order_id,
    channel: row.channel,
    status: row.status,
    allocatedBytes: row.allocated_bytes,
    usedBytes: row.used_bytes,
    startsAt: row.starts_at?.toISOString() ?? null,
    expiresAt: row.expires_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  }));
}
