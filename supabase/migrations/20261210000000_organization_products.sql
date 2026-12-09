-- One Raseed, several products. Each organization says which ones it uses, so
-- sign-in can take people straight to the right place: a building that only
-- uses Collect never sees the invoice-template screens.
--
--   'invoices' — invoice template + contractor form (/admin/o/{slug}/template, /{slug})
--   'collect'  — receipt book (/c/{slug}, /c/{slug}/admin)
--
-- Set when the organization is created (SQL runbook in AGENTS.md, later the
-- platform page). Default 'invoices' keeps the existing runbook working.

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS products text[] NOT NULL DEFAULT '{invoices}';

ALTER TABLE public.organizations
  DROP CONSTRAINT IF EXISTS organizations_products_check;
ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_products_check
  CHECK (cardinality(products) > 0 AND products <@ ARRAY['invoices', 'collect']::text[]);

-- Backfill from what each organization already has.
UPDATE public.organizations o
SET products = p.products
FROM (
  SELECT o2.id,
         array_remove(ARRAY[
           CASE WHEN EXISTS (SELECT 1 FROM public.invoice_templates t WHERE t.organization_id = o2.id)
                THEN 'invoices' END,
           CASE WHEN EXISTS (SELECT 1 FROM public.collect_orgs c WHERE c.organization_id = o2.id)
                THEN 'collect' END
         ], NULL) AS products
  FROM public.organizations o2
) p
WHERE p.id = o.id AND cardinality(p.products) > 0;
