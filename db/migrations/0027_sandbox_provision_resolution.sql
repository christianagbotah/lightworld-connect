-- CI sandbox resolution rehearsal ONLY. These decisions cannot represent supplier
-- calls, external acceptance or real eSIM activations.
CREATE TABLE sandbox_esim_resolution_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_id UUID NOT NULL UNIQUE REFERENCES outbox_messages(id),
  operation_id UUID NOT NULL UNIQUE REFERENCES provider_operations(id),
  lease_token UUID NOT NULL,
  simulation_result TEXT NOT NULL
    CHECK (simulation_result IN ('not_sent','mock_ack','mock_nak','unknown')),
  reason_code TEXT NOT NULL
    CHECK (reason_code IN ('CI_NOT_SENT','CI_MOCK_ACK','CI_MOCK_NAK','CI_UNKNOWN')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (simulation_result='not_sent' AND reason_code='CI_NOT_SENT') OR
    (simulation_result='mock_ack' AND reason_code='CI_MOCK_ACK') OR
    (simulation_result='mock_nak' AND reason_code='CI_MOCK_NAK') OR
    (simulation_result='unknown' AND reason_code='CI_UNKNOWN')
  )
);
CREATE INDEX sandbox_esim_resolution_operation_idx
  ON sandbox_esim_resolution_events(operation_id,recorded_at DESC);

-- The existing append-only audit refusal function does not inspect columns
-- and can be reused. No privileges are granted to tenant readers or runtime.
CREATE TRIGGER sandbox_esim_resolution_immutable
  BEFORE UPDATE OR DELETE ON sandbox_esim_resolution_events
  FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_gateway_field_event_changes();

CREATE FUNCTION public.lwc_guard_ci_sandbox_esim_resolution()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog AS $$
DECLARE valid boolean;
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
    AND p.channel='esim' AND p.supplier_id=po.supplier_id
    AND s.supplier_kind='esim' AND s.status='sandbox'
  FOR UPDATE OF m,po,o,p,s;
  IF valid IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Unsafe or stale CI eSIM resolution lease'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_guard_ci_sandbox_esim_resolution() FROM PUBLIC;
CREATE TRIGGER sandbox_esim_resolution_insert_guard
  BEFORE INSERT ON sandbox_esim_resolution_events FOR EACH ROW
  EXECUTE FUNCTION public.lwc_guard_ci_sandbox_esim_resolution();
ALTER TABLE sandbox_esim_resolution_events ENABLE ROW LEVEL SECURITY;
-- No read or write policy for tenant identities. This is internal CI evidence.
