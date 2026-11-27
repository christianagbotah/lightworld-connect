-- Site review is a documentation / field-survey decision only.
-- It never enables network gateways, RADIUS, Wi-Fi access or payments.
ALTER TABLE sites ADD COLUMN reviewed_by UUID REFERENCES customers(id);
ALTER TABLE sites ADD COLUMN reviewed_at TIMESTAMPTZ;
ALTER TABLE sites ADD COLUMN review_note TEXT;
ALTER TABLE sites ADD COLUMN review_version INTEGER NOT NULL DEFAULT 0 CHECK (review_version >= 0);

ALTER TABLE sites ADD CONSTRAINT lwc_site_review_consistency CHECK (
  (reviewed_by IS NULL AND reviewed_at IS NULL AND review_note IS NULL AND review_version=0)
  OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL
      AND review_note IS NOT NULL AND length(review_note) BETWEEN 12 AND 500
      AND review_version > 0)
);
CREATE INDEX lwc_sites_review_state_idx
  ON sites(partner_organization_id,approval_status,reviewed_at DESC);

-- Preserve an immutable action trail; do not rely only on the latest note.
CREATE TABLE pilot_site_review_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id UUID NOT NULL REFERENCES sites(id),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  actor_id UUID NOT NULL REFERENCES customers(id),
  prior_status TEXT NOT NULL CHECK (prior_status IN ('pending','approved','suspended')),
  new_status TEXT NOT NULL CHECK (new_status IN ('pending','approved','suspended')),
  note TEXT NOT NULL CHECK (length(note) BETWEEN 12 AND 500),
  review_version INTEGER NOT NULL CHECK (review_version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(site_id,review_version)
);
CREATE INDEX lwc_site_review_events_by_site_idx
  ON pilot_site_review_events(site_id,created_at DESC);

ALTER TABLE pilot_site_review_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_site_review_visible_to_partner ON pilot_site_review_events FOR SELECT
  USING (EXISTS (SELECT 1 FROM sites s WHERE s.id=pilot_site_review_events.site_id
    AND s.partner_organization_id=pilot_site_review_events.organization_id));
