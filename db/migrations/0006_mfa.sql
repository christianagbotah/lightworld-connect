-- TOTP second factor for privileged administration and optionally all customers.
-- Secrets are encrypted with an operator-managed key outside PostgreSQL.
CREATE TABLE customer_mfa (
  customer_id UUID PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  secret_encrypted TEXT NOT NULL,
  pending_expires_at TIMESTAMPTZ,
  enabled_at TIMESTAMPTZ,
  last_used_counter BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((enabled_at IS NULL AND pending_expires_at IS NOT NULL)
    OR (enabled_at IS NOT NULL AND pending_expires_at IS NULL))
);

CREATE TABLE customer_mfa_recovery_codes (
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  code_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  consumed_at TIMESTAMPTZ,
  PRIMARY KEY (customer_id,code_hash)
);

ALTER TABLE customer_sessions ADD COLUMN mfa_verified_at TIMESTAMPTZ;
CREATE INDEX customer_mfa_recovery_active_idx
  ON customer_mfa_recovery_codes(customer_id) WHERE consumed_at IS NULL;
