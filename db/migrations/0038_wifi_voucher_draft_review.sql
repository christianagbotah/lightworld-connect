-- Rehearsal only; approved does NOT authorize issuance or access.
ALTER TABLE public.wifi_voucher_batch_drafts ADD CONSTRAINT wifi_voucher_draft_org_id_unique UNIQUE(organization_id,id);
CREATE TABLE public.wifi_voucher_draft_reviews(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 draft_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES public.customers(id),
 request_id uuid NOT NULL,
 version integer NOT NULL CHECK(version BETWEEN 1 AND 2),
 action text NOT NULL CHECK(action IN ('submit','approve','reject','cancel')),
 state text NOT NULL CHECK(state IN ('submitted','approved','rejected','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,draft_id) REFERENCES public.wifi_voucher_batch_drafts(organization_id,id),
 UNIQUE(organization_id,request_id),UNIQUE(draft_id,version),
 CHECK((action='submit' AND state='submitted' AND version=1)
 OR (action='approve' AND state='approved' AND version=2)
 OR (action='reject' AND state='rejected' AND version=2)
 OR (action='cancel' AND state='cancelled'))
);
ALTER TABLE public.wifi_voucher_draft_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wifi_voucher_draft_reviews FROM PUBLIC;
CREATE TRIGGER wifi_voucher_draft_review_immutable BEFORE UPDATE OR DELETE ON public.wifi_voucher_draft_reviews
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_voucher_draft_changes();

CREATE FUNCTION public.lwc_record_voucher_review(p_session text,p_org uuid,p_draft uuid,p_request uuid,p_action text,p_expected integer)
RETURNS TABLE(review_id uuid,draft_id uuid,state text,version integer,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid; v_draft public.wifi_voucher_batch_drafts%ROWTYPE;
 v_event public.wifi_voucher_draft_reviews%ROWTYPE; v_state text; v_version integer;
 v_platform boolean;
BEGIN
 IF p_org IS NULL OR p_draft IS NULL OR p_request IS NULL OR p_action IS NULL OR
 p_action NOT IN ('submit','approve','reject','cancel') OR p_expected IS NULL OR p_expected NOT BETWEEN 0 AND 1 THEN
 RAISE EXCEPTION 'Invalid review request' USING ERRCODE='22023'; END IF;
 -- Existing private helper locks session/customer/MFA, organization, staff or membership.
 v_actor:=public.lwc_authorize_agent_registry(p_session,p_org,true);
 SELECT d.* INTO v_draft FROM public.wifi_voucher_batch_drafts d WHERE d.organization_id=p_org AND d.id=p_draft;
 IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable' USING ERRCODE='42501'; END IF;
 IF p_action IN ('submit','cancel') THEN
  IF v_actor<>v_draft.actor_id THEN RAISE EXCEPTION 'Draft maker required' USING ERRCODE='42501'; END IF;
 ELSE
  SELECT true INTO v_platform FROM public.platform_staff s WHERE s.customer_id=v_actor AND s.role='platform_admin' AND s.revoked_at IS NULL FOR SHARE;
  IF v_actor=v_draft.actor_id OR v_platform IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'Independent platform review required' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT r.* INTO v_event FROM public.wifi_voucher_draft_reviews r WHERE r.organization_id=p_org AND r.request_id=p_request;
 IF FOUND THEN
  IF v_event.actor_id<>v_actor OR v_event.draft_id<>p_draft OR v_event.action<>p_action OR v_event.version<>p_expected+1 THEN
   RAISE EXCEPTION 'Review request conflict' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT v_event.id,v_event.draft_id,v_event.state,v_event.version,true; RETURN;
 END IF;
 SELECT r.* INTO v_event FROM public.wifi_voucher_draft_reviews r WHERE r.draft_id=p_draft ORDER BY r.version DESC LIMIT 1;
 IF FOUND THEN v_state:=v_event.state;v_version:=v_event.version;
 ELSE v_state:='draft';v_version:=0;END IF;
 IF v_version<>p_expected THEN RAISE EXCEPTION 'Review version changed' USING ERRCODE='23505';END IF;
 IF p_action='submit' AND v_state='draft' THEN v_state:='submitted';
 ELSIF p_action='cancel' AND v_state IN ('draft','submitted') THEN v_state:='cancelled';
 ELSIF p_action='approve' AND v_state='submitted' THEN v_state:='approved';
 ELSIF p_action='reject' AND v_state='submitted' THEN v_state:='rejected';
 ELSE RAISE EXCEPTION 'Review transition not permitted' USING ERRCODE='23505';END IF;
 INSERT INTO public.wifi_voucher_draft_reviews(organization_id,draft_id,actor_id,request_id,version,action,state)
 VALUES(p_org,p_draft,v_actor,p_request,v_version+1,p_action,v_state) RETURNING * INTO v_event;
 INSERT INTO public.audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata)
 VALUES(v_actor,p_org,'console.voucher.review.'||p_action,'wifi_voucher_batch_draft',p_draft,
 jsonb_build_object('developmentOnly',true,'issuanceAuthorized',false,'version',v_event.version));
 RETURN QUERY SELECT v_event.id,v_event.draft_id,v_event.state,v_event.version,false;
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_record_voucher_review(text,uuid,uuid,uuid,text,integer) FROM PUBLIC;

CREATE FUNCTION public.lwc_get_voucher_review(p_session text,p_org uuid,p_draft uuid)
RETURNS TABLE(draft_id uuid,state text,version integer,can_submit boolean,can_review boolean,can_cancel boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid;v_draft public.wifi_voucher_batch_drafts%ROWTYPE;
 v_state text;v_version integer;v_platform boolean;v_recent boolean;v_manager boolean;
BEGIN
 v_actor:=public.lwc_authorize_agent_registry(p_session,p_org,false);
 SELECT d.* INTO v_draft FROM public.wifi_voucher_batch_drafts d WHERE d.organization_id=p_org AND d.id=p_draft;
 IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable' USING ERRCODE='42501';END IF;
 SELECT r.state,r.version INTO v_state,v_version FROM public.wifi_voucher_draft_reviews r
 WHERE r.draft_id=p_draft ORDER BY r.version DESC LIMIT 1;
 IF NOT FOUND THEN v_state:='draft';v_version:=0;END IF;
 SELECT EXISTS(SELECT 1 FROM public.platform_staff s WHERE s.customer_id=v_actor AND s.role='platform_admin' AND s.revoked_at IS NULL) INTO v_platform;
 SELECT v_platform OR EXISTS(SELECT 1 FROM public.organization_memberships m WHERE m.organization_id=p_org AND m.customer_id=v_actor AND m.role='partner_admin' AND m.status='active') INTO v_manager;
 SELECT EXISTS(SELECT 1 FROM public.customer_sessions s WHERE s.token_hash=p_session AND s.created_at>clock_timestamp()-interval '30 minutes') INTO v_recent;
 RETURN QUERY SELECT p_draft,v_state,v_version,
 v_recent AND v_manager AND v_actor=v_draft.actor_id AND v_state='draft',
 v_recent AND v_platform AND v_actor<>v_draft.actor_id AND v_state='submitted',
 v_recent AND v_manager AND v_actor=v_draft.actor_id AND v_state IN ('draft','submitted');
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_get_voucher_review(text,uuid,uuid) FROM PUBLIC;
