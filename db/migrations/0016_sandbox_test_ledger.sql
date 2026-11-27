-- INTERNAL TEST MONEY ONLY. This migration does not represent real receipts,
-- merchant settlement, customer balances, taxes or a production accounting ledger.
-- No commercial orders or entitlements are linked to these journals.
CREATE TABLE sandbox_test_ledger_journals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  intent_id UUID NOT NULL UNIQUE REFERENCES sandbox_payment_intents(id),
  sandbox_event_id UUID NOT NULL UNIQUE REFERENCES sandbox_payment_events(id),
  amount_pesewas BIGINT NOT NULL CHECK (amount_pesewas >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'GHS' CHECK (currency='GHS'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE sandbox_test_ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_id UUID NOT NULL REFERENCES sandbox_test_ledger_journals(id),
  account_code TEXT NOT NULL CHECK (account_code IN ('test_clearing','test_customer_credit')),
  side TEXT NOT NULL CHECK (side IN ('debit','credit')),
  amount_pesewas BIGINT NOT NULL CHECK (amount_pesewas >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(journal_id,account_code),
  CHECK ((account_code='test_clearing' AND side='debit')
    OR (account_code='test_customer_credit' AND side='credit'))
);
CREATE INDEX sandbox_test_ledger_entries_journal_idx
  ON sandbox_test_ledger_entries(journal_id);

CREATE FUNCTION public.lwc_refuse_test_ledger_mutation()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Internal test ledger is append-only'
    USING ERRCODE='55000';
END
$$;

CREATE TRIGGER sandbox_test_journal_immutable
  BEFORE UPDATE OR DELETE ON sandbox_test_ledger_journals
  FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_test_ledger_mutation();
CREATE TRIGGER sandbox_test_entry_immutable
  BEFORE UPDATE OR DELETE ON sandbox_test_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_test_ledger_mutation();

-- Postgres enforces journal balance at COMMIT, allowing insertion of both
-- accounting lines inside one transaction. An orphan journal cannot commit.
CREATE FUNCTION public.lwc_verify_test_ledger_journal()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path=pg_catalog AS $$
DECLARE
  line_count INTEGER;
  debit_count INTEGER;
  credit_count INTEGER;
  debit_amount BIGINT;
  credit_amount BIGINT;
  source_count INTEGER;
BEGIN
  SELECT count(*)::int,
    count(*) FILTER (WHERE side='debit')::int,
    count(*) FILTER (WHERE side='credit')::int,
    coalesce(sum(amount_pesewas) FILTER (WHERE side='debit'),0)::bigint,
    coalesce(sum(amount_pesewas) FILTER (WHERE side='credit'),0)::bigint
  INTO line_count,debit_count,credit_count,debit_amount,credit_amount
  FROM public.sandbox_test_ledger_entries WHERE journal_id=NEW.id;

  SELECT count(*)::int INTO source_count
  FROM public.sandbox_payment_events e
  JOIN public.sandbox_payment_intents i ON i.id=e.intent_id
  WHERE e.id=NEW.sandbox_event_id
    AND e.intent_id=NEW.intent_id
    AND e.decision='applied' AND e.result='confirmed'
    AND e.claimed_amount_pesewas=NEW.amount_pesewas
    AND e.claimed_currency=NEW.currency
    AND i.status='test_confirmed'
    AND i.amount_pesewas=NEW.amount_pesewas
    AND i.currency=NEW.currency;

  IF line_count<>2 OR debit_count<>1 OR credit_count<>1
    OR debit_amount<>NEW.amount_pesewas OR credit_amount<>NEW.amount_pesewas
    OR source_count<>1 THEN
    RAISE EXCEPTION 'Unbalanced or invalid internal test ledger journal'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$$;

CREATE CONSTRAINT TRIGGER sandbox_test_journal_balanced
  AFTER INSERT ON sandbox_test_ledger_journals
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.lwc_verify_test_ledger_journal();

-- Explicitly opt out of customer/partner runtime reads. These records are
-- accessible only to the test accounting service and privileged CI verifier.
ALTER TABLE sandbox_test_ledger_journals ENABLE ROW LEVEL SECURITY;
ALTER TABLE sandbox_test_ledger_entries ENABLE ROW LEVEL SECURITY;
