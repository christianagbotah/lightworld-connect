-- Persisted DEMO QUOTES only. No ledger, payment or telecom entitlement may be created.
-- This table cannot represent a paid or fulfilled order by design.
CREATE TABLE demo_customer_quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 120),
  request_hash CHAR(64) NOT NULL,
  plan_id TEXT NOT NULL,
  plan_label TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('wifi','esim')),
  hotspot_id TEXT,
  quantity SMALLINT NOT NULL CHECK (quantity BETWEEN 1 AND 5),
  unit_price_pesewas BIGINT NOT NULL CHECK (unit_price_pesewas >= 0),
  total_pesewas BIGINT NOT NULL CHECK (total_pesewas >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'GHS' CHECK (currency='GHS'),
  status TEXT NOT NULL DEFAULT 'simulated_only' CHECK (status='simulated_only'),
  paid BOOLEAN NOT NULL DEFAULT false CHECK (paid = false),
  provisioned BOOLEAN NOT NULL DEFAULT false CHECK (provisioned = false),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '1 day'),
  UNIQUE (customer_id,idempotency_key),
  CHECK (total_pesewas = unit_price_pesewas * quantity),
  CHECK ((channel='wifi' AND hotspot_id IS NOT NULL) OR (channel='esim' AND hotspot_id IS NULL)),
  CHECK (expires_at > created_at)
);
CREATE INDEX demo_customer_quotes_customer_created_idx ON demo_customer_quotes(customer_id,created_at DESC);
