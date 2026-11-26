-- Administrative rehearsal only: no sales, payouts, credentials or network access.
CREATE TABLE public.wifi_voucher_agents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 agent_code text NOT NULL CHECK(agent_code ~ '^[A-Z0-9][A-Z0-9-]{2,31}$'),
 display_label text NOT NULL CHECK(char_length(display_label) BETWEEN 3 AND 80 AND display_label !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,agent_code),
 UNIQUE(organization_id,id)
);
CREATE TABLE public.wifi_voucher_agent_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 agent_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES public.customers(id),
 request_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0),
 action text NOT NULL CHECK(action IN ('register','suspend','reinstate')),
 status text NOT NULL CHECK(status IN ('registered','suspended')),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,agent_id) REFERENCES public.wifi_voucher_agents(organization_id,id),
 UNIQUE(organization_id,request_id), UNIQUE(agent_id,version)
);
ALTER TABLE public.wifi_voucher_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wifi_voucher_agent_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wifi_voucher_agents,public.wifi_voucher_agent_events FROM PUBLIC;
CREATE TRIGGER wifi_voucher_agent_immutable BEFORE UPDATE OR DELETE ON public.wifi_voucher_agents
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_voucher_draft_changes();
CREATE TRIGGER wifi_voucher_agent_event_immutable BEFORE UPDATE OR DELETE ON public.wifi_voucher_agent_events
 FOR EACH ROW EXECUTE FUNCTION public.lwc_refuse_voucher_draft_changes();

-- Private helper runs only inside the restricted agent procedures.
CREATE FUNCTION public.lwc_authorize_agent_registry(p_session text,p_org uuid,p_write boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid; v_status text;
BEGIN
 IF p_session IS NULL OR p_session !~ '^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'Invalid session' USING ERRCODE='28000';
 END IF;
 SELECT s.customer_id INTO v_actor FROM public.customer_sessions s
 JOIN public.customers c ON c.id=s.customer_id
 JOIN public.customer_mfa m ON m.customer_id=c.id
 WHERE s.token_hash=p_session AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND (NOT p_write OR s.created_at>clock_timestamp()-interval '30 minutes')
 AND s.mfa_verified_at IS NOT NULL AND c.email_verified_at IS NOT NULL AND m.enabled_at IS NOT NULL
 FOR SHARE OF s,c,m;
 IF NOT FOUND THEN RAISE EXCEPTION 'Verified MFA session required' USING ERRCODE='28000'; END IF;
 IF p_write THEN
  SELECT o.status INTO v_status FROM public.organizations o WHERE o.id=p_org AND o.kind IN ('partner','enterprise') FOR UPDATE;
 ELSE
  SELECT o.status INTO v_status FROM public.organizations o WHERE o.id=p_org AND o.kind IN ('partner','enterprise') FOR SHARE;
 END IF;
 IF NOT FOUND OR v_status='suspended' THEN RAISE EXCEPTION 'Organization unavailable' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.platform_staff s WHERE s.customer_id=v_actor AND s.role='platform_admin' AND s.revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN
  PERFORM 1 FROM public.organization_memberships m WHERE m.organization_id=p_org AND m.customer_id=v_actor
   AND m.status='active' AND (m.role='partner_admin' OR (NOT p_write AND m.role='partner_viewer')) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Organization access required' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN v_actor;
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_authorize_agent_registry(text,uuid,boolean) FROM PUBLIC;

CREATE FUNCTION public.lwc_record_voucher_agent(p_session text,p_org uuid,p_request uuid,p_code text,p_label text,p_action text,p_expected integer)
RETURNS TABLE(agent_id uuid,agent_code text,display_label text,status text,version integer,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid; v_agent public.wifi_voucher_agents%ROWTYPE; v_event public.wifi_voucher_agent_events%ROWTYPE;
 v_status text; v_version integer;
BEGIN
 IF p_request IS NULL OR p_code IS NULL OR p_code !~ '^[A-Z0-9][A-Z0-9-]{2,31}$' OR
 p_action IS NULL OR p_action NOT IN ('register','suspend','reinstate') OR p_expected IS NULL OR p_expected<0 OR p_expected>2147483646 OR
 (p_action='register' AND (p_expected<>0 OR p_label IS NULL OR p_label<>btrim(p_label) OR char_length(p_label) NOT BETWEEN 3 AND 80 OR p_label ~ '[[:cntrl:]]' OR p_label ~* '(password|secret|token|api[[:space:]]*key)[[:space:]]*[:=]')) OR
 (p_action<>'register' AND (p_expected=0 OR p_label IS NOT NULL)) THEN
  RAISE EXCEPTION 'Invalid agent event' USING ERRCODE='22023';
 END IF;
 v_actor:=public.lwc_authorize_agent_registry(p_session,p_org,true);
 SELECT e.* INTO v_event FROM public.wifi_voucher_agent_events e WHERE e.organization_id=p_org AND e.request_id=p_request;
 IF FOUND THEN
  SELECT a.* INTO v_agent FROM public.wifi_voucher_agents a WHERE a.id=v_event.agent_id;
  IF v_event.actor_id<>v_actor OR v_agent.agent_code<>p_code OR v_event.action<>p_action OR v_event.version<>p_expected+1 OR
   (p_action='register' AND v_agent.display_label<>p_label) THEN
   RAISE EXCEPTION 'Request conflicts with existing event' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_agent.id,v_agent.agent_code,v_agent.display_label,v_event.status,v_event.version,true;
  RETURN;
 END IF;
 SELECT a.* INTO v_agent FROM public.wifi_voucher_agents a WHERE a.organization_id=p_org AND a.agent_code=p_code;
 IF p_action='register' THEN
  IF FOUND THEN RAISE EXCEPTION 'Agent code already registered' USING ERRCODE='23505'; END IF;
  INSERT INTO public.wifi_voucher_agents(organization_id,agent_code,display_label) VALUES(p_org,p_code,p_label) RETURNING * INTO v_agent;
  v_status:='registered'; v_version:=1;
 ELSE
  IF NOT FOUND THEN RAISE EXCEPTION 'Agent unavailable' USING ERRCODE='42501'; END IF;
  SELECT e.* INTO v_event FROM public.wifi_voucher_agent_events e WHERE e.agent_id=v_agent.id ORDER BY e.version DESC LIMIT 1;
  IF NOT FOUND OR v_event.version<>p_expected OR
   (p_action='suspend' AND v_event.status<>'registered') OR
   (p_action='reinstate' AND v_event.status<>'suspended') THEN
   RAISE EXCEPTION 'Agent state or version changed' USING ERRCODE='23505';
  END IF;
  v_status:=CASE WHEN p_action='suspend' THEN 'suspended' ELSE 'registered' END;
  v_version:=p_expected+1;
 END IF;
 INSERT INTO public.wifi_voucher_agent_events(organization_id,agent_id,actor_id,request_id,version,action,status)
 VALUES(p_org,v_agent.id,v_actor,p_request,v_version,p_action,v_status);
 INSERT INTO public.audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata)
 VALUES(v_actor,p_org,'console.voucher.agent.'||p_action,'wifi_voucher_agent',v_agent.id,
 jsonb_build_object('developmentOnly',true,'version',v_version));
 RETURN QUERY SELECT v_agent.id,v_agent.agent_code,v_agent.display_label,v_status,v_version,false;
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_record_voucher_agent(text,uuid,uuid,text,text,text,integer) FROM PUBLIC;

CREATE FUNCTION public.lwc_list_voucher_agents(p_session text,p_org uuid)
RETURNS TABLE(agent_id uuid,agent_code text,display_label text,status text,version integer,created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.lwc_authorize_agent_registry(p_session,p_org,false);
 RETURN QUERY SELECT a.id,a.agent_code,a.display_label,e.status,e.version,a.created_at
 FROM public.wifi_voucher_agents a JOIN LATERAL
 (SELECT ev.status,ev.version FROM public.wifi_voucher_agent_events ev WHERE ev.agent_id=a.id ORDER BY ev.version DESC LIMIT 1) e ON true
 WHERE a.organization_id=p_org ORDER BY a.created_at DESC,a.id DESC LIMIT 50;
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_list_voucher_agents(text,uuid) FROM PUBLIC;
