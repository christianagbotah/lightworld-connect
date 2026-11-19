-- INTERNAL TEST-ONLY compensating entry. No real refunds, settlements,
-- merchant balances, orders or customer entitlements may be affected.
-- The original confirmed intent and its journal remain immutable.
CREATE TABLE sandbox_test_reversals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  original_journal_id UUID NOT NULL UNIQUE REFERENCES sandbox_test_ledger_journals(id),
  event_id UUID NOT NULL UNIQUE,
  payload_hash CHAR(64) NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
  amount_pesewas BIGINT NOT NULL CHECK (amount_pesewas >= 0),
  currency CHAR(3) NOT NULL CHECK (currency='GHS'),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 12 AND 240),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE sandbox_test_reversal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reversal_id UUID NOT NULL REFERENCES sandbox_test_reversals(id),
  account_code TEXT NOT NULL CHECK (account_code IN ('test_clearing','test_customer_credit')),
  side TEXT NOT NULL CHECK (side IN ('debit','credit')),
  amount_pesewas BIGINT NOT NULL CHECK (amount_pesewas >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(reversal_id,account_code),
  CHECK ((account_code='test_customer_credit' AND side='debit')
    OR (account_code='test_clearing' AND side='credit'))
);
CREATE INDEX sandbox_test_reversal_entries_idx ON sandbox_test_reversal_entries(reversal_id);
CREATE TRIGGER sandbox_test_reversal_immutable
  BEFORE UPDATE OR DELETE ON sandbox_test_reversals
  FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_test_ledger_mutation();
CREATE TRIGGER sandbox_test_reversal_entry_immutable
  BEFORE UPDATE OR DELETE ON sandbox_test_reversal_entries
  FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_test_ledger_mutation();

CREATE FUNCTION public.lwc_verify_test_reversal_journal()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path=pg_catalog AS $$
DECLARE
  entry_count INTEGER; debits BIGINT; credits BIGINT;
  debit_count INTEGER; credit_count INTEGER; valid_source INTEGER;
BEGIN
  SELECT count(*)::int,
    coalesce(sum(e.amount_pesewas) FILTER (WHERE e.side='debit'),0)::bigint,
    coalesce(sum(e.amount_pesewas) FILTER (WHERE e.side='credit'),0)::bigint,
    count(*) FILTER (WHERE e.side='debit')::int,
    count(*) FILTER (WHERE e.side='credit')::int
  INTO entry_count,debits,credits,debit_count,credit_count
  FROM public.sandbox_test_reversal_entries e WHERE e.reversal_id=NEW.id;

  SELECT count(*)::int INTO valid_source
  FROM public.sandbox_test_ledger_journals j
  JOIN public.sandbox_payment_intents i ON i.id=j.intent_id
  WHERE j.id=NEW.original_journal_id AND j.amount_pesewas=NEW.amount_pesewas
    AND j.currency=NEW.currency AND i.status='test_confirmed';
  IF entry_count<>2 OR debit_count<>1 OR credit_count<>1
    OR debits<>NEW.amount_pesewas OR credits<>NEW.amount_pesewas
    OR valid_source<>1 THEN
    RAISE EXCEPTION 'Unbalanced or invalid synthetic reversal'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE CONSTRAINT TRIGGER sandbox_test_reversal_balanced
  AFTER INSERT ON sandbox_test_reversals
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.lwc_verify_test_reversal_journal();

ALTER TABLE sandbox_test_reversals ENABLE ROW LEVEL SECURITY;
ALTER TABLE sandbox_test_reversal_entries ENABLE ROW LEVEL SECURITY;
-- No customer or partner role receives either read or write grants.
