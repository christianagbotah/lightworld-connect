-- Server-created public IDs identify sessions for user-initiated revocation.
-- The authentication token digest is never returned through the account API.
ALTER TABLE customer_sessions
  ADD COLUMN public_id UUID NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX customer_sessions_public_id_idx ON customer_sessions(public_id);
CREATE INDEX customer_sessions_active_customer_idx
  ON customer_sessions(customer_id,created_at DESC) WHERE revoked_at IS NULL;
