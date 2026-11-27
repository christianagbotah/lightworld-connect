-- Internal test-only quota thresholds for simulated accounting sessions.
-- Zero commercial entitlements and zero router disconnect/CoA side effects.
ALTER TABLE lab_wifi_accounting_sessions
  ADD COLUMN quota_bytes BIGINT CHECK (quota_bytes IS NULL OR quota_bytes BETWEEN 1 AND 9007199254740991),
  ADD COLUMN quota_reached_at TIMESTAMPTZ,
  ADD CONSTRAINT lab_wifi_quota_consistency
    CHECK (quota_reached_at IS NULL OR quota_bytes IS NOT NULL);

ALTER TABLE lab_wifi_accounting_events
  ADD COLUMN quota_bytes BIGINT CHECK (quota_bytes IS NULL OR quota_bytes BETWEEN 1 AND 9007199254740991),
  ADD CONSTRAINT lab_wifi_start_quota_only
    CHECK (quota_bytes IS NULL OR kind='start');

-- Existing synthetic sessions stay uncapped. A capped session's threshold
-- is immutable after creation; the first recorded crossing is retained.
