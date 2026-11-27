-- Field observations only; no service activation.
ALTER TABLE sites ADD CONSTRAINT lwc_site_org_pair UNIQUE(id,partner_organization_id);
CREATE TABLE site_survey_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 site_id UUID NOT NULL,
 organization_id UUID NOT NULL REFERENCES organizations(id),
 actor_id UUID NOT NULL REFERENCES customers(id),
 check_key TEXT NOT NULL CHECK (check_key IN ('host_permission','backhaul_feasibility','power_feasibility','rf_coverage','installation_safety','community_demand')),
 finding TEXT NOT NULL CHECK (finding IN ('not_assessed','reported_suitable','reported_blocked')),
 note TEXT NOT NULL CHECK (length(note) BETWEEN 15 AND 500),
 version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 1000000),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(site_id,organization_id) REFERENCES sites(id,partner_organization_id),
 UNIQUE(site_id,check_key,version)
);
CREATE INDEX site_survey_org_idx ON site_survey_events(organization_id,site_id,check_key,version DESC);
CREATE TRIGGER site_survey_immutable BEFORE UPDATE OR DELETE ON site_survey_events
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_gateway_field_event_changes();
ALTER TABLE site_survey_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_site_survey_read ON site_survey_events FOR SELECT USING (
 EXISTS(SELECT 1 FROM sites s WHERE s.id=site_survey_events.site_id AND s.partner_organization_id=site_survey_events.organization_id)
);
