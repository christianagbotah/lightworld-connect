-- Append-only sandbox queue investigation history; NEVER provider reconciliation
-- or activation approval. No free-text notes, credentials or supplier values.
CREATE TABLE sandbox_esim_triage_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_id UUID NOT NULL REFERENCES outbox_messages(id),
  actor_id UUID NOT NULL REFERENCES customers(id),
  request_id UUID NOT NULL,
  version INTEGER NOT NULL CHECK (version BETWEEN 1 AND 10000),
  action TEXT NOT NULL CHECK (action IN ('investigating','escalated','on_hold')),
  reason_code TEXT NOT NULL CHECK (reason_code IN (
    'CI_STALE_LEASE','CI_MOCK_OUTCOME','CI_UNCONFIRMED','CI_OPERATOR_FOLLOWUP'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(outbox_id,version),
  UNIQUE(outbox_id,request_id)
);
CREATE INDEX sandbox_esim_triage_recent_idx
  ON sandbox_esim_triage_events(outbox_id,version DESC);

-- The insert guard is independent of HTTP authorization. Lock the referenced
-- outbox row so concurrent review sequences cannot skip versions.
CREATE FUNCTION public.lwc_guard_sandbox_esim_triage()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog AS $body$
DECLARE
  allowed boolean;
  prior_version integer;
BEGIN
  SELECT true INTO allowed
  FROM public.outbox_messages m
  JOIN public.provider_operations po ON po.id=m.aggregate_id
  WHERE m.id=NEW.outbox_id
    AND m.aggregate_type='provider_operation'
    AND m.event_type='esim.provision.requested'
    AND po.operation_kind='provision'
    AND (m.state='dead_letter' OR
         (m.state='leased' AND m.leased_until<=now()))
  FOR UPDATE OF m;
  IF allowed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Sandbox triage requires a dead-letter or expired eSIM lease'
      USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.platform_staff s
    WHERE s.customer_id=NEW.actor_id
      AND s.role='platform_admin'
      AND s.revoked_at IS NULL
    FOR SHARE
  ) THEN
    RAISE EXCEPTION 'Sandbox triage requires an active platform administrator'
      USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(MAX(version),0) INTO prior_version
    FROM public.sandbox_esim_triage_events WHERE outbox_id=NEW.outbox_id;
  IF NEW.version<>prior_version+1 THEN
    RAISE EXCEPTION 'Sandbox triage requires the next sequential version'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.lwc_guard_sandbox_esim_triage() FROM PUBLIC;

CREATE TRIGGER sandbox_esim_triage_insert_guard
  BEFORE INSERT ON sandbox_esim_triage_events
  FOR EACH ROW EXECUTE FUNCTION public.lwc_guard_sandbox_esim_triage();

CREATE TRIGGER sandbox_esim_triage_immutable
  BEFORE UPDATE OR DELETE ON sandbox_esim_triage_events
  FOR EACH ROW
  EXECUTE FUNCTION public.lwc_refuse_gateway_field_event_changes();

ALTER TABLE sandbox_esim_triage_events ENABLE ROW LEVEL SECURITY;
-- Intentionally no tenant or customer RLS policies and no runtime grants.
-- Only a server-authorized platform admin writer can append. Review entries
-- can NEVER change outbox/provider state, create an entitlement or retry.
