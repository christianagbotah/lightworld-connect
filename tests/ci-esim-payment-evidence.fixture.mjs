import { randomUUID } from 'node:crypto';

// Test-only helper: deliberately works only with the disposable CI database.
// All three records represent MADE-UP checks. They are not real signatures,
// merchant lookup results, or bank statement settlements.
const stageSet = new Set(['ci_callback','ci_provider_lookup','ci_statement_match']);

function requireCiPaymentFixture() {
  let url;
  try { url = new URL(process.env.TEST_DATABASE_URL || ''); }
  catch { throw new Error('Disposable CI database is required.'); }
  if (process.env.CI !== 'true' ||
      !['localhost','127.0.0.1'].includes(url.hostname) ||
      url.pathname !== '/lightworld_connect_ci') {
    throw new Error('CI payment stages cannot be created outside isolated CI.');
  }
}

export async function addCiPaymentStage(db, orderId, stage) {
  requireCiPaymentFixture();
  if (!stageSet.has(stage) ||
      !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(orderId)) {
    throw new Error('Invalid disposable CI payment evidence stage.');
  }
  const context = await db.query(
    "SELECT current_database() AS db,session_user AS login",
  );
  if (context.rows[0]?.db !== 'lightworld_connect_ci' ||
      context.rows[0]?.login !== 'lwc_ci') {
    throw new Error('CI payment stage requires the disposable database owner.');
  }
  const proofId = randomUUID();
  const added = await db.query(
    `INSERT INTO public.ci_esim_payment_evidence
      (order_id,evidence_kind,event_id,amount_pesewas,currency)
     SELECT o.id,$2,$3,o.total_pesewas,o.currency
     FROM public.orders o WHERE o.id=$1 RETURNING event_id`,
    [orderId,stage,proofId],
  );
  if (added.rowCount !== 1) throw new Error('Missing disposable CI order.');
  return proofId;
}

export async function addAllCiPaymentStages(db,orderId) {
  for (const stage of stageSet) await addCiPaymentStage(db,orderId,stage);
}
