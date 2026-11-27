-- Development-only estimates, not vouchers, financial journals or access grants.
-- No runtime grants, issuance codes, payment references, or activation state.
CREATE TABLE wifi_voucher_batch_drafts (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id UUID NOT NULL REFERENCES organizations(id),
 actor_id UUID NOT NULL REFERENCES customers(id),
 request_id UUID NOT NULL,
 currency TEXT NOT NULL DEFAULT 'GHS' CHECK(currency='GHS'),
 quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 1000),
 unit_price_pesewas INTEGER NOT NULL CHECK(unit_price_pesewas BETWEEN 1 AND 1000000),
 allowance_mib INTEGER NOT NULL CHECK(allowance_mib BETWEEN 1 AND 1048576),
 validity_minutes INTEGER NOT NULL CHECK(validity_minutes BETWEEN 1 AND 43200),
 commission_bps INTEGER NOT NULL CHECK(commission_bps BETWEEN 0 AND 10000),
 gross_pesewas BIGINT GENERATED ALWAYS AS (quantity::bigint * unit_price_pesewas) STORED,
 commission_pesewas BIGINT GENERATED ALWAYS AS (quantity::bigint * unit_price_pesewas * commission_bps / 10000) STORED,
 net_pesewas BIGINT GENERATED ALWAYS AS (quantity::bigint * unit_price_pesewas - quantity::bigint * unit_price_pesewas * commission_bps / 10000) STORED,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(organization_id,request_id)
);
CREATE INDEX wifi_voucher_batch_draft_org_idx ON wifi_voucher_batch_drafts(organization_id,created_at DESC,id DESC);
CREATE FUNCTION public.lwc_refuse_voucher_draft_changes() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Voucher draft snapshots are immutable' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER wifi_voucher_draft_immutable BEFORE UPDATE OR DELETE ON wifi_voucher_batch_drafts
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_voucher_draft_changes();
ALTER TABLE wifi_voucher_batch_drafts ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_voucher_draft_read ON wifi_voucher_batch_drafts FOR SELECT USING (
 EXISTS(SELECT 1 FROM organizations o WHERE o.id=wifi_voucher_batch_drafts.organization_id
 AND o.kind IN ('partner','enterprise') AND o.status <> 'suspended')
);
REVOKE ALL ON TABLE wifi_voucher_batch_drafts FROM PUBLIC;
