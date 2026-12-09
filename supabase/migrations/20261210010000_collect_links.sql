-- Short statement links: raseedhq.com/s/{token}. One permanent token per
-- unit, made the first time someone opens that unit. The page shows what the
-- unit owes right now (computed by the server), so a reminder opened after
-- paying shows "Nothing due". Wiped with the organization's example data.

CREATE TABLE public.collect_links (
  token text PRIMARY KEY CHECK (length(token) >= 10),
  organization_id uuid NOT NULL REFERENCES public.collect_orgs (organization_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('statement')),
  unit_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, kind, unit_id)
);

-- Same as the other Collect tables: only the server (service_role) touches it.
ALTER TABLE public.collect_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.collect_links FROM anon, authenticated;
