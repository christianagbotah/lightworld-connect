-- Development-stage defense-in-depth for dedicated non-owner, non-BYPASSRLS
-- partner-reader connections. The current table-owner application connection
-- bypasses RLS: do not claim production isolation until the runtime adopts a
-- restricted role and transaction-scoped, authenticated principal binding.
--
-- Operators must provision a separate NOLOGIN least-privilege reader role.
-- Do not GRANT any of these tables to PUBLIC or grant BYPASSRLS.
-- No migration here creates database roles or changes shared DB credentials.

ALTER TABLE organization_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_member_self_read ON organization_memberships FOR SELECT
  USING (
    customer_id = NULLIF(current_setting('lwc.customer_id', true), '')::uuid
  );

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_org_assigned_read ON organizations FOR SELECT
  USING (
    kind IN ('partner', 'enterprise')
    AND status <> 'suspended'
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id=organizations.id
        AND m.customer_id=NULLIF(current_setting('lwc.customer_id',true),'')::uuid
        AND m.status='active'
    )
  );

ALTER TABLE organization_contacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_contact_assigned_read ON organization_contacts FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM organizations o WHERE o.id=organization_contacts.organization_id
  ));

ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_sites_assigned_read ON sites FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM organizations o WHERE o.id=sites.partner_organization_id
  ));

ALTER TABLE gateways ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_gateway_assigned_read ON gateways FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM sites s WHERE s.id=gateways.site_id
  ));

ALTER TABLE partner_settlements ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_settlement_assigned_read ON partner_settlements FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM organizations o WHERE o.id=partner_settlements.partner_organization_id
  ));

-- By default, all writes are denied for a non-owner role: these are
-- SELECT-only policies. The database owner is not an acceptable runtime role.
