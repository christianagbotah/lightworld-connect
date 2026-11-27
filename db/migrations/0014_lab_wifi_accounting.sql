-- Isolated internal accounting simulator. Does NOT touch commercial wifi_sessions,
-- entitlements, payment ledgers or network gateway provisioning.
CREATE TABLE lab_wifi_accounting_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gateway_id UUID NOT NULL REFERENCES gateways(id),
  session_key TEXT NOT NULL CHECK (session_key ~ '^[A-Za-z0-9._:-]{6,100}$'),
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','stopped')),
  last_sequence INTEGER NOT NULL CHECK (last_sequence BETWEEN 1 AND 1000000000),
  input_octets BIGINT NOT NULL DEFAULT 0 CHECK (input_octets >= 0),
  output_octets BIGINT NOT NULL DEFAULT 0 CHECK (output_octets >= 0),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  stopped_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(gateway_id,session_key),
  CHECK ((state='active' AND stopped_at IS NULL) OR (state='stopped' AND stopped_at IS NOT NULL))
);
CREATE TABLE lab_wifi_accounting_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_event_id UUID NOT NULL UNIQUE,
  gateway_id UUID NOT NULL REFERENCES gateways(id),
  session_key TEXT NOT NULL CHECK (session_key ~ '^[A-Za-z0-9._:-]{6,100}$'),
  sequence INTEGER NOT NULL CHECK (sequence BETWEEN 1 AND 1000000000),
  kind TEXT NOT NULL CHECK (kind IN ('start','interim','stop')),
  input_octets BIGINT NOT NULL CHECK (input_octets >= 0),
  output_octets BIGINT NOT NULL CHECK (output_octets >= 0),
  payload_hash CHAR(64) NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
  decision TEXT NOT NULL CHECK (decision IN ('applied','ignored_old','ignored_final','rejected_counter','invalid_transition')),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX lab_wifi_events_session_idx ON lab_wifi_accounting_events(gateway_id,session_key,received_at DESC);
-- The lab state is internal: no customer identity or commercial entitlement link.
-- No public or partner role receives access to these tables.
ALTER TABLE lab_wifi_accounting_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_wifi_accounting_events ENABLE ROW LEVEL SECURITY;
