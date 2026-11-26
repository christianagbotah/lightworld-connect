-- Development rehearsal only: counts, no codes, payments or dispatch.
CREATE TABLE public.wifi_voucher_stock_allocations(
 id uuid PRIMARY KEY,
 organization_id uuid NOT NULL,
 draft_id uuid NOT NULL,
 agent_id uuid NOT NULL,
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,draft_id) REFERENCES public.wifi_voucher_batch_drafts(organization_id,id),
 FOREIGN KEY(organization_id,agent_id) REFERENCES public.wifi_voucher_agents(organization_id,id),
 UNIQUE(organization_id,draft_id,id)
);
CREATE TABLE public.wifi_voucher_stock_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 draft_id uuid NOT NULL,
 allocation_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES public.customers(id),
 request_id uuid NOT NULL,
 version integer NOT NULL CHECK(version BETWEEN 1 AND 4000),
 action text NOT NULL CHECK(action IN ('reserve','release','mark_uncertain','confirm_delivery','retire')),
 state text NOT NULL CHECK(state IN ('reserved','released','uncertain','delivered','retired')),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,draft_id,allocation_id) REFERENCES public.wifi_voucher_stock_allocations(organization_id,draft_id,id),
 UNIQUE(organization_id,request_id), UNIQUE(draft_id,version),
 CHECK((action='reserve' AND state='reserved') OR (action='release' AND state='released')
 OR (action='mark_uncertain' AND state='uncertain') OR (action='confirm_delivery' AND state='delivered')
 OR (action='retire' AND state='retired'))
);
CREATE INDEX wifi_voucher_stock_latest ON public.wifi_voucher_stock_events(allocation_id,version DESC);
ALTER TABLE public.wifi_voucher_stock_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wifi_voucher_stock_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wifi_voucher_stock_allocations,public.wifi_voucher_stock_events FROM PUBLIC;
CREATE TRIGGER wifi_voucher_stock_allocation_immutable BEFORE UPDATE OR DELETE ON public.wifi_voucher_stock_allocations
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_voucher_draft_changes();
CREATE TRIGGER wifi_voucher_stock_event_immutable BEFORE UPDATE OR DELETE ON public.wifi_voucher_stock_events
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_voucher_draft_changes();

CREATE FUNCTION public.lwc_record_voucher_stock(
 p_session text,p_org uuid,p_draft uuid,p_allocation uuid,p_request uuid,
 p_action text,p_expected integer,p_agent uuid,p_quantity integer)
RETURNS TABLE(event_id uuid,allocation_id uuid,state text,version integer,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid;v_limit integer;v_version integer;v_count integer;v_committed bigint;
 v_allocation public.wifi_voucher_stock_allocations%ROWTYPE;
 v_event public.wifi_voucher_stock_events%ROWTYPE;v_state text;
BEGIN
 IF p_org IS NULL OR p_draft IS NULL OR p_allocation IS NULL OR p_request IS NULL OR
 p_action IS NULL OR p_action NOT IN ('reserve','release','mark_uncertain','confirm_delivery','retire') OR
 p_expected IS NULL OR p_expected NOT BETWEEN 0 AND 3999 OR
 (p_action='reserve' AND (p_agent IS NULL OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 1000)) OR
 (p_action<>'reserve' AND (p_agent IS NOT NULL OR p_quantity IS NOT NULL)) THEN
  RAISE EXCEPTION 'Invalid stock event' USING ERRCODE='22023';END IF;
 -- Shared organization-first lock serializes agent, review and allocation changes.
 v_actor:=public.lwc_authorize_agent_registry(p_session,p_org,true);
 SELECT d.quantity INTO v_limit FROM public.wifi_voucher_batch_drafts d WHERE d.organization_id=p_org AND d.id=p_draft;
 IF NOT FOUND THEN RAISE EXCEPTION 'Batch unavailable' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.wifi_voucher_draft_reviews r WHERE r.draft_id=p_draft AND r.version=2 AND r.state='approved') THEN
  RAISE EXCEPTION 'Approved rehearsal required' USING ERRCODE='23505';END IF;
 SELECT e.* INTO v_event FROM public.wifi_voucher_stock_events e WHERE e.organization_id=p_org AND e.request_id=p_request;
 IF FOUND THEN
  SELECT a.* INTO v_allocation FROM public.wifi_voucher_stock_allocations a WHERE a.id=v_event.allocation_id;
  IF v_event.actor_id<>v_actor OR v_event.draft_id<>p_draft OR v_event.allocation_id<>p_allocation OR
   v_event.action<>p_action OR v_event.version<>p_expected+1 OR
   (p_action='reserve' AND (v_allocation.agent_id<>p_agent OR v_allocation.quantity<>p_quantity)) THEN
   RAISE EXCEPTION 'Stock request conflict' USING ERRCODE='23505';END IF;
  RETURN QUERY SELECT v_event.id,v_event.allocation_id,v_event.state,v_event.version,true;RETURN;
 END IF;
 SELECT coalesce(max(e.version),0) INTO v_version FROM public.wifi_voucher_stock_events e WHERE e.draft_id=p_draft;
 IF v_version<>p_expected THEN RAISE EXCEPTION 'Stock version changed' USING ERRCODE='23505';END IF;
 IF p_action='reserve' THEN
  IF NOT EXISTS(SELECT 1 FROM public.wifi_voucher_agents a JOIN LATERAL
   (SELECT e.status FROM public.wifi_voucher_agent_events e WHERE e.agent_id=a.id ORDER BY e.version DESC LIMIT 1) latest ON true
   WHERE a.id=p_agent AND a.organization_id=p_org AND latest.status='registered') THEN
   RAISE EXCEPTION 'Registered organization agent required' USING ERRCODE='42501';END IF;
  SELECT count(*)::integer,coalesce(sum(a.quantity) FILTER(WHERE latest.state<>'released'),0)
  INTO v_count,v_committed FROM public.wifi_voucher_stock_allocations a JOIN LATERAL
   (SELECT e.state FROM public.wifi_voucher_stock_events e WHERE e.allocation_id=a.id ORDER BY e.version DESC LIMIT 1) latest ON true
   WHERE a.draft_id=p_draft;
  IF v_count>=1000 OR v_committed+p_quantity>v_limit THEN RAISE EXCEPTION 'Stock capacity exceeded' USING ERRCODE='23505';END IF;
  INSERT INTO public.wifi_voucher_stock_allocations(id,organization_id,draft_id,agent_id,quantity) VALUES(p_allocation,p_org,p_draft,p_agent,p_quantity);
  v_state:='reserved';
 ELSE
  SELECT e.state INTO v_state FROM public.wifi_voucher_stock_events e
   WHERE e.organization_id=p_org AND e.draft_id=p_draft AND e.allocation_id=p_allocation ORDER BY e.version DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Allocation unavailable' USING ERRCODE='42501';END IF;
  IF p_action='release' AND v_state='reserved' THEN v_state:='released';
  ELSIF p_action='mark_uncertain' AND v_state='reserved' THEN v_state:='uncertain';
  ELSIF p_action='confirm_delivery' AND v_state IN ('reserved','uncertain') THEN v_state:='delivered';
  ELSIF p_action='retire' AND v_state IN ('uncertain','delivered') THEN v_state:='retired';
  ELSE RAISE EXCEPTION 'Stock transition not permitted' USING ERRCODE='23505';END IF;
 END IF;
 INSERT INTO public.wifi_voucher_stock_events(organization_id,draft_id,allocation_id,actor_id,request_id,version,action,state)
 VALUES(p_org,p_draft,p_allocation,v_actor,p_request,v_version+1,p_action,v_state) RETURNING * INTO v_event;
 INSERT INTO public.audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata)
 VALUES(v_actor,p_org,'console.voucher.stock.'||p_action,'wifi_voucher_stock_allocation',p_allocation,
 jsonb_build_object('developmentOnly',true,'deliveryPerformed',false,'version',v_event.version));
 RETURN QUERY SELECT v_event.id,v_event.allocation_id,v_event.state,v_event.version,false;
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_record_voucher_stock(text,uuid,uuid,uuid,uuid,text,integer,uuid,integer) FROM PUBLIC;

CREATE FUNCTION public.lwc_get_voucher_stock(p_session text,p_org uuid,p_draft uuid)
RETURNS TABLE(approved_quantity integer,version integer,available bigint,reserved bigint,uncertain bigint,delivered bigint,released bigint,retired bigint,allocation_count integer,allocations jsonb,eligible_agents jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_quantity integer; v_version integer;v_reserved bigint;v_uncertain bigint;v_delivered bigint;v_released bigint;v_retired bigint;
BEGIN
 PERFORM public.lwc_authorize_agent_registry(p_session,p_org,false);
 SELECT d.quantity INTO v_quantity FROM public.wifi_voucher_batch_drafts d WHERE d.organization_id=p_org AND d.id=p_draft;
 IF NOT FOUND THEN RAISE EXCEPTION 'Batch unavailable' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.wifi_voucher_draft_reviews r WHERE r.draft_id=p_draft AND r.version=2 AND r.state='approved') THEN
  RAISE EXCEPTION 'Approved rehearsal required' USING ERRCODE='23505';END IF;
 SELECT coalesce(max(e.version),0) INTO v_version FROM public.wifi_voucher_stock_events e WHERE e.draft_id=p_draft;
 SELECT coalesce(sum(a.quantity) FILTER(WHERE latest.state='reserved'),0),
 coalesce(sum(a.quantity) FILTER(WHERE latest.state='uncertain'),0),
 coalesce(sum(a.quantity) FILTER(WHERE latest.state='delivered'),0),
 coalesce(sum(a.quantity) FILTER(WHERE latest.state='released'),0),
 coalesce(sum(a.quantity) FILTER(WHERE latest.state='retired'),0)
 INTO v_reserved,v_uncertain,v_delivered,v_released,v_retired
 FROM public.wifi_voucher_stock_allocations a JOIN LATERAL
 (SELECT e.state FROM public.wifi_voucher_stock_events e WHERE e.allocation_id=a.id ORDER BY e.version DESC LIMIT 1) latest ON true
 WHERE a.draft_id=p_draft;
 RETURN QUERY SELECT v_quantity,v_version,v_quantity-v_reserved-v_uncertain-v_delivered-v_retired,v_reserved,v_uncertain,v_delivered,v_released,v_retired,
 (SELECT count(*)::integer FROM public.wifi_voucher_stock_allocations a WHERE a.organization_id=p_org AND a.draft_id=p_draft),
 (SELECT coalesce(jsonb_agg(to_jsonb(item) ORDER BY item."latestVersion" DESC),'[]'::jsonb) FROM
   (SELECT a.id,a.quantity,g.agent_code AS "agentCode",g.display_label AS "agentLabel",latest.state,latest.version AS "latestVersion"
    FROM public.wifi_voucher_stock_allocations a
    JOIN public.wifi_voucher_agents g ON g.id=a.agent_id AND g.organization_id=a.organization_id
    JOIN LATERAL (SELECT e.state,e.version FROM public.wifi_voucher_stock_events e WHERE e.allocation_id=a.id ORDER BY e.version DESC LIMIT 1) latest ON true
    WHERE a.organization_id=p_org AND a.draft_id=p_draft ORDER BY latest.version DESC LIMIT 50) item),
 (SELECT coalesce(jsonb_agg(to_jsonb(item) ORDER BY item.code,item.id),'[]'::jsonb) FROM
   (SELECT a.id,a.agent_code AS code,a.display_label AS label FROM public.wifi_voucher_agents a
    JOIN LATERAL (SELECT e.status FROM public.wifi_voucher_agent_events e WHERE e.agent_id=a.id ORDER BY e.version DESC LIMIT 1) latest ON true
    WHERE a.organization_id=p_org AND latest.status='registered' ORDER BY a.agent_code,a.id LIMIT 50) item);
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_get_voucher_stock(text,uuid,uuid) FROM PUBLIC;
