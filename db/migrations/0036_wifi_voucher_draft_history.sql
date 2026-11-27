-- Read-only, bounded display of development estimates. No sensitive IDs or codes.
CREATE FUNCTION public.lwc_list_voucher_drafts(p_session_hash text,p_org uuid)
RETURNS TABLE(draft_id uuid,quantity integer,unit_price_pesewas integer,allowance_mib integer,
 validity_minutes integer,commission_bps integer,gross_pesewas bigint,commission_pesewas bigint,
 net_pesewas bigint,created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid; v_org_status text;
BEGIN
 IF p_session_hash IS NULL OR p_session_hash !~ '^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'Invalid session' USING ERRCODE='28000';
 END IF;
 SELECT s.customer_id INTO v_actor FROM public.customer_sessions s
 JOIN public.customers c ON c.id=s.customer_id
 JOIN public.customer_mfa m ON m.customer_id=c.id
 WHERE s.token_hash=p_session_hash AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND s.mfa_verified_at IS NOT NULL AND c.email_verified_at IS NOT NULL AND m.enabled_at IS NOT NULL
 FOR SHARE OF s,c,m;
 IF NOT FOUND THEN RAISE EXCEPTION 'Verified MFA session required' USING ERRCODE='28000'; END IF;
 SELECT o.status INTO v_org_status FROM public.organizations o
 WHERE o.id=p_org AND o.kind IN ('partner','enterprise') FOR SHARE;
 IF NOT FOUND OR v_org_status='suspended' THEN
  RAISE EXCEPTION 'Organization unavailable' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.platform_staff s WHERE s.customer_id=v_actor
 AND s.role='platform_admin' AND s.revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN
  PERFORM 1 FROM public.organization_memberships m WHERE m.organization_id=p_org
   AND m.customer_id=v_actor AND m.status='active' AND m.role IN ('partner_admin','partner_viewer') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Organization access required' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN QUERY SELECT d.id,d.quantity,d.unit_price_pesewas,d.allowance_mib,d.validity_minutes,
 d.commission_bps,d.gross_pesewas,d.commission_pesewas,d.net_pesewas,d.created_at
 FROM public.wifi_voucher_batch_drafts d WHERE d.organization_id=p_org
 ORDER BY d.created_at DESC,d.id DESC LIMIT 50;
END;
$$;
REVOKE ALL ON FUNCTION public.lwc_list_voucher_drafts(text,uuid) FROM PUBLIC;
