-- Only creates immutable development estimates. No issuance, payment or access.
-- EXECUTE must be explicitly granted to an independent restricted login.
CREATE FUNCTION public.lwc_create_voucher_draft(
 p_session_hash text,p_org uuid,p_request uuid,p_quantity integer,
 p_price integer,p_allowance integer,p_validity integer,p_commission integer
) RETURNS TABLE(draft_id uuid,created boolean,gross_pesewas bigint,commission_pesewas bigint,net_pesewas bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_actor uuid;
 v_org_status text;
 v_existing public.wifi_voucher_batch_drafts%ROWTYPE;
BEGIN
 IF p_session_hash IS NULL OR p_session_hash !~ '^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'Invalid session' USING ERRCODE='28000';
 END IF;
 IF p_org IS NULL OR p_request IS NULL OR p_quantity IS NULL OR p_price IS NULL OR
 p_allowance IS NULL OR p_validity IS NULL OR p_commission IS NULL OR
 p_quantity NOT BETWEEN 1 AND 1000 OR p_price NOT BETWEEN 1 AND 1000000 OR
 p_allowance NOT BETWEEN 1 AND 1048576 OR p_validity NOT BETWEEN 1 AND 43200 OR
 p_commission NOT BETWEEN 0 AND 10000 THEN
  RAISE EXCEPTION 'Invalid draft parameters' USING ERRCODE='22023';
 END IF;
 SELECT s.customer_id INTO v_actor
 FROM public.customer_sessions s
 JOIN public.customers c ON c.id=s.customer_id
 JOIN public.customer_mfa m ON m.customer_id=c.id
 WHERE s.token_hash=p_session_hash AND s.revoked_at IS NULL
 AND s.expires_at>clock_timestamp() AND s.created_at>clock_timestamp()-interval '30 minutes'
 AND s.mfa_verified_at IS NOT NULL AND c.email_verified_at IS NOT NULL AND m.enabled_at IS NOT NULL
 FOR SHARE OF s,c,m;
 IF NOT FOUND THEN RAISE EXCEPTION 'Recent verified MFA session required' USING ERRCODE='28000'; END IF;
 -- Serialize drafts and changes to organization status/membership.
 SELECT o.status INTO v_org_status FROM public.organizations o
 WHERE o.id=p_org AND o.kind IN ('partner','enterprise') FOR UPDATE;
 IF NOT FOUND OR v_org_status='suspended' THEN
  RAISE EXCEPTION 'Organization unavailable' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.platform_staff s WHERE s.customer_id=v_actor
 AND s.role='platform_admin' AND s.revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN
  PERFORM 1 FROM public.organization_memberships m WHERE m.organization_id=p_org
  AND m.customer_id=v_actor AND m.role='partner_admin' AND m.status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Organization administration required' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT d.* INTO v_existing FROM public.wifi_voucher_batch_drafts d
 WHERE d.organization_id=p_org AND d.request_id=p_request;
 IF FOUND THEN
  IF v_existing.actor_id<>v_actor OR v_existing.quantity<>p_quantity OR
   v_existing.unit_price_pesewas<>p_price OR v_existing.allowance_mib<>p_allowance OR
   v_existing.validity_minutes<>p_validity OR v_existing.commission_bps<>p_commission THEN
   RAISE EXCEPTION 'Request conflicts with existing draft' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.id,false,v_existing.gross_pesewas,v_existing.commission_pesewas,v_existing.net_pesewas;
  RETURN;
 END IF;
 INSERT INTO public.wifi_voucher_batch_drafts(organization_id,actor_id,request_id,quantity,unit_price_pesewas,allowance_mib,validity_minutes,commission_bps)
 VALUES(p_org,v_actor,p_request,p_quantity,p_price,p_allowance,p_validity,p_commission)
 RETURNING * INTO v_existing;
 INSERT INTO public.audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata)
 VALUES(v_actor,p_org,'console.voucher.draft.create','wifi_voucher_batch_draft',v_existing.id,
 jsonb_build_object('developmentOnly',true,'quantity',p_quantity));
 RETURN QUERY SELECT v_existing.id,true,v_existing.gross_pesewas,v_existing.commission_pesewas,v_existing.net_pesewas;
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_create_voucher_draft(text,uuid,uuid,integer,integer,integer,integer,integer) FROM PUBLIC;
