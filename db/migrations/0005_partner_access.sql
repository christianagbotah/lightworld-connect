-- Explicit, audited role assignments. Registration NEVER grants these roles.
-- Production requires MFA and database-enforced RLS before public administration.
CREATE TABLE platform_staff (
  customer_id UUID PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'platform_admin' CHECK (role='platform_admin'),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  granted_by UUID REFERENCES customers(id),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE organization_memberships (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('partner_admin','partner_viewer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  granted_by UUID REFERENCES customers(id),
  PRIMARY KEY (organization_id, customer_id)
);
CREATE INDEX organization_memberships_customer_idx
  ON organization_memberships(customer_id,status,organization_id);

CREATE TABLE organization_contacts (
  organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  contact_email TEXT NOT NULL,
  website_url TEXT,
  support_phone TEXT,
  address_text TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX organizations_kind_status_idx ON organizations(kind,status,created_at DESC);
