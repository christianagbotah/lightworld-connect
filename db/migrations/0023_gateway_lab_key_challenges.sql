-- Laboratory proof of SOFTWARE-KEY possession only. It is not manufacturer
-- device attestation or production router pairing.
CREATE TABLE gateway_lab_key_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  site_id UUID NOT NULL REFERENCES sites(id),
  gateway_id UUID NOT NULL REFERENCES gateways(id),
  issued_by UUID NOT NULL REFERENCES customers(id),
  algorithm TEXT NOT NULL DEFAULT 'Ed25519' CHECK (algorithm='Ed25519'),
  public_key_spki_base64 TEXT NOT NULL CHECK (length(public_key_spki_base64) BETWEEN 40 AND 256),
  key_sha256 CHAR(64) NOT NULL CHECK (key_sha256 ~ '^[a-f0-9]{64}$'),
  challenge_sha256 CHAR(64) NOT NULL UNIQUE CHECK (challenge_sha256 ~ '^[a-f0-9]{64}$'),
  hardware_version INTEGER NOT NULL CHECK (hardware_version BETWEEN 1 AND 1000000),
  checklist_review_version INTEGER NOT NULL CHECK (checklist_review_version BETWEEN 1 AND 1000000),
  site_review_version INTEGER NOT NULL CHECK (site_review_version >= 1),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  CHECK (expires_at > issued_at AND expires_at <= issued_at + INTERVAL '10 minutes'),
  CHECK (consumed_at IS NULL OR consumed_at >= issued_at)
);
CREATE INDEX gateway_lab_key_challenges_gateway_idx
  ON gateway_lab_key_challenges(gateway_id,issued_at DESC);
CREATE INDEX gateway_lab_key_challenges_org_idx
  ON gateway_lab_key_challenges(organization_id,site_id);
CREATE TABLE gateway_lab_key_proof_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id UUID NOT NULL UNIQUE REFERENCES gateway_lab_key_challenges(id),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  site_id UUID NOT NULL REFERENCES sites(id),
  gateway_id UUID NOT NULL REFERENCES gateways(id),
  responded_by UUID NOT NULL REFERENCES customers(id),
  key_sha256 CHAR(64) NOT NULL CHECK (key_sha256 ~ '^[a-f0-9]{64}$'),
  signature_sha256 CHAR(64) NOT NULL CHECK (signature_sha256 ~ '^[a-f0-9]{64}$'),
  hardware_version INTEGER NOT NULL,
  checklist_review_version INTEGER NOT NULL,
  site_review_version INTEGER NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX gateway_lab_key_proof_gateway_idx
  ON gateway_lab_key_proof_events(gateway_id,verified_at DESC);
CREATE TRIGGER gateway_lab_key_proof_events_immutable
  BEFORE UPDATE OR DELETE ON gateway_lab_key_proof_events
  FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_gateway_field_event_changes();

ALTER TABLE gateway_lab_key_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE gateway_lab_key_proof_events ENABLE ROW LEVEL SECURITY;
-- The challenge table is strictly internal: do not expose its key/nonce
-- hashes to a tenant reader. Only the immutable SUCCESS SUMMARY can be read
-- for an authenticated organization's gateway through RLS.
CREATE POLICY lwc_gateway_lab_key_proofs_tenant_read
  ON gateway_lab_key_proof_events FOR SELECT USING (EXISTS (
    SELECT 1 FROM gateways g JOIN sites s ON s.id=g.site_id
    WHERE g.id=gateway_lab_key_proof_events.gateway_id
      AND s.id=gateway_lab_key_proof_events.site_id
      AND s.partner_organization_id=gateway_lab_key_proof_events.organization_id
  ));
