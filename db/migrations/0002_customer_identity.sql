-- Add customer identity and opaque sessions to the original version 0001 schema.
-- Deliberately no auto-migration on a web request.
CREATE UNIQUE INDEX customers_email_casefold_idx
  ON customers (lower(email)) WHERE email IS NOT NULL;
ALTER TABLE customers ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE customer_credentials (
  customer_id UUID PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE customer_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  CHECK (expires_at > created_at)
);
CREATE INDEX customer_sessions_customer_idx ON customer_sessions(customer_id);
CREATE INDEX customer_sessions_expiry_idx ON customer_sessions(expires_at);

-- A pseudonymous, per-email throttling key; no raw login email or IP stored.
CREATE TABLE auth_rate_limits (
  bucket CHAR(64) PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX auth_rate_limits_old_idx ON auth_rate_limits(last_attempt_at);
