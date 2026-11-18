-- Lightworld Connect proposed PostgreSQL schema, version 0001.
-- Not executed in production; subject to authorization and security review.
-- Currency stored as integer pesewas, cellular data bytes as BIGINT.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('platform', 'partner', 'enterprise')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES organizations(id),
  email TEXT UNIQUE,
  phone_e164 TEXT UNIQUE,
  display_name TEXT,
  identity_status TEXT NOT NULL DEFAULT 'unverified' CHECK (identity_status IN ('unverified','pending','verified','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone_e164 IS NOT NULL)
);

CREATE TABLE customer_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id),
  nickname TEXT,
  device_kind TEXT NOT NULL CHECK (device_kind IN ('smartphone','tablet','laptop','other')),
  esim_capable BOOLEAN,
  eid_encrypted BYTEA,
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_kind TEXT NOT NULL CHECK (supplier_kind IN ('esim','wifi_backhaul','payment')),
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'disabled' CHECK (status IN ('disabled','sandbox','enabled')),
  terms_verified_at TIMESTAMPTZ,
  UNIQUE (supplier_kind,display_name)
);

CREATE TABLE sites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_organization_id UUID NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  address_text TEXT NOT NULL,
  region TEXT NOT NULL,
  country_code CHAR(2) NOT NULL DEFAULT 'GH',
  geolat NUMERIC(10,7),
  geolong NUMERIC(10,7),
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','suspended')),
  installed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE gateways (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id UUID NOT NULL REFERENCES sites(id),
  gateway_type TEXT NOT NULL DEFAULT 'mikrotik',
  radius_nas_id TEXT NOT NULL UNIQUE,
  public_label TEXT,
  vpn_identity TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','testing','active','offline','retired')),
  heartbeat_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('esim','wifi')),
  currency CHAR(3) NOT NULL DEFAULT 'GHS' CHECK (currency = 'GHS'),
  price_pesewas BIGINT NOT NULL CHECK (price_pesewas >= 0),
  quota_bytes BIGINT CHECK (quota_bytes IS NULL OR quota_bytes > 0),
  validity_seconds BIGINT NOT NULL CHECK (validity_seconds > 0),
  supplier_id UUID REFERENCES suppliers(id),
  supplier_product_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','retired')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((channel = 'wifi') OR supplier_id IS NOT NULL)
);

CREATE TABLE orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id),
  plan_id UUID NOT NULL REFERENCES plans(id),
  site_id UUID REFERENCES sites(id),
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'awaiting_payment'
    CHECK (status IN ('awaiting_payment','paid','provisioning','fulfilled','cancelled','failed','refunded')),
  quantity SMALLINT NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 5),
  price_snapshot_pesewas BIGINT NOT NULL CHECK (price_snapshot_pesewas >= 0),
  total_pesewas BIGINT NOT NULL CHECK (total_pesewas >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'GHS' CHECK (currency='GHS'),
  payment_reference TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at TIMESTAMPTZ,
  fulfilled_at TIMESTAMPTZ
);
CREATE INDEX orders_customer_created_idx ON orders(customer_id,created_at DESC);

CREATE TABLE payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES orders(id),
  supplier_id UUID REFERENCES suppliers(id),
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_valid BOOLEAN NOT NULL DEFAULT false,
  payload_digest TEXT NOT NULL,
  processed_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (supplier_id,provider_event_id)
);

CREATE TABLE entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id),
  customer_id UUID NOT NULL REFERENCES customers(id),
  plan_id UUID NOT NULL REFERENCES plans(id),
  channel TEXT NOT NULL CHECK (channel IN ('esim','wifi')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','exhausted','expired','revoked','failed')),
  allocated_bytes BIGINT CHECK (allocated_bytes IS NULL OR allocated_bytes >= 0),
  used_bytes BIGINT NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  supplier_reference TEXT,
  encrypted_activation_data BYTEA,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id,channel)
);
CREATE INDEX entitlements_customer_status_idx ON entitlements(customer_id,status);

CREATE TABLE wifi_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entitlement_id UUID NOT NULL REFERENCES entitlements(id),
  gateway_id UUID NOT NULL REFERENCES gateways(id),
  radius_session_id TEXT NOT NULL,
  device_id UUID REFERENCES customer_devices(id),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  stopped_at TIMESTAMPTZ,
  interim_updated_at TIMESTAMPTZ,
  input_octets BIGINT NOT NULL DEFAULT 0 CHECK (input_octets >= 0),
  output_octets BIGINT NOT NULL DEFAULT 0 CHECK (output_octets >= 0),
  disconnect_reason TEXT,
  UNIQUE (gateway_id,radius_session_id)
);

CREATE TABLE provider_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id),
  supplier_id UUID NOT NULL REFERENCES suppliers(id),
  operation_kind TEXT NOT NULL CHECK (operation_kind IN ('provision','topup','revoke','refund','reconcile')),
  idempotency_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','processing','succeeded','failed','ambiguous')),
  supplier_reference TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE outbox_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_type TEXT NOT NULL,
  aggregate_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','processed','dead_letter')),
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX outbox_available_idx ON outbox_messages(state,available_at);

CREATE TABLE partner_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_organization_id UUID NOT NULL REFERENCES organizations(id),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  gross_pesewas BIGINT NOT NULL CHECK (gross_pesewas >= 0),
  partner_due_pesewas BIGINT NOT NULL CHECK (partner_due_pesewas >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','paid','reversed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start)
);

CREATE TABLE audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID,
  organization_id UUID REFERENCES organizations(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_date_idx ON audit_events(recorded_at DESC);

-- Production migrations must add tenant/partner RLS, transactional price snapshots,
-- webhook signature verification, and final reconciliation & quota policies.
