-- Keep sandbox initial eSIM requests strictly single-unit until order-item
-- allocation, independently reconciled payment and provider quantity handling
-- have been implemented. This migration is not commercial provisioning.
CREATE OR REPLACE FUNCTION public.lwc_guard_sandbox_esim_enqueue()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path=pg_catalog
AS $body$
DECLARE
  allowed boolean;
BEGIN
  IF NEW.aggregate_type='provider_operation'
     AND NEW.event_type='esim.provision.requested' THEN
    IF NEW.payload <> '{}'::jsonb OR NEW.state <> 'pending'
       OR NEW.delivery_attempts <> 0 OR NEW.lease_token IS NOT NULL
       OR NEW.leased_until IS NOT NULL OR NEW.last_error_code IS NOT NULL THEN
      RAISE EXCEPTION 'Unsafe sandbox eSIM outbox request' USING ERRCODE='23514';
    END IF;
    -- This is strictly structural order validation, not payment verification.
    SELECT true INTO allowed
      FROM public.provider_operations po
      JOIN public.orders o ON o.id=po.order_id
      JOIN public.plans p ON p.id=o.plan_id
      JOIN public.suppliers s ON s.id=po.supplier_id
      WHERE po.id=NEW.aggregate_id
        AND po.operation_kind='provision'
        AND po.state='queued'
        AND o.status='paid'
        AND o.quantity=1
        AND o.total_pesewas=o.price_snapshot_pesewas
        AND p.channel='esim'
        AND p.supplier_id=po.supplier_id
        AND s.supplier_kind='esim'
        AND s.status='sandbox'
      FOR SHARE OF po,o,p,s;
    IF allowed IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Sandbox eSIM outbox requires a single-unit paid-order structure and matching queued sandbox supplier'
        USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$body$;

REVOKE ALL ON FUNCTION public.lwc_guard_sandbox_esim_enqueue() FROM PUBLIC;

-- Once a sandbox provision request exists, freeze the order's immutable
-- amount and quantity snapshot. Status changes for legitimate cancellation
-- or refunds remain allowed; the queue claimer separately refuses those.
CREATE FUNCTION public.lwc_guard_queued_esim_order_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path=pg_catalog
AS $body$
BEGIN
  IF (NEW.quantity,NEW.price_snapshot_pesewas,NEW.total_pesewas)
     IS DISTINCT FROM
     (OLD.quantity,OLD.price_snapshot_pesewas,OLD.total_pesewas)
     AND EXISTS (
       SELECT 1 FROM public.provider_operations po
       JOIN public.outbox_messages m
         ON m.aggregate_type='provider_operation'
        AND m.aggregate_id=po.id
        AND m.event_type='esim.provision.requested'
       WHERE po.order_id=OLD.id AND po.operation_kind='provision'
     ) THEN
    RAISE EXCEPTION 'Queued eSIM order quantity and amount snapshot are immutable'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$body$;

REVOKE ALL ON FUNCTION public.lwc_guard_queued_esim_order_snapshot() FROM PUBLIC;
CREATE TRIGGER lwc_guard_queued_esim_order_snapshot
  BEFORE UPDATE OF quantity,price_snapshot_pesewas,total_pesewas
  ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.lwc_guard_queued_esim_order_snapshot();
