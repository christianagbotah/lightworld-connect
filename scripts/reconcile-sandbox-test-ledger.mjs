#!/usr/bin/env node
// This is an isolated INTERNAL TEST reconciliation, not real financial records.
import pg from 'pg';

let target;
try { target = new URL(process.env.TEST_DATABASE_URL || ''); } catch { /* fail closed */ }
if (!target || !['127.0.0.1','localhost'].includes(target.hostname)
  || target.pathname !== '/lightworld_connect_ci') {
  console.error('Refusing sandbox test ledger reconciliation outside disposable loopback CI.');
  process.exitCode=2;
} else {
  const pool = new pg.Pool({
    connectionString:process.env.TEST_DATABASE_URL,max:1,connectionTimeoutMillis:5000,
  });
  try {
    const result=await pool.query(`
      WITH journal_line_status AS (
        SELECT j.id,
          count(e.id)::int AS entry_count,
          coalesce(sum(e.amount_pesewas) FILTER(WHERE e.side='debit'),0) AS debits,
          coalesce(sum(e.amount_pesewas) FILTER(WHERE e.side='credit'),0) AS credits,
          j.amount_pesewas,
          i.status AS intent_status, i.amount_pesewas AS intent_amount,
          ev.decision,ev.result,ev.intent_id AS event_intent_id,
          ev.claimed_amount_pesewas,ev.claimed_currency,j.currency,j.intent_id
        FROM sandbox_test_ledger_journals j
        LEFT JOIN sandbox_test_ledger_entries e ON e.journal_id=j.id
        LEFT JOIN sandbox_payment_intents i ON i.id=j.intent_id
        LEFT JOIN sandbox_payment_events ev ON ev.id=j.sandbox_event_id
        GROUP BY j.id,i.id,ev.id
      )
      SELECT
        (SELECT count(*) FROM sandbox_payment_intents WHERE status='test_confirmed')::int AS test_confirmed,
        (SELECT count(*) FROM sandbox_test_ledger_journals)::int AS journals,
        (SELECT count(*) FROM sandbox_payment_intents i
          WHERE i.status='test_confirmed' AND NOT EXISTS (
            SELECT 1 FROM sandbox_test_ledger_journals j WHERE j.intent_id=i.id
          ))::int AS missing_confirmed_journals,
        (SELECT count(*) FROM journal_line_status
          WHERE entry_count<>2 OR debits<>credits OR debits<>amount_pesewas)::int AS unbalanced_journals,
        (SELECT count(*) FROM journal_line_status WHERE
          intent_status IS DISTINCT FROM 'test_confirmed' OR
          decision IS DISTINCT FROM 'applied' OR result IS DISTINCT FROM 'confirmed' OR
          intent_amount IS DISTINCT FROM amount_pesewas OR
          claimed_amount_pesewas IS DISTINCT FROM amount_pesewas OR
          claimed_currency IS DISTINCT FROM currency OR
          event_intent_id IS DISTINCT FROM intent_id)::int AS invalid_source_journals,
        (SELECT coalesce(sum(amount_pesewas),0)::text
          FROM sandbox_test_ledger_entries WHERE side='debit') AS debit_pesewas,
        (SELECT coalesce(sum(amount_pesewas),0)::text
          FROM sandbox_test_ledger_entries WHERE side='credit') AS credit_pesewas
    `);
    const report=result.rows[0];
    // Never expose per-customer, provider-reference or credential data.
    console.log(JSON.stringify({testOnly:true,liveMoney:false,...report}));
    if(report.missing_confirmed_journals!==0
      || report.unbalanced_journals!==0 || report.invalid_source_journals!==0
      || report.journals!==report.test_confirmed
      || report.debit_pesewas!==report.credit_pesewas) {
      console.error('Internal test ledger reconciliation FAILED.');
      process.exitCode=1;
    } else {
      console.log('Internal test ledger reconciliation PASSED.');
    }
  } catch(error) {
    console.error('Internal test reconciliation failed:',error instanceof Error ? error.message : 'Unknown failure');
    process.exitCode=1;
  } finally {
    await pool.end();
  }
}
