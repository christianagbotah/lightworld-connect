-- Internal CI-only three-stage PAYMENT EVIDENCE SIMULATOR.
-- No signature, merchant lookup, settlement or real monetary funds are
-- verified here. This NEVER authorizes commercial provisioning.
-- Its purpose is to prevent "orders.status = paid" alone from enabling
-- even the isolated eSIM outbox rehearsal, and exercise future fail-closed
-- provider confirmation / independent lookup / statement matching flows.
CREATE TABLE public.ci_esim_payment_evidence (
  order_id UUID NOT NULL REFERENCES public.orders(id),
  evidence_kind TEXT NOT NULL CHECK (
    evidence_kind IN ('ci_callback','ci_provider_lookup','ci_statement_match')
  ),
  event_id UUID NOT NULL UNIQUE,
  amount_pesewas BIGINT NOT NULL CHECK (amount_pesewas > 0),
  currency CHAR(3) NOT NULL CHECK (currency='GHS'),
  simulation_only BOOLEAN NOT NULL DEFAULT true CHECK (simulation_only=true),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(order_id,evidence_kind)
);

-- Do not accept evidence for a different order amount/currency, or an
-- order that has not been explicitly advanced in the disposable CI fixture.
CREATE FUNCTION public.lwc_guard_ci_esim_payment_evidence()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog AS $body$
DECLARE permitted BOOLEAN;
BEGIN
  SELECT true INTO permitted FROM public.orders o
    JOIN public.plans p ON p.id=o.plan_id
    JOIN public.suppliers s ON s.id=p.supplier_id
    WHERE o.id=NEW.order_id
      AND o.status='paid'
      AND o.quantity=1
      AND o.currency=NEW.currency
      AND o.total_pesewas=NEW.amount_pesewas
      AND o.total_pesewas=o.price_snapshot_pesewas
      AND p.channel='esim'
      AND s.supplier_kind='esim' AND s.status='sandbox'
    FOR SHARE OF o,p,s;
  IF permitted IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'CI payment evidence requires a matching single-unit sandbox order'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.lwc_guard_ci_esim_payment_evidence() FROM PUBLIC;
CREATE TRIGGER ci_esim_payment_evidence_insert_guard
  BEFORE INSERT ON public.ci_esim_payment_evidence
  FOR EACH ROW EXECUTE FUNCTION public.lwc_guard_ci_esim_payment_evidence();

CREATE TRIGGER ci_esim_payment_evidence_immutable
  BEFORE UPDATE OR DELETE ON public.ci_esim_payment_evidence
  FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_gateway_field_event_changes();

ALTER TABLE public.ci_esim_payment_evidence ENABLE ROW LEVEL SECURITY;
-- No customer, partner, profile writer or tenant reader grants/policies.

-- "Complete" only means three consistent SIMULATED CI stages are recorded.
-- It is not a receipt or a cryptographic proof from a payment provider.
CREATE FUNCTION public.lwc_ci_esim_payment_evidence_complete(p_order_id UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY INVOKER
SET search_path=pg_catalog AS $body$
  SELECT (
    SELECT COUNT(*)=3
    FROM public.ci_esim_payment_evidence e
    JOIN public.orders o ON o.id=e.order_id
    WHERE e.order_id=p_order_id
      AND e.simulation_only=true
      AND e.amount_pesewas=o.total_pesewas
      AND e.currency=o.currency
      AND o.status='paid'
      AND o.quantity=1
      AND o.total_pesewas=o.price_snapshot_pesewas
  );
$body$;
REVOKE ALL ON FUNCTION public.lwc_ci_esim_payment_evidence_complete(UUID) FROM PUBLIC;

-- Supersede migration 0026's outbox guard with three-stage CI evidence.
CREATE OR REPLACE FUNCTION public.lwc_guard_sandbox_esim_enqueue()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog AS $body$
DECLARE allowed BOOLEAN;
BEGIN
  IF NEW.aggregate_type='provider_operation'
     AND NEW.event_type='esim.provision.requested' THEN
    IF NEW.payload <> '{}'::jsonb OR NEW.state <> 'pending'
       OR NEW.delivery_attempts <> 0 OR NEW.lease_token IS NOT NULL
       OR NEW.leased_until IS NOT NULL OR NEW.last_error_code IS NOT NULL THEN
      RAISE EXCEPTION 'Unsafe sandbox eSIM outbox request' USING ERRCODE='23514';
    END IF;
    SELECT true INTO allowed FROM public.provider_operations po
      JOIN public.orders o ON o.id=po.order_id
      JOIN public.plans p ON p.id=o.plan_id
      JOIN public.suppliers s ON s.id=po.supplier_id
      WHERE po.id=NEW.aggregate_id
        AND po.operation_kind='provision'
        AND po.state='queued'
        AND o.status='paid'
        AND o.quantity=1
        AND o.total_pesewas=o.price_snapshot_pesewas
        AND public.lwc_ci_esim_payment_evidence_complete(o.id)
        AND p.channel='esim'
        AND p.supplier_id=po.supplier_id
        AND s.supplier_kind='esim'
        AND s.status='sandbox'
      FOR SHARE OF po,o,p,s;
    IF allowed IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Sandbox outbox requires complete CI-only payment evidence and a matching single-unit eSIM order'
        USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.lwc_guard_sandbox_esim_enqueue() FROM PUBLIC;

-- Once ANY CI proof exists, freeze the order amount snapshot even if an
-- outbox event has not been queued yet. Changing status is still allowed.
CREATE OR REPLACE FUNCTION public.lwc_guard_queued_esim_order_snapshot()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog AS $body$
BEGIN
  IF (NEW.quantity,NEW.price_snapshot_pesewas,NEW.total_pesewas)
     IS DISTINCT FROM
     (OLD.quantity,OLD.price_snapshot_pesewas,OLD.total_pesewas)
    AND (
      EXISTS (
        SELECT 1 FROM public.ci_esim_payment_evidence e
        WHERE e.order_id=OLD.id
      )
      OR EXISTS (
        SELECT 1 FROM public.provider_operations po
        JOIN public.outbox_messages m
          ON m.aggregate_type='provider_operation'
         AND m.aggregate_id=po.id
         AND m.event_type='esim.provision.requested'
        WHERE po.order_id=OLD.id AND po.operation_kind='provision'
      )
    ) THEN
    RAISE EXCEPTION 'CI evidence or queued eSIM order snapshot cannot be changed'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.lwc_guard_queued_esim_order_snapshot() FROM PUBLIC;

-- DB-level CI resolution guard also requires complete synthetic evidence.
CREATE OR REPLACE FUNCTION public.lwc_guard_ci_sandbox_esim_resolution()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog AS $body$
DECLARE valid BOOLEAN;
BEGIN
  SELECT true INTO valid
  FROM public.outbox_messages m
  JOIN public.provider_operations po ON po.id=m.aggregate_id
  JOIN public.orders o ON o.id=po.order_id
  JOIN public.plans p ON p.id=o.plan_id
  JOIN public.suppliers s ON s.id=po.supplier_id
  WHERE m.id=NEW.outbox_id AND m.aggregate_type='provider_operation'
    AND m.event_type='esim.provision.requested'
    AND m.aggregate_id=NEW.operation_id
    AND m.state='leased' AND m.lease_token=NEW.lease_token
    AND m.leased_until>now()
    AND po.operation_kind='provision' AND po.state='queued'
    AND o.status='paid' AND o.quantity=1
    AND o.total_pesewas=o.price_snapshot_pesewas
    AND public.lwc_ci_esim_payment_evidence_complete(o.id)
    AND p.channel='esim' AND p.supplier_id=po.supplier_id
    AND s.supplier_kind='esim' AND s.status='sandbox'
  FOR UPDATE OF m,po,o,p,s;
  IF valid IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Unsafe or stale CI eSIM resolution lease/payment proof'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.lwc_guard_ci_sandbox_esim_resolution() FROM PUBLIC;
