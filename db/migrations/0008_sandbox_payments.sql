-- Internal loopback-only checkout simulator. Never a real payment ledger.
-- These records are separated from commercial orders, entitlements and providers.
CREATE TABLE sandbox_payment_intents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  quote_id UUID NOT NULL UNIQUE REFERENCES demo_customer_quotes(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 120),
  request_hash CHAR(64) NOT NULL,
  amount_pesewas BIGINT NOT NULL CHECK (amount_pesewas >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'GHS' CHECK (currency='GHS'),
  status TEXT NOT NULL DEFAULT 'awaiting_test_confirmation'
    CHECK (status IN ('awaiting_test_confirmation','test_confirmed','test_rejected')),
  provider TEXT NOT NULL DEFAULT 'internal_test' CHECK (provider='internal_test'),
  external_payment BOOLEAN NOT NULL DEFAULT false CHECK (external_payment=false),
  provisioned BOOLEAN NOT NULL DEFAULT false CHECK (provisioned=false),
  reference TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(customer_id,idempotency_key)
);
CREATE INDEX sandbox_payment_intents_customer_idx
 ON sandbox_payment_intents(customer_id,created_at DESC);

CREATE TABLE sandbox_payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL UNIQUE,
  intent_id UUID NOT NULL REFERENCES sandbox_payment_intents(id),
  payload_hash CHAR(64) NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('confirmed','rejected')),
  claimed_amount_pesewas BIGINT NOT NULL,
  claimed_currency TEXT NOT NULL,
  provider_reference TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('applied','ignored_final','rejected_mismatch')),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sandbox_payment_events_intent_idx
 ON sandbox_payment_events(intent_id,received_at DESC);
