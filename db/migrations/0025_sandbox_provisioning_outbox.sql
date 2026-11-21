-- Offline-only preparation for future eSIM provisioning.
-- No worker, credentials, gateway transport or commercial activation is enabled.
-- This migration deliberately accepts only SANDBOX suppliers for enqueueing.
--
-- An order.status='paid' flag is NOT independent payment-provider evidence.
-- The future commercial dispatcher requires separate signed-callback,
-- settlement, KYC, contract and security acceptance before it can exist.

-- An order's first eSIM issue must have only one durable provider operation.
-- Top-ups and other lifecycle operations have their own future idempotency.
CREATE UNIQUE INDEX lwc_one_initial_provision_per_order
  ON provider_operations(order_id)
  WHERE operation_kind='provision';

-- One outbox request per provider operation, even across process restarts.
CREATE UNIQUE INDEX lwc_one_provider_provision_event
  ON outbox_messages(aggregate_id)
  WHERE aggregate_type='provider_operation'
    AND event_type='esim.provision.requested';

ALTER TABLE outbox_messages
  ADD COLUMN delivery_attempts INTEGER NOT NULL DEFAULT 0
    CHECK (delivery_attempts BETWEEN 0 AND 5),
  ADD COLUMN lease_token UUID,
  ADD COLUMN leased_until TIMESTAMPTZ,
  ADD COLUMN last_error_code TEXT
    CHECK (last_error_code IS NULL OR
      last_error_code ~ '^[A-Z][A-Z0-9_]{0,47}$'),
  ADD CONSTRAINT lwc_outbox_lease_coherent CHECK (
    (state='leased' AND lease_token IS NOT NULL AND leased_until IS NOT NULL)
    OR
    (state<>'leased' AND lease_token IS NULL AND leased_until IS NULL)
  ),
  ADD CONSTRAINT lwc_esim_outbox_no_secrets CHECK (
    NOT (aggregate_type='provider_operation'
         AND event_type='esim.provision.requested')
    OR payload='{}'::jsonb
  );

-- Restrict this FIFO scan to the intended internal sandbox operation class.
CREATE INDEX lwc_esim_outbox_pending_idx
  ON outbox_messages(available_at,created_at,id)
  WHERE aggregate_type='provider_operation'
    AND event_type='esim.provision.requested'
    AND state='pending';

CREATE FUNCTION public.lwc_guard_sandbox_esim_enqueue()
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
    -- No customer identifiers, activation codes, EIDs, account details,
    -- provider references, secrets or sensitive order data in the JSON body.
    IF NEW.payload <> '{}'::jsonb OR NEW.state <> 'pending'
       OR NEW.delivery_attempts <> 0 OR NEW.lease_token IS NOT NULL
       OR NEW.leased_until IS NOT NULL OR NEW.last_error_code IS NOT NULL THEN
      RAISE EXCEPTION 'Unsafe sandbox eSIM outbox request' USING ERRCODE='23514';
    END IF;
    -- A narrow, transactional relationship check; not payment verification.
    -- All associated records are locked to prevent concurrent status changes.
    SELECT true INTO allowed
      FROM public.provider_operations po
      JOIN public.orders o ON o.id=po.order_id
      JOIN public.plans p ON p.id=o.plan_id
      JOIN public.suppliers s ON s.id=po.supplier_id
      WHERE po.id=NEW.aggregate_id
        AND po.operation_kind='provision'
        AND po.state='queued'
        AND o.status='paid'
        AND p.channel='esim'
        AND p.supplier_id=po.supplier_id
        AND s.supplier_kind='esim'
        AND s.status='sandbox'
      FOR SHARE OF po,o,p,s;
    IF allowed IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Sandbox eSIM outbox requires a queued paid-order operation for a matching sandbox supplier'
        USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$body$;

REVOKE ALL ON FUNCTION public.lwc_guard_sandbox_esim_enqueue() FROM PUBLIC;
CREATE TRIGGER lwc_guard_sandbox_esim_enqueue
  BEFORE INSERT OR UPDATE OF aggregate_type,aggregate_id,event_type,payload
  ON outbox_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.lwc_guard_sandbox_esim_enqueue();

-- Application runtime and restricted tenant reader receive NO enqueue,
-- lease, or UPDATE grants in this migration.
