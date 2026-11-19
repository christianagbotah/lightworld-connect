-- Customer-visible status for internal TEST reversals only. The restricted
-- reader has NO direct SELECT grant to internal test journal/reversal tables.
-- This narrow SECURITY DEFINER function returns only a timestamp for the
-- currently authenticated customer, resolving identity from a live session.
CREATE FUNCTION public.lwc_authenticated_test_reversal_time(requested_intent uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $body$
  SELECT r.created_at
  FROM public.sandbox_test_reversals AS r
  JOIN public.sandbox_test_ledger_journals AS j
    ON j.id=r.original_journal_id
  JOIN public.sandbox_payment_intents AS i ON i.id=j.intent_id
  WHERE i.id=requested_intent
    AND i.customer_id=public.lwc_authenticated_customer()
  LIMIT 1;
$body$;
REVOKE ALL ON FUNCTION public.lwc_authenticated_test_reversal_time(uuid) FROM PUBLIC;

-- Migration owner can access the function. Dedicated tenant reader accounts
-- must be granted EXECUTE narrowly in their provisioning runbook; CI does so
-- only on its disposable database, never on a shared VPS instance.
