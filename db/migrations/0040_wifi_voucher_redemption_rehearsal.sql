-- Synthetic fixtures only. No real voucher codes, customer entitlements, payment or NAS credentials.
-- No runtime grants, API, seed job or production enablement. Fixtures are owner-seeded in disposable CI.
CREATE TABLE public.wifi_voucher_redemption_fixtures(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 fixture_site_id uuid NOT NULL,
 fixture_nas_id uuid NOT NULL,
 allowance_mib integer NOT NULL CHECK(allowance_mib BETWEEN 1 AND 1048576),
 issued_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 simulated_payment_verified boolean NOT NULL DEFAULT false,
 simulated_site_approved boolean NOT NULL DEFAULT false,
 simulated_nas_approved boolean NOT NULL DEFAULT false,
 simulated_agent_registered boolean NOT NULL DEFAULT false,
 UNIQUE(organization_id,id),
 CHECK(isfinite(issued_at) AND isfinite(expires_at) AND expires_at>issued_at
 AND expires_at-issued_at<=interval '30 days')
);
CREATE TABLE public.wifi_voucher_fixture_revocations(
 organization_id uuid NOT NULL,
 fixture_id uuid PRIMARY KEY,
 revoked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organization_id,fixture_id) REFERENCES public.wifi_voucher_redemption_fixtures(organization_id,id)
);
CREATE TABLE public.wifi_voucher_fixture_receipts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 fixture_id uuid NOT NULL UNIQUE,
 operator_id uuid NOT NULL REFERENCES public.customers(id),
 fixture_customer_id uuid NOT NULL,
 request_id uuid NOT NULL,
 redeemed_at timestamptz NOT NULL,
 UNIQUE(organization_id,request_id),
 FOREIGN KEY(organization_id,fixture_id) REFERENCES public.wifi_voucher_redemption_fixtures(organization_id,id)
);
ALTER TABLE public.wifi_voucher_redemption_fixtures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wifi_voucher_fixture_revocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wifi_voucher_fixture_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wifi_voucher_redemption_fixtures,public.wifi_voucher_fixture_revocations,public.wifi_voucher_fixture_receipts FROM PUBLIC;
CREATE TRIGGER wifi_voucher_redemption_fixture_immutable BEFORE UPDATE OR DELETE ON public.wifi_voucher_redemption_fixtures
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_voucher_draft_changes();
CREATE TRIGGER wifi_voucher_fixture_revocation_immutable BEFORE UPDATE OR DELETE ON public.wifi_voucher_fixture_revocations
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_voucher_draft_changes();
CREATE TRIGGER wifi_voucher_fixture_receipt_immutable BEFORE UPDATE OR DELETE ON public.wifi_voucher_fixture_receipts
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_voucher_draft_changes();

CREATE FUNCTION public.lwc_rehearse_fixture_redemption(
 p_session text,p_org uuid,p_fixture uuid,p_site uuid,p_nas uuid,
 p_fixture_customer uuid,p_request uuid,p_expected integer)
RETURNS TABLE(outcome text,receipt_id uuid,redeemed_at timestamptz,replayed boolean,development_only boolean,
 payment_verified boolean,entitlement_created boolean,network_activated boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid;v_fixture public.wifi_voucher_redemption_fixtures%ROWTYPE;
 v_receipt public.wifi_voucher_fixture_receipts%ROWTYPE;v_now timestamptz;
BEGIN
 IF p_org IS NULL OR p_fixture IS NULL OR p_site IS NULL OR p_nas IS NULL OR p_fixture_customer IS NULL OR
 p_request IS NULL OR p_expected IS DISTINCT FROM 0 THEN
  RAISE EXCEPTION 'Invalid fixture redemption request' USING ERRCODE='22023';END IF;
 -- Recent MFA administrator only, not a customer-facing redemption path.
 -- Authorization helper serializes all organization mutations.
 v_actor:=public.lwc_authorize_agent_registry(p_session,p_org,true);
 SELECT f.* INTO v_fixture FROM public.wifi_voucher_redemption_fixtures f
 WHERE f.organization_id=p_org AND f.id=p_fixture FOR UPDATE;
 IF NOT FOUND OR v_fixture.fixture_site_id<>p_site OR v_fixture.fixture_nas_id<>p_nas
 OR NOT v_fixture.simulated_payment_verified OR NOT v_fixture.simulated_site_approved
 OR NOT v_fixture.simulated_nas_approved OR NOT v_fixture.simulated_agent_registered
 OR EXISTS(SELECT 1 FROM public.wifi_voucher_fixture_revocations x WHERE x.fixture_id=p_fixture AND x.organization_id=p_org) THEN
  RETURN QUERY SELECT 'not_eligible'::text,NULL::uuid,NULL::timestamptz,false,true,false,false,false;RETURN;
 END IF;
 SELECT r.* INTO v_receipt FROM public.wifi_voucher_fixture_receipts r
 WHERE r.organization_id=p_org AND r.fixture_id=p_fixture;
 IF FOUND THEN
  IF v_receipt.operator_id=v_actor AND v_receipt.request_id=p_request AND v_receipt.fixture_customer_id=p_fixture_customer THEN
   RETURN QUERY SELECT 'replayed_fixture'::text,v_receipt.id,v_receipt.redeemed_at,true,true,false,false,false;RETURN;
  END IF;
  RETURN QUERY SELECT 'not_eligible'::text,NULL::uuid,NULL::timestamptz,false,true,false,false,false;RETURN;
 END IF;
 IF EXISTS(SELECT 1 FROM public.wifi_voucher_fixture_receipts r WHERE r.organization_id=p_org AND r.request_id=p_request) THEN
  RETURN QUERY SELECT 'not_eligible'::text,NULL::uuid,NULL::timestamptz,false,true,false,false,false;RETURN;
 END IF;
 -- Evaluate the trusted database clock AFTER obtaining locks. No caller-supplied time.
 v_now:=clock_timestamp();
 IF v_now<v_fixture.issued_at OR v_now>=v_fixture.expires_at THEN
  RETURN QUERY SELECT 'not_eligible'::text,NULL::uuid,NULL::timestamptz,false,true,false,false,false;RETURN;
 END IF;
 INSERT INTO public.wifi_voucher_fixture_receipts(organization_id,fixture_id,operator_id,fixture_customer_id,request_id,redeemed_at)
 VALUES(p_org,p_fixture,v_actor,p_fixture_customer,p_request,v_now) RETURNING * INTO v_receipt;
 INSERT INTO public.audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata)
 VALUES(v_actor,p_org,'console.voucher.fixture.redemption','wifi_voucher_redemption_fixture',p_fixture,
 jsonb_build_object('developmentOnly',true,'paymentVerified',false,'entitlementCreated',false,'networkActivated',false));
 RETURN QUERY SELECT 'eligible_fixture'::text,v_receipt.id,v_receipt.redeemed_at,false,true,false,false,false;
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_rehearse_fixture_redemption(text,uuid,uuid,uuid,uuid,uuid,uuid,integer) FROM PUBLIC;
