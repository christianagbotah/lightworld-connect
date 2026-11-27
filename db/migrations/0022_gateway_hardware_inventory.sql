-- Unverified physical-label inventory only. Never treat a serial/MAC label as
-- possession proof, authenticated NAS, certificate, live pairing, or entitlement.
CREATE TABLE gateway_hardware_inventory (
  gateway_id UUID PRIMARY KEY REFERENCES gateways(id),
  site_id UUID NOT NULL REFERENCES sites(id),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  manufacturer TEXT NOT NULL DEFAULT 'MikroTik' CHECK (manufacturer='MikroTik'),
  model TEXT NOT NULL CHECK (length(model) BETWEEN 3 AND 80),
  serial_number TEXT NOT NULL UNIQUE
    CHECK (serial_number ~ '^[A-Z0-9][A-Z0-9/-]{5,39}$'),
  base_mac CHAR(17) NOT NULL UNIQUE
    CHECK (base_mac ~ '^[0-9A-F]{2}(:[0-9A-F]{2}){5}$'),
  version INTEGER NOT NULL CHECK (version BETWEEN 1 AND 1000000),
  reported_by UUID NOT NULL REFERENCES customers(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX gateway_hardware_inventory_org_idx
  ON gateway_hardware_inventory(organization_id,site_id);

CREATE TABLE gateway_hardware_inventory_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gateway_id UUID NOT NULL REFERENCES gateways(id),
  site_id UUID NOT NULL REFERENCES sites(id),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  actor_id UUID NOT NULL REFERENCES customers(id),
  model TEXT NOT NULL CHECK(length(model) BETWEEN 3 AND 80),
  serial_number TEXT NOT NULL CHECK(serial_number ~ '^[A-Z0-9][A-Z0-9/-]{5,39}$'),
  base_mac CHAR(17) NOT NULL CHECK(base_mac ~ '^[0-9A-F]{2}(:[0-9A-F]{2}){5}$'),
  version INTEGER NOT NULL CHECK (version BETWEEN 1 AND 1000000),
  source TEXT NOT NULL CHECK (source IN ('device_label','routerboard_screen')),
  note TEXT NOT NULL CHECK (length(note) BETWEEN 20 AND 400),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(gateway_id,version)
);
CREATE INDEX gateway_hardware_inventory_events_org_idx
  ON gateway_hardware_inventory_events(organization_id,gateway_id,version DESC);
CREATE TRIGGER gateway_hardware_inventory_events_immutable
  BEFORE UPDATE OR DELETE ON gateway_hardware_inventory_events
  FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_gateway_field_event_changes();
ALTER TABLE gateway_hardware_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE gateway_hardware_inventory_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_hardware_identity_tenant_read ON gateway_hardware_inventory
 FOR SELECT USING (EXISTS (
  SELECT 1 FROM gateways g JOIN sites s ON s.id=g.site_id
  WHERE g.id=gateway_hardware_inventory.gateway_id
    AND s.id=gateway_hardware_inventory.site_id
    AND s.partner_organization_id=gateway_hardware_inventory.organization_id
 ));
CREATE POLICY lwc_hardware_identity_events_tenant_read ON gateway_hardware_inventory_events
 FOR SELECT USING (EXISTS (
  SELECT 1 FROM gateways g JOIN sites s ON s.id=g.site_id
  WHERE g.id=gateway_hardware_inventory_events.gateway_id
    AND s.id=gateway_hardware_inventory_events.site_id
    AND s.partner_organization_id=gateway_hardware_inventory_events.organization_id
 ));
-- Privileged service writes only. Tenant reader must have SELECT, never DML.
