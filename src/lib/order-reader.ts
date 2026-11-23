import { withTenantReader } from './tenant-reader';

/**
 * Customer-visible order history: a narrow, session-bound projection.
 * No full-row SELECT, payment reference, supplier reference, provider event,
 * idempotency key, activation code or internal payment evidence is exposed.
 * This is a database status display, NOT proof of merchant settlement.
 */
export type CustomerOrderRecord = {
  id: string;
  planName: string;
  channel: 'esim' | 'wifi';
  status: 'awaiting_payment' | 'paid' | 'provisioning' | 'fulfilled'
    | 'cancelled' | 'failed' | 'refunded';
  quantity: number;
  totalPesewas: string;
  currency: 'GHS';
  createdAt: string;
  markedPaidAt: string | null;
  recordedFulfilledAt: string | null;
  paymentIndependentlyVerified: false;
  liveActivationConfirmed: false;
};

type OrderRow = {
  id: string;
  plan_name: string;
  channel: CustomerOrderRecord['channel'];
  status: CustomerOrderRecord['status'];
  quantity: number;
  total_pesewas: string;
  currency: string;
  created_at: Date;
  paid_at: Date | null;
  fulfilled_at: Date | null;
};

export async function listCustomerOrders(
  customerId: string, sessionTokenHash: string,
): Promise<CustomerOrderRecord[]> {
  const result = await withTenantReader(customerId, sessionTokenHash, (reader) =>
    reader.query<OrderRow>(
      `SELECT o.id,p.name AS plan_name,p.channel,
         o.status,o.quantity,
         o.total_pesewas::text AS total_pesewas,o.currency,
         o.created_at,o.paid_at,o.fulfilled_at
       FROM public.orders o
       JOIN public.plans p ON p.id=o.plan_id
       WHERE o.customer_id=$1
       ORDER BY o.created_at DESC,o.id DESC
       LIMIT 50`,
      [customerId],
    ),
  );
  return result.rows.map((row) => {
    if(row.currency!=='GHS' || !/^(0|[1-9][0-9]*)$/.test(row.total_pesewas)
      || row.channel!=='esim' && row.channel!=='wifi') {
      throw new Error('Unexpected order record in restricted projection.');
    }
    return {
      id: row.id,
      planName: row.plan_name,
      channel: row.channel,
      status: row.status,
      quantity: row.quantity,
      totalPesewas: row.total_pesewas,
      currency: 'GHS',
      createdAt: row.created_at.toISOString(),
      markedPaidAt: row.paid_at?.toISOString() ?? null,
      recordedFulfilledAt: row.fulfilled_at?.toISOString() ?? null,
      paymentIndependentlyVerified: false,
      liveActivationConfirmed: false,
    };
  });
}
