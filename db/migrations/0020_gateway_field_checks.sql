-- Append-only, SELF-REPORTED pilot installation / lab findings.
-- These records are not certified installation evidence and NEVER activate
-- routers, create RADIUS credentials, grant service or bill customers.
CREATE TABLE gateway_field_check_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gateway_id UUID NOT NULL REFERENCES gateways(id),
  site_id UUID NOT NULL REFERENCES sites(id),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  actor_id UUID NOT NULL REFERENCES customers(id),
  check_key TEXT NOT NULL CHECK (check_key IN (
    'physical_installation','power_backup','guest_isolation',
    'radius_lab','traffic_lab'
  )),
  reported_status TEXT NOT NULL CHECK (reported_status IN (
    'not_tested','reported_pass','reported_fail'
  )),
  note TEXT NOT NULL CHECK (length(note) BETWEEN 15 AND 600),
  version INTEGER NOT NULL CHECK (version BETWEEN 1 AND 1000000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(gateway_id,check_key,version)
);
CREATE INDEX gateway_field_checks_recent_idx
  ON gateway_field_check_events (gateway_id,check_key,version DESC);
CREATE INDEX gateway_field_checks_org_idx
  ON gateway_field_check_events (organization_id,site_id);

CREATE FUNCTION public.lwc_refuse_gateway_field_event_changes()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Gateway field check audit events are append-only'
    USING ERRCODE='55000';
END
$$;
REVOKE ALL ON FUNCTION public.lwc_refuse_gateway_field_event_changes() FROM PUBLIC;
CREATE TRIGGER gateway_field_checks_immutable
  BEFORE UPDATE OR DELETE ON gateway_field_check_events
  FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_gateway_field_event_changes();

ALTER TABLE gateway_field_check_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_gateway_field_checks_tenant_read ON gateway_field_check_events
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM gateways g
      JOIN sites s ON s.id=g.site_id
    WHERE g.id=gateway_field_check_events.gateway_id
      AND s.id=gateway_field_check_events.site_id
      AND s.partner_organization_id=gateway_field_check_events.organization_id
  ));
-- Only the server-side privileged transaction can append these records.
-- Never grant tenant-reader DML on this table.
