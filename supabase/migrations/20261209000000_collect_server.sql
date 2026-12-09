-- Raseed Collect on Supabase (DESIGN.md §14, docs/collect/API.md "Storage").
--
-- Only the Next.js API (app/api/collect) touches these tables, with the
-- secret key. Phones never read or write them directly: RLS is on with no
-- policies, and anon/authenticated have no grants.
--
--   collect_orgs      one row per organization: everything except receipts
--                     (config, units, charges, payments, events…) as jsonb,
--                     with a version number for optimistic locking.
--   collect_receipts  one row per issued receipt. Insert-only: the database
--                     itself refuses to change or delete an issued receipt,
--                     and refuses a receipt whose hash or chain link is wrong.
--
-- Plain Postgres + pgcrypto only, so it moves to RDS unchanged
-- (on RDS, pgcrypto lives in `public` instead of `extensions`).

-- Name shown on receipts ("Collected by …"). Optional; set by the platform owner.
ALTER TABLE public.organization_members ADD COLUMN IF NOT EXISTS display_name text;

CREATE TABLE public.collect_orgs (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations (id) ON DELETE RESTRICT,
  state jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  -- Started from example data: the owner may wipe it and start over.
  demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.collect_receipts (
  organization_id uuid NOT NULL REFERENCES public.collect_orgs (organization_id) ON DELETE RESTRICT,
  id text NOT NULL,
  no integer NOT NULL CHECK (no > 0),
  -- Unguessable id for the public link /r/{token}.
  token text NOT NULL UNIQUE CHECK (length(token) >= 10),
  unit_id text NOT NULL,
  payment_id text NOT NULL,
  issued_at timestamptz NOT NULL,
  issued_by text NOT NULL,
  -- Exact bytes that were hashed. Never changes.
  snapshot_text text NOT NULL,
  content_hash text NOT NULL,
  prev_chain_hash text NOT NULL,
  chain_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, no)
);

CREATE INDEX collect_receipts_unit ON public.collect_receipts (organization_id, unit_id);

ALTER TABLE public.collect_orgs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collect_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.collect_orgs, public.collect_receipts FROM anon, authenticated;

-- Issued receipts are locked: check hash + chain on insert, refuse update/delete.
-- (Delete is allowed only while an organization still runs on example data.)
CREATE FUNCTION public.collect_receipts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  prev text;
BEGIN
  IF tg_op = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.collect_orgs o WHERE o.organization_id = old.organization_id AND o.demo) THEN
      RETURN old;
    END IF;
    RAISE EXCEPTION 'Issued receipts are locked';
  END IF;
  IF tg_op = 'UPDATE' THEN
    RAISE EXCEPTION 'Issued receipts are locked';
  END IF;

  IF new.content_hash <> encode(extensions.digest(new.snapshot_text, 'sha256'), 'hex') THEN
    RAISE EXCEPTION 'Receipt %: fingerprint does not match its content', new.no;
  END IF;
  SELECT r.chain_hash INTO prev FROM public.collect_receipts r
   WHERE r.organization_id = new.organization_id AND r.no = new.no - 1;
  IF prev IS NULL THEN
    IF new.no <> 1 THEN
      RAISE EXCEPTION 'Receipt %: receipt % is missing', new.no, new.no - 1;
    END IF;
    prev := repeat('0', 64);
  END IF;
  IF new.prev_chain_hash <> prev
     OR new.chain_hash <> encode(extensions.digest(prev || new.content_hash, 'sha256'), 'hex') THEN
    RAISE EXCEPTION 'Receipt %: breaks the chain', new.no;
  END IF;
  RETURN new;
END $$;

CREATE TRIGGER collect_receipts_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.collect_receipts
  FOR EACH ROW EXECUTE FUNCTION public.collect_receipts_guard();

CREATE FUNCTION public.collect_insert_receipts(p_org uuid, p_receipts jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  r jsonb;
BEGIN
  FOR r IN SELECT value FROM jsonb_array_elements(coalesce(p_receipts, '[]'::jsonb)) ORDER BY (value ->> 'no')::int LOOP
    INSERT INTO public.collect_receipts (
      organization_id, id, no, token, unit_id, payment_id, issued_at, issued_by,
      snapshot_text, content_hash, prev_chain_hash, chain_hash
    ) VALUES (
      p_org, r ->> 'id', (r ->> 'no')::int, r ->> 'token', r ->> 'unitId', r ->> 'paymentId',
      (r ->> 'issuedAt')::timestamptz, r ->> 'issuedBy',
      r ->> 'snapshotText', r ->> 'contentHash', r ->> 'prevChainHash', r ->> 'chainHash'
    );
  END LOOP;
END $$;

-- Save a change: new state + any receipts it issued, in one transaction.
-- Returns the new version, or NULL if someone else saved first (caller retries).
CREATE FUNCTION public.collect_commit(p_org uuid, p_version integer, p_state jsonb, p_receipts jsonb)
RETURNS integer
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v integer;
BEGIN
  UPDATE public.collect_orgs
     SET state = p_state, version = version + 1, updated_at = now()
   WHERE organization_id = p_org AND version = p_version
  RETURNING version INTO v;
  IF v IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM public.collect_insert_receipts(p_org, p_receipts);
  RETURN v;
END $$;

-- First start of Collect for an organization. Returns false if it already exists.
CREATE FUNCTION public.collect_create(p_org uuid, p_state jsonb, p_receipts jsonb, p_demo boolean)
RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  INSERT INTO public.collect_orgs (organization_id, state, demo)
  VALUES (p_org, p_state, p_demo)
  ON CONFLICT (organization_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM public.collect_insert_receipts(p_org, p_receipts);
  RETURN true;
END $$;

-- Wipe an organization that still runs on example data. Real data can't be wiped.
CREATE FUNCTION public.collect_reset_demo(p_org uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.collect_orgs WHERE organization_id = p_org AND demo) THEN
    RETURN false;
  END IF;
  DELETE FROM public.collect_receipts WHERE organization_id = p_org;
  DELETE FROM public.collect_orgs WHERE organization_id = p_org;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.collect_receipts_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.collect_insert_receipts(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.collect_commit(uuid, integer, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.collect_create(uuid, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.collect_reset_demo(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.collect_insert_receipts(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.collect_commit(uuid, integer, jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.collect_create(uuid, jsonb, jsonb, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.collect_reset_demo(uuid) TO service_role;
