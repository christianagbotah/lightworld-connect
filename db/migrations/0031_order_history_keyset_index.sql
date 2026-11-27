-- Compound index for session-filtered, deterministic order-history keyset reads.
-- Covers the PostgreSQL microsecond timestamp and UUID tiebreaker without
-- sorting large per-customer order histories or exposing any payment secrets.
-- Does not change RLS, privileges, order status or payment behavior.
CREATE INDEX IF NOT EXISTS orders_customer_created_id_desc_idx
  ON public.orders(customer_id,created_at DESC,id DESC);
