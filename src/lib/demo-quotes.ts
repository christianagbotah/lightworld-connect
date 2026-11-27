import { createHash } from 'node:crypto';
import { getDatabase, withTransaction } from './database';
import { withTenantReader } from './tenant-reader';
import { getPlan, hotspots, formatPesewas } from './catalog';
import { validateDemoOrder, calculateTotalPesewas } from './policy';
import { InputError } from './auth-policy';

type QuoteRow = {
  id: string;
  plan_id: string;
  plan_label: string;
  channel: 'wifi' | 'esim';
  hotspot_id: string | null;
  quantity: number;
  unit_price_pesewas: string;
  total_pesewas: string;
  request_hash: string;
  created_at: Date;
  expires_at: Date;
};

export type DemoQuote = {
  id: string;
  planId: string;
  planLabel: string;
  channel: 'wifi' | 'esim';
  hotspotId: string | null;
  quantity: number;
  unitPricePesewas: number;
  totalPesewas: number;
  totalFormatted: string;
  createdAt: string;
  expiresAt: string;
  status: 'simulated_only';
  paid: false;
  provisioned: false;
  demo: true;
};

function render(row: QuoteRow): DemoQuote {
  const unit = Number(row.unit_price_pesewas);
  const total = Number(row.total_pesewas);
  if (!Number.isSafeInteger(unit) || !Number.isSafeInteger(total)) throw new Error('Unsafe demonstration quote price');
  return {
    id: row.id, planId: row.plan_id, planLabel: row.plan_label, channel: row.channel,
    hotspotId: row.hotspot_id, quantity: row.quantity, unitPricePesewas: unit,
    totalPesewas: total, totalFormatted: formatPesewas(total),
    createdAt: row.created_at.toISOString(), expiresAt: row.expires_at.toISOString(),
    status: 'simulated_only', paid: false, provisioned: false, demo: true,
  };
}

function validatedInput(payload: Record<string, unknown>): {
  planId: string; quantity: number; hotspotId: string | null; idempotencyKey: string;
} {
  const key = payload.idempotencyKey;
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{16,120}$/.test(key)) {
    throw new InputError('A 16–120 character idempotency key is required.');
  }
  let checked: ReturnType<typeof validateDemoOrder>;
  try { checked = validateDemoOrder(payload); }
  catch (error) { throw new InputError(error instanceof Error ? error.message : 'Invalid demonstration quote.'); }
  if (checked.hotspotId && !hotspots.some((site) => site.id === checked.hotspotId)) {
    throw new InputError('Unknown demonstration hotspot.', 422);
  }
  return { planId: checked.planId, quantity: checked.quantity, hotspotId: checked.hotspotId || null, idempotencyKey: key };
}

export async function createDemoQuote(customerId: string, payload: Record<string, unknown>): Promise<{ quote: DemoQuote; replayed: boolean }> {
  const input = validatedInput(payload);
  const plan = getPlan(input.planId)!;
  const total = calculateTotalPesewas(plan.amountPesewas, input.quantity);
  // The fingerprint is independent of the current price, so a retry retrieves the original snapshot.
  const requestHash = createHash('sha256')
    .update(JSON.stringify([input.planId, input.quantity, input.hotspotId]))
    .digest('hex');
  const select = 'SELECT id,plan_id,plan_label,channel,hotspot_id,quantity,unit_price_pesewas,total_pesewas,request_hash,created_at,expires_at FROM demo_customer_quotes';
  return await withTransaction(async (db) => {
    const inserted = await db.query<QuoteRow>(
      `INSERT INTO demo_customer_quotes
        (customer_id,idempotency_key,request_hash,plan_id,plan_label,channel,hotspot_id,quantity,unit_price_pesewas,total_pesewas)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (customer_id,idempotency_key) DO NOTHING
       RETURNING id,plan_id,plan_label,channel,hotspot_id,quantity,unit_price_pesewas,total_pesewas,request_hash,created_at,expires_at`,
      [customerId,input.idempotencyKey,requestHash,plan.id,plan.name,plan.channel,input.hotspotId,input.quantity,plan.amountPesewas,total],
    );
    const created = inserted.rows[0];
    if (created) {
      // Transactional, per-account quota protects the disposable demo DB from unbounded writes.
      const bucket = createHash('sha256').update('demo-quote-hour:' + customerId).digest('hex');
      const budget = await db.query<{ attempts: number }>(
        "INSERT INTO auth_rate_limits(bucket,attempts) VALUES ($1,1) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN auth_rate_limits.window_started_at < now() - interval '1 hour' THEN 1 ELSE auth_rate_limits.attempts+1 END,window_started_at=CASE WHEN auth_rate_limits.window_started_at < now() - interval '1 hour' THEN now() ELSE auth_rate_limits.window_started_at END,last_attempt_at=now() RETURNING attempts",
        [bucket],
      );
      if (budget.rows[0].attempts > 60) throw new InputError('Demo quote limit reached. Try again later.', 429);
      await db.query(
        "INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES ($1,'customer.demo.quote.create','demo_customer_quote',$2,$3)",
        [customerId,created.id,JSON.stringify({ planId: plan.id, channel: plan.channel, demo: true })],
      );
      return { quote: render(created), replayed: false };
    }
    // No duplicate record and no unintended side effects for an idempotent retry.
    const previous = await db.query<QuoteRow>(
      select + ' WHERE customer_id=$1 AND idempotency_key=$2',
      [customerId,input.idempotencyKey],
    );
    if (!previous.rows[0]) throw new Error('Idempotent quote could not be located.');
    if (previous.rows[0].request_hash !== requestHash) {
      throw new InputError('This idempotency key was already used for a different demonstration selection.', 409);
    }
    return { quote: render(previous.rows[0]), replayed: true };
  });
}

export async function listDemoQuotes(customerId: string, sessionTokenHash: string): Promise<DemoQuote[]> {
  const sql = `SELECT id,plan_id,plan_label,channel,hotspot_id,quantity,unit_price_pesewas,total_pesewas,request_hash,created_at,expires_at
     FROM demo_customer_quotes WHERE customer_id=$1 ORDER BY created_at DESC,id DESC LIMIT 20`;
  const result = process.env.LWC_TENANT_READER_ROLE
    ? await withTenantReader(customerId, sessionTokenHash, (reader) => reader.query<QuoteRow>(sql,[customerId]))
    : await getDatabase().query<QuoteRow>(sql,[customerId]);
  return result.rows.map(render);
}
