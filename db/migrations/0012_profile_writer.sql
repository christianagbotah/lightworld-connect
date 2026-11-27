-- Isolate authenticated customer display-name updates behind one explicitly
-- reviewed DB function. No direct table DML grants for the profile writer.
-- This uses existing signed-in opaque session hashes, not customer IDs
-- supplied by the browser. The routine cannot modify email, verification,
-- MFA, roles, money, payments, orders or entitlements.
CREATE FUNCTION public.lwc_update_customer_display_name(
  supplied_session_hash text,
  supplied_display_name text
)
RETURNS TABLE (
  id uuid, email text, display_name text, identity_status text,
  email_verified_at timestamptz, mfa_enabled_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $body$
DECLARE
  authorized_customer_id uuid;
BEGIN
  IF supplied_session_hash IS NULL OR supplied_session_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid authenticated session' USING ERRCODE='28000';
  END IF;
  IF supplied_display_name IS NULL
     OR length(supplied_display_name) < 2
     OR length(supplied_display_name) > 80
     OR supplied_display_name <> btrim(supplied_display_name)
     OR supplied_display_name ~ '[[:cntrl:]]'
  THEN
    RAISE EXCEPTION 'Invalid customer display name' USING ERRCODE='22023';
  END IF;

  SELECT s.customer_id INTO authorized_customer_id
  FROM public.customer_sessions s
  WHERE s.token_hash=supplied_session_hash
    AND s.revoked_at IS NULL AND s.expires_at>now()
  FOR SHARE;

  IF authorized_customer_id IS NULL THEN
    RAISE EXCEPTION 'Session no longer valid' USING ERRCODE='28000';
  END IF;

  UPDATE public.customers c
  SET display_name=supplied_display_name,updated_at=now()
  WHERE c.id=authorized_customer_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer does not exist' USING ERRCODE='28000';
  END IF;

  INSERT INTO public.audit_events(actor_id,action,entity_type,entity_id)
  VALUES (authorized_customer_id,'customer.profile.update','customer',authorized_customer_id);

  RETURN QUERY
  SELECT c.id,c.email,c.display_name,c.identity_status,c.email_verified_at,m.enabled_at
  FROM public.customers c
  LEFT JOIN public.customer_mfa m ON m.customer_id=c.id
  WHERE c.id=authorized_customer_id;
END
$body$;

REVOKE ALL ON FUNCTION public.lwc_update_customer_display_name(text,text) FROM PUBLIC;
