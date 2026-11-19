-- Preserve synthetic payment audit facts after migration 0016.
-- Test-only tables; no commercial ledger or real provider state is modified.
CREATE TRIGGER sandbox_payment_events_immutable
  BEFORE UPDATE OR DELETE ON sandbox_payment_events
  FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_test_ledger_mutation();

CREATE FUNCTION public.lwc_guard_sandbox_intent()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Synthetic checkout cannot be deleted'
      USING ERRCODE='55000';
  END IF;
  IF (OLD.id,OLD.customer_id,OLD.quote_id,OLD.idempotency_key,
      OLD.request_hash,OLD.amount_pesewas,OLD.currency,OLD.provider,
      OLD.external_payment,OLD.provisioned,OLD.created_at)
    IS DISTINCT FROM
     (NEW.id,NEW.customer_id,NEW.quote_id,NEW.idempotency_key,
      NEW.request_hash,NEW.amount_pesewas,NEW.currency,NEW.provider,
      NEW.external_payment,NEW.provisioned,NEW.created_at)
  THEN
    RAISE EXCEPTION 'Synthetic checkout identity and amount are immutable'
      USING ERRCODE='55000';
  END IF;
  IF OLD.status<>'awaiting_test_confirmation'
     AND (NEW.status,NEW.reference,NEW.updated_at)
         IS DISTINCT FROM (OLD.status,OLD.reference,OLD.updated_at) THEN
    RAISE EXCEPTION 'Final synthetic checkout is immutable'
      USING ERRCODE='55000';
  END IF;
  IF OLD.status='awaiting_test_confirmation'
     AND (NEW.status NOT IN ('test_confirmed','test_rejected')
          OR NEW.reference IS NULL OR NEW.reference=''
          OR NEW.updated_at<OLD.updated_at) THEN
    RAISE EXCEPTION 'Invalid synthetic checkout transition'
      USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER sandbox_payment_intent_guard
  BEFORE UPDATE OR DELETE ON sandbox_payment_intents
  FOR EACH ROW EXECUTE FUNCTION public.lwc_guard_sandbox_intent();
