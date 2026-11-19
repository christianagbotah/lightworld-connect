import { createHash } from 'node:crypto';
import { withTransaction } from './database';
import { InputError } from './auth-policy';
import type { SignedSandboxReversal } from './sandbox-reversal-policy';

type ReversalRow = {
  id: string; original_journal_id: string; event_id: string; payload_hash: string;
};
type OriginalRow = { id:string; customer_id:string; amount_pesewas:string; currency:string };
export async function receiveSandboxTestReversal(event:SignedSandboxReversal, raw:Buffer):
Promise<{testOnly:true;realRefund:false;commercialPaymentAffected:false;
  originalPaymentUnchanged:true;replayed:boolean;reversalId:string}> {
  const payloadHash=createHash('sha256').update(raw).digest('hex');
  return withTransaction(async db=>{
    // Global event UUID lock before original-journal lock. Different signed
    // event IDs on the same source journal serialize on its own advisory lock.
    await db.query('SELECT pg_advisory_xact_lock(77120618,hashtext($1::text))',[event.eventId]);
    const duplicate=await db.query<ReversalRow>(
      'SELECT id,original_journal_id,event_id,payload_hash FROM sandbox_test_reversals WHERE event_id=$1',
      [event.eventId],
    );
    if(duplicate.rows[0]){
      if(duplicate.rows[0].payload_hash!==payloadHash) {
        throw new InputError('Reversal event ID reused with conflicting payload.',409);
      }
      return {testOnly:true,realRefund:false,commercialPaymentAffected:false,
        originalPaymentUnchanged:true,replayed:true,reversalId:duplicate.rows[0].id};
    }
    await db.query('SELECT pg_advisory_xact_lock(77120619,hashtext($1::text))',[event.originalJournalId]);
    const existing=await db.query<ReversalRow>(
      'SELECT id,original_journal_id,event_id,payload_hash FROM sandbox_test_reversals WHERE original_journal_id=$1',
      [event.originalJournalId],
    );
    if(existing.rows[0]) throw new InputError('This synthetic confirmation was already reversed.',409);

    const original=await db.query<OriginalRow>(
      `SELECT j.id,i.customer_id,j.amount_pesewas,j.currency
       FROM sandbox_test_ledger_journals j
       JOIN sandbox_payment_intents i ON i.id=j.intent_id
       WHERE j.id=$1 AND i.status='test_confirmed' FOR SHARE OF j`,
      [event.originalJournalId],
    );
    const source=original.rows[0];
    if(!source) throw new InputError('No confirmed synthetic journal exists for reversal.',404);
    if(source.amount_pesewas!==String(event.amountPesewas)||source.currency!==event.currency) {
      throw new InputError('Reversal must match the exact original synthetic amount and currency.',409);
    }
    const inserted=await db.query<{id:string}>(
      `INSERT INTO sandbox_test_reversals(original_journal_id,event_id,payload_hash,amount_pesewas,currency,reason)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [event.originalJournalId,event.eventId,payloadHash,source.amount_pesewas,source.currency,event.reason],
    );
    await db.query(
      `INSERT INTO sandbox_test_reversal_entries(reversal_id,account_code,side,amount_pesewas)
       VALUES ($1,'test_customer_credit','debit',$2),($1,'test_clearing','credit',$2)`,
      [inserted.rows[0].id,source.amount_pesewas],
    );
    await db.query(
      `INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata)
       VALUES ($1,'sandbox.test_reversal.record','sandbox_test_reversal',$2,$3::jsonb)`,
      [source.customer_id,inserted.rows[0].id,JSON.stringify({
        originalJournalId:event.originalJournalId,eventId:event.eventId,testOnly:true,
      })],
    );
    // The original test confirmation and journal are immutable; this is
    // a compensating entry, not a real merchant payout or actual refund.
    return {testOnly:true,realRefund:false,commercialPaymentAffected:false,
      originalPaymentUnchanged:true,replayed:false,reversalId:inserted.rows[0].id};
  });
}
