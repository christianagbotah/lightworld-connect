-- Dedicated Lightworld Connect disposable pilot only.
-- Apply only inside lightworld_connect_pilot on localhost port 55449.
-- Never apply to shared production/CI DBs or give app roles BYPASSRLS.
-- This is NOT a production launch certification.
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'lightworld_connect_pilot'
     OR current_setting('port')::integer <> 55449
  THEN RAISE EXCEPTION 'Refusing role grants outside isolated localhost pilot';
  END IF;
END;
$$;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

ALTER DEFAULT PRIVILEGES FOR ROLE lwc_pilot_owner IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC;

GRANT USAGE ON SCHEMA public TO lwc_pilot_reader, lwc_pilot_profile_writer;

-- Security-definer session resolution is the only identity oracle.
GRANT EXECUTE ON FUNCTION public.lwc_authenticated_customer()
  TO lwc_pilot_reader;
GRANT EXECUTE ON FUNCTION public.lwc_authenticated_test_reversal_time(uuid)
  TO lwc_pilot_reader;

-- Match the explicitly scoped CI reader surface; RLS is mandatory.
GRANT SELECT ON
  public.organizations,
  public.organization_memberships,
  public.organization_contacts,
  public.demo_customer_quotes,
  public.sandbox_payment_intents,
  public.sites,
  public.gateways,
  public.pilot_site_review_events,
  public.gateway_field_check_events,
  public.gateway_checklist_review_events,
  public.gateway_hardware_inventory,
  public.gateway_hardware_inventory_events,
  public.gateway_lab_key_proof_events
TO lwc_pilot_reader;

-- Absolutely no full-row SELECT on sensitive order/activation tables.
GRANT SELECT
  (id, order_id, customer_id, channel, status, allocated_bytes, used_bytes,
   starts_at, expires_at, created_at)
ON public.entitlements TO lwc_pilot_reader;

GRANT SELECT
  (id, customer_id, plan_id, status, quantity, total_pesewas, currency,
   created_at, paid_at, fulfilled_at)
ON public.orders TO lwc_pilot_reader;

GRANT SELECT (id, name, channel) ON public.plans TO lwc_pilot_reader;

-- The profile login can execute only this session-bound stored procedure.
GRANT EXECUTE ON FUNCTION
  public.lwc_update_customer_display_name(text,text)
TO lwc_pilot_profile_writer;

COMMIT;
