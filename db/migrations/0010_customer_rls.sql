-- Defense-in-depth SELECT policies for customer-scoped application records.
-- These policies alone are NOT production isolation: table owners and roles with
-- BYPASSRLS can bypass them. A restricted runtime role and trusted principal
-- binding are prerequisites for a production deployment.
--
-- Deliberately avoid adding privileged-role grants or exposing credential,
-- MFA, session-token, customer identity or provider secrets.
-- Privilege grants belong to the deployment/CI role provisioning step.

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_customer_self_select ON customers FOR SELECT
  USING (id = NULLIF(current_setting('lwc.customer_id',true),'')::uuid);

ALTER TABLE customer_devices ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_device_self_select ON customer_devices FOR SELECT
  USING (customer_id = NULLIF(current_setting('lwc.customer_id',true),'')::uuid);

ALTER TABLE demo_customer_quotes ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_quote_self_select ON demo_customer_quotes FOR SELECT
  USING (customer_id = NULLIF(current_setting('lwc.customer_id',true),'')::uuid);

ALTER TABLE sandbox_payment_intents ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_test_checkout_self_select ON sandbox_payment_intents FOR SELECT
  USING (customer_id = NULLIF(current_setting('lwc.customer_id',true),'')::uuid);

ALTER TABLE sandbox_payment_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_test_event_self_select ON sandbox_payment_events FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM sandbox_payment_intents i
    WHERE i.id=sandbox_payment_events.intent_id
      AND i.customer_id=NULLIF(current_setting('lwc.customer_id',true),'')::uuid
  ));

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_order_self_select ON orders FOR SELECT
  USING (customer_id = NULLIF(current_setting('lwc.customer_id',true),'')::uuid);

ALTER TABLE entitlements ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_entitlement_self_select ON entitlements FOR SELECT
  USING (customer_id = NULLIF(current_setting('lwc.customer_id',true),'')::uuid);

ALTER TABLE wifi_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_wifi_session_self_select ON wifi_sessions FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM entitlements e
    WHERE e.id=wifi_sessions.entitlement_id
      AND e.customer_id=NULLIF(current_setting('lwc.customer_id',true),'')::uuid
  ));

ALTER TABLE payment_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_payment_event_self_select ON payment_events FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM orders o
    WHERE o.id=payment_events.order_id
      AND o.customer_id=NULLIF(current_setting('lwc.customer_id',true),'')::uuid
  ));

ALTER TABLE provider_operations ENABLE ROW LEVEL SECURITY;
CREATE POLICY lwc_provider_operation_self_select ON provider_operations FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM orders o
    WHERE o.id=provider_operations.order_id
      AND o.customer_id=NULLIF(current_setting('lwc.customer_id',true),'')::uuid
  ));

-- These are SELECT-only policies. A separately provisioned reader role must
-- still receive explicit table/column grants; no new write permissions.
