-- Preserve the authoritative 002 schema and restore the missing Free plan.
INSERT INTO plans (name, display_name, max_devices, max_employees, max_api_keys, features, price_monthly_cents, currency)
VALUES ('free', 'Free', 3, 3, 0, '{"call_tracking": true, "basic_analytics": true, "webhooks": false, "api_access": false, "recording": false}'::jsonb, 0, 'PKR')
ON CONFLICT (name) DO NOTHING;

-- Stripe retries delivery, so a single invoice must produce a single receipt.
CREATE UNIQUE INDEX IF NOT EXISTS payment_history_tenant_invoice_uniq
  ON payment_history(tenant_id, stripe_invoice_id) WHERE stripe_invoice_id IS NOT NULL;

-- Stripe webhook metadata is verified cryptographically by the API before a
-- lookup. Resolve only the tenant UUID by Stripe subscription ID; all invoice
-- and subscription statements then execute in that explicit tenant context.
CREATE OR REPLACE FUNCTION public.billing_stripe_tenant(stripe_id text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT CASE WHEN count(*) = 1 THEN min(tenant_id::text)::uuid ELSE NULL END
  FROM public.subscriptions
  WHERE stripe_subscription_id = stripe_id AND stripe_id IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.billing_stripe_tenant(text) FROM PUBLIC;
