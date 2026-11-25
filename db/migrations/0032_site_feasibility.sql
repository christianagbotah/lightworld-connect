-- Proposed feasibility inputs only, not verified coverage or service approval.
ALTER TABLE sites
  ADD COLUMN site_kind TEXT NOT NULL DEFAULT 'unspecified'
    CHECK (site_kind IN ('unspecified','rural_community','market','school','health_facility','worship','event','business','transit','other')),
  ADD COLUMN proposed_backhaul TEXT NOT NULL DEFAULT 'unknown'
    CHECK (proposed_backhaul IN ('unknown','satellite','fibre','fixed_wireless','mobile','hybrid')),
  ADD COLUMN proposed_power TEXT NOT NULL DEFAULT 'unknown'
    CHECK (proposed_power IN ('unknown','grid','solar_battery','grid_battery','hybrid')),
  ADD COLUMN estimated_peak_users INTEGER CHECK (estimated_peak_users BETWEEN 1 AND 10000);
