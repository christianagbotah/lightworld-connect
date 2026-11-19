import { createHash } from 'node:crypto';
import { getDatabase, withTransaction } from './database';
import { withTenantReader } from './tenant-reader';
import { InputError } from './auth-policy';
import { isUuid } from './console-policy';
import type { VerifiedSandboxEvent } from './sandbox-policy';

type IntentRow = {
  id: string;
  quote_id: string;
  customer_id: string;
  amount_pesewas: string;
  currency: string;
  status: 'awaiting_test_confirmation' | 'test_confirmed' | 'test_rejected';
  reference: string | null;
  created_at: Date;
  updated_at: Date;
  reversed_at?: Date | null;
};

export type SandboxIntent = {
  id: string;
  quoteId: string;
  amountPesewas: number;
  currency: 'GHS';
  status: 'awaiting_test_confirmation' | 'test_confirmed' | 'test_rejected';
  reference: string | null;
  createdAt: string;
  updatedAt: string;
  provider: 'internal_test';
  realPayment: false;
  entitlementIssued: false;
  testReversed: boolean;
  testReversedAt: string | null;
};

const FIELDS = 'id,quote_id,customer_id,amount_pesewas,currency,status,reference,created_at,updated_at';

function render(row: IntentRow): SandboxIntent {
  const amount = Number(row.amount_pesewas);
  if (!Number.isSafeInteger(amount)) throw new Error('Sandbox amount outside safe integer range.');
  if (row.currency !== 'GHS') throw new Error('Unexpected sandbox currency.');
  return {
    id: row.id, quoteId: row.quote_id, amountPesewas: amount, currency: 'GHS',
    status: row.status, reference: row.reference,
    createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
    provider: 'internal_test', realPayment: false, entitlementIssued: false,
    testReversed: Boolean(row.reversed_at),
    testReversedAt: row.reversed_at?.toISOString() ?? null,
  };
}

export async function createSandboxIntent(
  customerId: string, payload: Record<string, unknown>,
): Promise<{ intent: SandboxIntent; replayed: boolean }> {
  if (!isUuid(payload.quoteId)) throw new InputError('Select a valid saved demo quote.');
  const key = payload.idempotencyKey;
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{16,120}$/.test(key)) {
    throw new InputError('A 16–120 character idempotency key is required.');
  }
  const hash = createHash('sha256').update('sandbox-quote:' + payload.quoteId).digest('hex');
  return await withTransaction(async (db) => {
    const quote = await db.query<{ total_pesewas: string; currency: string }>(
      'SELECT total_pesewas,currency FROM demo_customer_quotes WHERE id=$1 AND customer_id=$2 FOR SHARE',
      [payload.quoteId,customerId],
    );
    if (!quote.rows[0]) throw new InputError('Saved quote does not exist for your account.', 404);
    const existing = await db.query<IntentRow & { request_hash: string }>(
      'SELECT ' + FIELDS + ',request_hash FROM sandbox_payment_intents WHERE customer_id=$1 AND idempotency_key=$2',
      [customerId,key],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].request_hash !== hash) {
        throw new InputError('Idempotency key already belongs to another saved quote.', 409);
      }
      return { intent: render(existing.rows[0]), replayed: true };
    }
    const byQuote = await db.query<IntentRow>(
      'SELECT ' + FIELDS + ' FROM sandbox_payment_intents WHERE quote_id=$1',
      [payload.quoteId],
    );
    if (byQuote.rows[0]) return { intent: render(byQuote.rows[0]), replayed: true };

    const budgetKey = createHash('sha256').update('sandbox-intent-hour:' + customerId).digest('hex');
    const budget = await db.query<{ attempts: number }>(
      "INSERT INTO auth_rate_limits(bucket,attempts) VALUES ($1,1) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN auth_rate_limits.window_started_at < now()-interval '1 hour' THEN 1 ELSE auth_rate_limits.attempts+1 END,window_started_at=CASE WHEN auth_rate_limits.window_started_at < now()-interval '1 hour' THEN now() ELSE auth_rate_limits.window_started_at END,last_attempt_at=now() RETURNING attempts",
      [budgetKey],
    );
    if (budget.rows[0].attempts > 20) throw new InputError('Sandbox checkout creation limit reached.', 429);
    const inserted = await db.query<IntentRow>(
      `INSERT INTO sandbox_payment_intents(customer_id,quote_id,idempotency_key,request_hash,amount_pesewas,currency)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING ${FIELDS}`,
      [customerId,payload.quoteId,key,hash,quote.rows[0].total_pesewas,quote.rows[0].currency],
    );
    if (!inserted.rows[0]) {
      const conflict = await db.query<IntentRow & { request_hash: string }>(
        'SELECT ' + FIELDS + ',request_hash FROM sandbox_payment_intents WHERE customer_id=$1 AND (idempotency_key=$2 OR quote_id=$3)',
        [customerId,key,payload.quoteId],
      );
      if (!conflict.rows[0] || conflict.rows[0].quote_id !== payload.quoteId) {
        throw new InputError('Conflicting sandbox checkout identifier.', 409);
      }
      return { intent: render(conflict.rows[0]), replayed: true };
    }
    await db.query(
      "INSERT INTO audit_events(actor_id,action,entity_type,entity_id) VALUES ($1,'sandbox.intent.create','sandbox_payment_intent',$2)",
      [customerId,inserted.rows[0].id],
    );
    return { intent: render(inserted.rows[0]), replayed: false };
  });
}

export async function listSandboxIntents(customerId: string, sessionTokenHash: string): Promise<SandboxIntent[]> {
  // The restricted reader cannot read internal journals or reversals.
  // A narrow SECURITY DEFINER routine returns one timestamp only after
  // resolving the active opaque session to the owner of the checkout.
  const reversalTime = process.env.LWC_TENANT_READER_ROLE
    ? 'public.lwc_authenticated_test_reversal_time(id)'
    : '(SELECT r.created_at FROM sandbox_test_ledger_journals j JOIN sandbox_test_reversals r ON r.original_journal_id=j.id WHERE j.intent_id=sandbox_payment_intents.id)';
  const sql = 'SELECT ' + FIELDS + ',' + reversalTime + ' AS reversed_at FROM sandbox_payment_intents WHERE customer_id=$1 ORDER BY created_at DESC,id DESC LIMIT 30';
  const result = process.env.LWC_TENANT_READER_ROLE
    ? await withTenantReader(customerId, sessionTokenHash, (reader) => reader.query<IntentRow>(sql,[customerId]))
    : await getDatabase().query<IntentRow>(sql,[customerId]);
  return result.rows.map(render);
}

export async function receiveSandboxEvent(
  event: VerifiedSandboxEvent, payloadHash: string,
): Promise<{ decision: 'applied' | 'ignored_final' | 'rejected_mismatch'; replayed: boolean; status: SandboxIntent['status'] }> {
  return await withTransaction(async (db) => {
    // An event UUID is globally unique across intents. Two callbacks can
    // arrive for different intents simultaneously, so per-intent locks
    // alone cannot prevent conflicting use of the same global event ID.
    await db.query('SELECT pg_advisory_xact_lock(77120616, hashtext($1::text))',[event.eventId]);
    const duplicate = await db.query<{ payload_hash: string; decision: 'applied' | 'ignored_final' | 'rejected_mismatch'; status: SandboxIntent['status'] }>(
      `SELECT e.payload_hash,e.decision,i.status FROM sandbox_payment_events e
       JOIN sandbox_payment_intents i ON i.id=e.intent_id WHERE e.event_id=$1`,
      [event.eventId],
    );
    if (duplicate.rows[0]) {
      if (duplicate.rows[0].payload_hash !== payloadHash) {
        throw new InputError('Sandbox event ID reused with a different payload.', 409);
      }
      return { decision: duplicate.rows[0].decision, replayed: true, status: duplicate.rows[0].status };
    }
    const selected = await db.query<IntentRow>(
      'SELECT ' + FIELDS + ' FROM sandbox_payment_intents WHERE id=$1 FOR UPDATE',
      [event.intentId],
    );
    if (!selected.rows[0]) throw new InputError('Unknown sandbox checkout.', 404);
    const intent = selected.rows[0];
    let decision: 'applied' | 'ignored_final' | 'rejected_mismatch';
    const matchingAmount = Number(intent.amount_pesewas) === event.amountPesewas && intent.currency === event.currency;
    const final = intent.status !== 'awaiting_test_confirmation';
    if (!matchingAmount) decision = 'rejected_mismatch';
    else if (final) decision = 'ignored_final';
    else decision = 'applied';

    const recorded = await db.query<{ id: string }>(
      `INSERT INTO sandbox_payment_events(event_id,intent_id,payload_hash,result,claimed_amount_pesewas,
       claimed_currency,provider_reference,decision) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [event.eventId,event.intentId,payloadHash,event.result,event.amountPesewas,event.currency,event.providerReference,decision],
    );
    let status = intent.status;
    if (decision === 'applied') {
      status = event.result === 'confirmed' ? 'test_confirmed' : 'test_rejected';
      await db.query(
        'UPDATE sandbox_payment_intents SET status=$1,reference=$2,updated_at=now() WHERE id=$3',
        [status,event.providerReference,intent.id],
      );
      if (event.result === 'confirmed') {
        // Accounting entries and the simulated confirmation commit atomically.
        // No real merchant cash, order or entitlement can be touched here.
        const journal = await db.query<{id:string}>(
          `INSERT INTO sandbox_test_ledger_journals
           (intent_id,sandbox_event_id,amount_pesewas,currency)
           VALUES ($1,$2,$3,$4) RETURNING id`,
          [intent.id,recorded.rows[0].id,intent.amount_pesewas,intent.currency],
        );
        await db.query(
          `INSERT INTO sandbox_test_ledger_entries(journal_id,account_code,side,amount_pesewas)
           VALUES ($1,'test_clearing','debit',$2),
                  ($1,'test_customer_credit','credit',$2)`,
          [journal.rows[0].id,intent.amount_pesewas],
        );
      }
    }
    await db.query(
      "INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES ($1,'sandbox.webhook.receive','sandbox_payment_intent',$2,$3::jsonb)",
      [intent.customer_id,intent.id,JSON.stringify({ eventId: event.eventId, decision, result: event.result })],
    );
    return { decision, replayed: false, status };
  });
}
