-- Synthetic receipt-wide accounting only. No live gateways, entitlements or runtime grants.
ALTER TABLE public.wifi_voucher_fixture_receipts ADD CONSTRAINT wifi_fixture_receipt_org_unique UNIQUE(organization_id,id);
CREATE TABLE public.wifi_voucher_fixture_usage_sessions(
 id uuid PRIMARY KEY,
 organization_id uuid NOT NULL,
 receipt_id uuid NOT NULL,
 fixture_nas_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organization_id,receipt_id) REFERENCES public.wifi_voucher_fixture_receipts(organization_id,id),
 UNIQUE(organization_id,receipt_id,id)
);
CREATE TABLE public.wifi_voucher_fixture_usage_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 receipt_id uuid NOT NULL,
 session_id uuid NOT NULL,
 operator_id uuid NOT NULL REFERENCES public.customers(id),
 request_id uuid NOT NULL,
 sequence integer NOT NULL CHECK(sequence>=0),
 kind text NOT NULL CHECK(kind IN ('start','interim','stop')),
 input_bytes bigint NOT NULL CHECK(input_bytes>=0),
 output_bytes bigint NOT NULL CHECK(output_bytes>=0),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organization_id,receipt_id,session_id) REFERENCES public.wifi_voucher_fixture_usage_sessions(organization_id,receipt_id,id),
 UNIQUE(organization_id,request_id), UNIQUE(session_id,sequence),
 CHECK((kind='start' AND sequence=0 AND input_bytes=0 AND output_bytes=0) OR (kind<>'start' AND sequence>0))
);
CREATE INDEX wifi_fixture_usage_latest ON public.wifi_voucher_fixture_usage_events(session_id,sequence DESC);
CREATE INDEX wifi_fixture_usage_receipt ON public.wifi_voucher_fixture_usage_sessions(organization_id,receipt_id);
ALTER TABLE public.wifi_voucher_fixture_usage_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wifi_voucher_fixture_usage_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wifi_voucher_fixture_usage_sessions,public.wifi_voucher_fixture_usage_events FROM PUBLIC;
CREATE TRIGGER wifi_fixture_usage_session_immutable BEFORE UPDATE OR DELETE ON public.wifi_voucher_fixture_usage_sessions
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_voucher_draft_changes();
CREATE TRIGGER wifi_fixture_usage_event_immutable BEFORE UPDATE OR DELETE ON public.wifi_voucher_fixture_usage_events
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_voucher_draft_changes();

-- Private projection; callers must first authorize and lock the organization.
CREATE FUNCTION public.lwc_fixture_usage_totals(p_org uuid,p_receipt uuid)
RETURNS TABLE(used_bytes numeric,session_count integer,active_session_ids uuid[])
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(sum(e.input_bytes::numeric+e.output_bytes::numeric),0),
 count(*)::integer,coalesce(array_agg(s.id ORDER BY s.id) FILTER(WHERE e.kind<>'stop'),ARRAY[]::uuid[])
 FROM public.wifi_voucher_fixture_usage_sessions s
 JOIN LATERAL (SELECT x.kind,x.input_bytes,x.output_bytes FROM public.wifi_voucher_fixture_usage_events x
 WHERE x.session_id=s.id ORDER BY x.sequence DESC LIMIT 1) e ON true
 WHERE s.organization_id=p_org AND s.receipt_id=p_receipt
$$;
REVOKE ALL ON FUNCTION public.lwc_fixture_usage_totals(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION public.lwc_record_fixture_usage(
 p_session_hash text,p_org uuid,p_receipt uuid,p_usage_session uuid,p_nas uuid,p_request uuid,
 p_sequence integer,p_kind text,p_input bigint,p_output bigint)
RETURNS TABLE(outcome text,event_id uuid,replayed boolean,development_only boolean,network_activated boolean,quota_enforced boolean,billed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid;v_fixture public.wifi_voucher_redemption_fixtures%ROWTYPE;
 v_session public.wifi_voucher_fixture_usage_sessions%ROWTYPE;
 v_event public.wifi_voucher_fixture_usage_events%ROWTYPE;v_total numeric;v_count integer;
BEGIN
 IF p_org IS NULL OR p_receipt IS NULL OR p_usage_session IS NULL OR p_nas IS NULL OR p_request IS NULL OR
 p_sequence IS NULL OR p_sequence<0 OR p_kind IS NULL OR p_kind NOT IN ('start','interim','stop') OR
 p_input IS NULL OR p_output IS NULL OR p_input<0 OR p_output<0 OR
 (p_kind='start' AND (p_sequence<>0 OR p_input<>0 OR p_output<>0)) OR
 (p_kind<>'start' AND p_sequence=0) THEN RAISE EXCEPTION 'Invalid fixture accounting event' USING ERRCODE='22023';END IF;
 v_actor:=public.lwc_authorize_agent_registry(p_session_hash,p_org,true);
 SELECT f.* INTO v_fixture FROM public.wifi_voucher_fixture_receipts r
 JOIN public.wifi_voucher_redemption_fixtures f ON f.id=r.fixture_id AND f.organization_id=r.organization_id
 WHERE r.organization_id=p_org AND r.id=p_receipt FOR UPDATE OF f;
 IF NOT FOUND OR v_fixture.fixture_nas_id<>p_nas THEN
  RAISE EXCEPTION 'Fixture receipt unavailable' USING ERRCODE='42501';END IF;
 SELECT e.* INTO v_event FROM public.wifi_voucher_fixture_usage_events e
 WHERE e.organization_id=p_org AND e.request_id=p_request;
 IF FOUND THEN
  IF v_event.operator_id<>v_actor OR v_event.receipt_id<>p_receipt OR v_event.session_id<>p_usage_session
   OR v_event.sequence<>p_sequence OR v_event.kind<>p_kind OR v_event.input_bytes<>p_input OR v_event.output_bytes<>p_output THEN
   RAISE EXCEPTION 'Fixture accounting request conflict' USING ERRCODE='23505';END IF;
  RETURN QUERY SELECT 'replayed_fixture'::text,v_event.id,true,true,false,false,false;RETURN;
 END IF;
 SELECT s.* INTO v_session FROM public.wifi_voucher_fixture_usage_sessions s
 WHERE s.id=p_usage_session AND s.organization_id=p_org AND s.receipt_id=p_receipt;
 IF NOT FOUND THEN
  IF p_kind<>'start' THEN RETURN QUERY SELECT 'review_fixture'::text,NULL::uuid,false,true,false,false,false;RETURN;END IF;
  SELECT t.used_bytes,t.session_count INTO v_total,v_count FROM public.lwc_fixture_usage_totals(p_org,p_receipt) t;
  IF clock_timestamp()>=v_fixture.expires_at OR clock_timestamp()<v_fixture.issued_at
   OR NOT v_fixture.simulated_payment_verified OR NOT v_fixture.simulated_site_approved
   OR NOT v_fixture.simulated_nas_approved OR NOT v_fixture.simulated_agent_registered
   OR EXISTS(SELECT 1 FROM public.wifi_voucher_fixture_revocations x WHERE x.fixture_id=v_fixture.id)
   OR v_total>=v_fixture.allowance_mib::numeric*1048576 OR v_count>=1000 THEN
   RETURN QUERY SELECT 'denied_fixture'::text,NULL::uuid,false,true,false,false,false;RETURN;END IF;
  INSERT INTO public.wifi_voucher_fixture_usage_sessions(id,organization_id,receipt_id,fixture_nas_id)
  VALUES(p_usage_session,p_org,p_receipt,p_nas);
 ELSE
  SELECT e.* INTO v_event FROM public.wifi_voucher_fixture_usage_events e WHERE e.session_id=p_usage_session ORDER BY e.sequence DESC LIMIT 1;
  IF NOT FOUND OR v_session.fixture_nas_id<>p_nas OR p_kind='start' OR v_event.kind='stop'
   OR p_sequence<=v_event.sequence OR p_input<v_event.input_bytes OR p_output<v_event.output_bytes THEN
   RETURN QUERY SELECT 'review_fixture'::text,NULL::uuid,false,true,false,false,false;RETURN;END IF;
 END IF;
 -- Bound synthetic history; do not discard cumulative totals or silently reset.
 IF (SELECT count(*) FROM public.wifi_voucher_fixture_usage_events e WHERE e.organization_id=p_org AND e.receipt_id=p_receipt)>=10000 THEN
  RAISE EXCEPTION 'Fixture accounting history limit reached' USING ERRCODE='23514';END IF;
 INSERT INTO public.wifi_voucher_fixture_usage_events(organization_id,receipt_id,session_id,operator_id,request_id,sequence,kind,input_bytes,output_bytes)
 VALUES(p_org,p_receipt,p_usage_session,v_actor,p_request,p_sequence,p_kind,p_input,p_output) RETURNING * INTO v_event;
 RETURN QUERY SELECT 'applied_fixture'::text,v_event.id,false,true,false,false,false;
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_record_fixture_usage(text,uuid,uuid,uuid,uuid,uuid,integer,text,bigint,bigint) FROM PUBLIC;

CREATE FUNCTION public.lwc_get_fixture_quota(p_session_hash text,p_org uuid,p_receipt uuid)
RETURNS TABLE(quota_bytes numeric,used_bytes numeric,remaining_bytes numeric,overage_bytes numeric,
 expired boolean,exhausted boolean,revoked boolean,review_disconnect_session_ids uuid[],
 development_only boolean,network_activated boolean,quota_enforced boolean,billed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_fixture public.wifi_voucher_redemption_fixtures%ROWTYPE;v_used numeric;v_quota numeric;
 v_active uuid[];v_expired boolean;v_revoked boolean;
BEGIN
 PERFORM public.lwc_authorize_agent_registry(p_session_hash,p_org,false);
 SELECT f.* INTO v_fixture FROM public.wifi_voucher_fixture_receipts r
 JOIN public.wifi_voucher_redemption_fixtures f ON f.id=r.fixture_id AND f.organization_id=r.organization_id
 WHERE r.organization_id=p_org AND r.id=p_receipt;
 IF NOT FOUND THEN RAISE EXCEPTION 'Fixture receipt unavailable' USING ERRCODE='42501';END IF;
 SELECT t.used_bytes,t.active_session_ids INTO v_used,v_active FROM public.lwc_fixture_usage_totals(p_org,p_receipt) t;
 v_quota:=v_fixture.allowance_mib::numeric*1048576;
 v_expired:=clock_timestamp()>=v_fixture.expires_at;
 v_revoked:=EXISTS(SELECT 1 FROM public.wifi_voucher_fixture_revocations x WHERE x.fixture_id=v_fixture.id);
 RETURN QUERY SELECT v_quota,v_used,greatest(v_quota-v_used,0),greatest(v_used-v_quota,0),
 v_expired,v_used>=v_quota,v_revoked,
 CASE WHEN v_expired OR v_used>=v_quota OR v_revoked THEN v_active ELSE ARRAY[]::uuid[] END,true,false,false,false;
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_get_fixture_quota(text,uuid,uuid) FROM PUBLIC;
