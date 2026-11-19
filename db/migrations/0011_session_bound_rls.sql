-- Bind RLS visibility to an ACTIVE opaque customer session, not a
-- caller-provided customer UUID. A non-owner reader cannot SELECT session
-- token hashes, so changing custom session settings does not grant another
-- customer's identity without possession of their high-entropy session secret.
--
-- SECURITY DEFINER is intentional: only the function owner can read the
-- customer_sessions table. Its search path is fixed, with fully qualified
-- object references, and function execution is explicitly denied to PUBLIC.
-- Production still requires a restricted runtime connection identity, secure
-- browser session storage and a review of all privileged write paths.

CREATE FUNCTION public.lwc_authenticated_customer()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $body$
  SELECT s.customer_id
  FROM public.customer_sessions AS s
  WHERE s.token_hash = NULLIF(current_setting('lwc.session_hash',true),'')
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
  LIMIT 1;
$body$;

REVOKE ALL ON FUNCTION public.lwc_authenticated_customer() FROM PUBLIC;

-- Partner surface.
ALTER POLICY lwc_member_self_read ON organization_memberships
  USING (customer_id = public.lwc_authenticated_customer());

ALTER POLICY lwc_org_assigned_read ON organizations
  USING (
    kind IN ('partner','enterprise') AND status <> 'suspended'
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id=organizations.id
        AND m.customer_id=public.lwc_authenticated_customer()
        AND m.status='active'
    )
  );
-- Organization contacts/sites/gateways/settlements already inherit the
-- organization's RLS through their EXISTS clauses and need no changes.

-- Customer surface.
ALTER POLICY lwc_customer_self_select ON customers
  USING (id=public.lwc_authenticated_customer());
ALTER POLICY lwc_device_self_select ON customer_devices
  USING (customer_id=public.lwc_authenticated_customer());
ALTER POLICY lwc_quote_self_select ON demo_customer_quotes
  USING (customer_id=public.lwc_authenticated_customer());
ALTER POLICY lwc_test_checkout_self_select ON sandbox_payment_intents
  USING (customer_id=public.lwc_authenticated_customer());
ALTER POLICY lwc_test_event_self_select ON sandbox_payment_events
  USING (EXISTS (
    SELECT 1 FROM sandbox_payment_intents i
    WHERE i.id=sandbox_payment_events.intent_id
      AND i.customer_id=public.lwc_authenticated_customer()
  ));
ALTER POLICY lwc_order_self_select ON orders
  USING (customer_id=public.lwc_authenticated_customer());
ALTER POLICY lwc_entitlement_self_select ON entitlements
  USING (customer_id=public.lwc_authenticated_customer());
ALTER POLICY lwc_wifi_session_self_select ON wifi_sessions
  USING (EXISTS (
    SELECT 1 FROM entitlements e
    WHERE e.id=wifi_sessions.entitlement_id
      AND e.customer_id=public.lwc_authenticated_customer()
  ));
ALTER POLICY lwc_payment_event_self_select ON payment_events
  USING (EXISTS (
    SELECT 1 FROM orders o
    WHERE o.id=payment_events.order_id
      AND o.customer_id=public.lwc_authenticated_customer()
  ));
ALTER POLICY lwc_provider_operation_self_select ON provider_operations
  USING (EXISTS (
    SELECT 1 FROM orders o
    WHERE o.id=provider_operations.order_id
      AND o.customer_id=public.lwc_authenticated_customer()
  ));
