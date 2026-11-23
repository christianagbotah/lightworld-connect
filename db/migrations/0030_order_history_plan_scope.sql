-- Customer-safe display of previously ordered plan names.
-- The customer reader must never enumerate unpublished products, supplier
-- mappings, global prices or order records belonging to another customer.
-- No write policy or privilege is introduced.
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;

CREATE POLICY lwc_plans_order_owner_read
  ON public.plans FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.plan_id=plans.id
      AND o.customer_id=public.lwc_authenticated_customer()
  ));
