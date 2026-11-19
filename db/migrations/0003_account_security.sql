-- Email ownership is distinct from regulated telecom/customer identity checks.
ALTER TABLE customers ADD COLUMN email_verified_at TIMESTAMPTZ;

CREATE TABLE customer_security_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
  token_hash CHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  CHECK (expires_at > created_at)
);
CREATE INDEX customer_security_tokens_customer_purpose_idx
  ON customer_security_tokens(customer_id,purpose,created_at DESC);
CREATE INDEX customer_security_tokens_expiry_idx
  ON customer_security_tokens(expires_at);
