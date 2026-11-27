import { withTenantReader } from './tenant-reader';
import { isUuid } from './console-policy';
import { summarizeOrderProgress, type EntitlementStatus, type OrderProgressStep } from './order-status-policy';
import {
  CUSTOMER_ORDER_PAGE_SIZE,issueCustomerOrderCursor,readCustomerOrderCursor,
} from './customer-order-pagination';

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

export type CustomerOrderDetails = {
  order:CustomerOrderRecord;
  entitlement:{
    id:string;
    recordedStatus:EntitlementStatus;
    createdAt:string;
  } | null;
  progress:OrderProgressStep[];
  nextAction:string;
  externalPaymentVerified:false;
  providerActivationVerified:false;
  readOnly:true;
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

function renderOrder(row:OrderRow):CustomerOrderRecord {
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
}

const ORDER_COLUMNS=`o.id,p.name AS plan_name,p.channel,
  o.status,o.quantity,
  o.total_pesewas::text AS total_pesewas,o.currency,
  o.created_at,o.paid_at,o.fulfilled_at`;

export type CustomerOrderPage = {
  orders:CustomerOrderRecord[];
  nextCursor:string|null;
};

/**
 * Keyset pagination uses the exact PostgreSQL microsecond timestamp.
 * JavaScript Date loses the final three fractional digits, so using the
 * display Date for a cursor could skip/duplicate orders created together.
 */
export async function listCustomerOrders(
  customerId:string,sessionTokenHash:string,cursor:string|null=null,
):Promise<CustomerOrderPage> {
  const position=cursor===null
    ? null : readCustomerOrderCursor(cursor,customerId,sessionTokenHash);
  const result=await withTenantReader(customerId,sessionTokenHash,(reader)=>
    reader.query<OrderRow & {cursor_timestamp:string}>(
      `SELECT ${ORDER_COLUMNS},
        to_char(o.created_at AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_timestamp
       FROM public.orders o
       JOIN public.plans p ON p.id=o.plan_id
       WHERE o.customer_id=$1
         AND ($2::timestamptz IS NULL OR
           (o.created_at,o.id) < ($2::timestamptz,$3::uuid))
       ORDER BY o.created_at DESC,o.id DESC
       LIMIT $4`,
      [customerId,position?.at??null,position?.id??null,CUSTOMER_ORDER_PAGE_SIZE+1],
    ),
  );
  const visible=result.rows.slice(0,CUSTOMER_ORDER_PAGE_SIZE);
  const last=visible.at(-1);
  return {
    orders:visible.map(renderOrder),
    nextCursor:result.rows.length>CUSTOMER_ORDER_PAGE_SIZE&&last
      ? issueCustomerOrderCursor({
          at:last.cursor_timestamp,id:last.id,
        },customerId,sessionTokenHash)
      : null,
  };
}

/**
 * Single-order view, intentionally two narrow reads in ONE authenticated,
 * read-only and session-bound tenant transaction. Unknown and other-owner IDs
 * return the same null; never reveal whether an order exists elsewhere.
 */
export async function getCustomerOrderDetails(
  customerId:string,sessionTokenHash:string,orderId:string,
):Promise<CustomerOrderDetails|null> {
  if(!isUuid(orderId)) return null;
  return withTenantReader(customerId,sessionTokenHash,async(reader)=>{
    const selected=await reader.query<OrderRow>(
      `SELECT ${ORDER_COLUMNS}
       FROM public.orders o
       JOIN public.plans p ON p.id=o.plan_id
       WHERE o.id=$1 AND o.customer_id=$2
       LIMIT 1`,
      [orderId,customerId],
    );
    if(!selected.rows[0])return null;
    const order=renderOrder(selected.rows[0]);
    const entitlements=await reader.query<{
      id:string;status:EntitlementStatus;created_at:Date;
    }>(
      `SELECT id,status,created_at
       FROM public.entitlements
       WHERE order_id=$1 AND customer_id=$2 AND channel=$3
       ORDER BY created_at DESC,id DESC LIMIT 1`,
      [orderId,customerId,order.channel],
    );
    const linked=entitlements.rows[0];
    const entitlement=linked
      ? {id:linked.id,recordedStatus:linked.status,
         createdAt:linked.created_at.toISOString()} : null;
    const progress=summarizeOrderProgress(order.status,
      entitlement?.recordedStatus??null);
    return {
      order,entitlement,progress:progress.steps,
      nextAction:progress.nextAction,
      externalPaymentVerified:false,
      providerActivationVerified:false,
      readOnly:true,
    };
  });
}
