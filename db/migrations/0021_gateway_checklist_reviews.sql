-- Documentation-only gateway commissioning review. A review accepts the
-- five SELF-REPORTED checklist observations, not a real device pairing.
-- No RADIUS credentials, network connection or customer entitlements.
CREATE TABLE gateway_checklist_review_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gateway_id UUID NOT NULL REFERENCES gateways(id),
  site_id UUID NOT NULL REFERENCES sites(id),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  actor_id UUID NOT NULL REFERENCES customers(id),
  decision TEXT NOT NULL CHECK (decision IN ('accepted','rejected')),
  note TEXT NOT NULL CHECK (length(note) BETWEEN 20 AND 500),
  evidence_hash CHAR(64) NOT NULL CHECK (evidence_hash ~ '^[a-f0-9]{64}$'),
  site_review_version INTEGER NOT NULL CHECK (site_review_version >= 0),
  version INTEGER NOT NULL CHECK (version BETWEEN 1 AND 1000000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(gateway_id,version)
);
CREATE INDEX gateway_checklist_review_latest_idx
  ON gateway_checklist_review_events(gateway_id,version DESC);
CREATE INDEX gateway_checklist_review_org_idx
  ON gateway_checklist_review_events(organization_id,site_id);

CREATE TRIGGER gateway_checklist_review_immutable
  BEFORE UPDATE OR DELETE ON gateway_checklist_review_events
  FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_gateway_field_event_changes();

ALTER TABLE gateway_checklist_review_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_gateway_checklist_review_tenant_read
  ON gateway_checklist_review_events FOR SELECT USING (EXISTS (
    SELECT 1 FROM gateways g JOIN sites s ON s.id=g.site_id
    WHERE g.id=gateway_checklist_review_events.gateway_id
      AND s.id=gateway_checklist_review_events.site_id
      AND s.partner_organization_id=gateway_checklist_review_events.organization_id
  ));
-- No tenant reader DML; no commercial router authorization changes.
