-- Raseed Collect: multi-tenant paperless receipt book for recurring dues.
--
-- Tenancy reuses public.organizations / public.organization_members (same as
-- invoice templates). New roles:
--   owner, editor  → org admins (existing roles): rules, units, waive, cancel
--   collector      → can only read the org's data and record payments
--
-- Money rules live in collect_settings.config (jsonb, parsed by
-- lib/collection.ts parseCollectConfig). Amount splits are computed by the
-- same TypeScript code in a server action; the database guarantees tenancy,
-- immutability of receipts and gap-free receipt numbers per organization.
--
-- NOT YET APPLIED — DO NOT APPLY. Superseded by the ledger model in
-- docs/collect/DESIGN.md §3 (effective-dated rules, charge/adjustment
-- entries, handovers). Kept as a reference for the RLS/role approach, which
-- was tested on a throwaway Postgres and carries over.

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------

ALTER TABLE public.organization_members
  DROP CONSTRAINT IF EXISTS organization_members_role_check;
ALTER TABLE public.organization_members
  ADD CONSTRAINT organization_members_role_check
  CHECK (role IN ('owner', 'editor', 'collector'));

-- Membership checks used by every policy below. SECURITY DEFINER so policies
-- don't recurse through organization_members' own RLS.
CREATE OR REPLACE FUNCTION public.has_org_role(org uuid, roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members m
    WHERE m.organization_id = org
      AND m.user_id = auth.uid()
      AND m.role = ANY (roles)
  );
$$;

CREATE OR REPLACE FUNCTION public.is_org_admin(org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT public.has_org_role(org, ARRAY['owner', 'editor']); $$;

CREATE OR REPLACE FUNCTION public.is_org_member(org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT public.has_org_role(org, ARRAY['owner', 'editor', 'collector']); $$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- One rules document per organization (like invoice_templates).
CREATE TABLE public.collect_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations (id) ON DELETE CASCADE,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  next_receipt_no integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Who pays: flats, members, students…
CREATE TABLE public.collect_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  label text NOT NULL,
  grp text,
  category_id text,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  phone text,
  resident_name text,
  sort_order integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, label)
);
CREATE INDEX idx_collect_units_org ON public.collect_units (organization_id, sort_order);

-- Receipts. Immutable except for cancellation (voided_*).
CREATE TABLE public.collect_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.collect_units (id),
  receipt_no integer NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  mode text NOT NULL CHECK (mode IN ('cash', 'bank')),
  -- Snapshot of what was covered: [{month, ruleId, name, icon, amount}]
  covered jsonb NOT NULL,
  balance_after numeric(12, 2) NOT NULL,
  collected_by uuid REFERENCES auth.users (id),
  -- Unguessable id for the public receipt link (/r/{public_token}).
  public_token text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(12), 'hex'),
  voided_at timestamptz,
  voided_by uuid REFERENCES auth.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, receipt_no)
);
CREATE INDEX idx_collect_payments_org_unit ON public.collect_payments (organization_id, unit_id, received_at);

CREATE TABLE public.collect_late_fee_waivers (
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.collect_units (id) ON DELETE CASCADE,
  month text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  waived_by uuid REFERENCES auth.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (unit_id, month)
);

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

ALTER TABLE public.collect_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collect_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collect_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collect_late_fee_waivers ENABLE ROW LEVEL SECURITY;

-- Everyone in the org (incl. collectors) can read; only admins change rules/units.
CREATE POLICY collect_settings_read ON public.collect_settings
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));
CREATE POLICY collect_settings_admin_write ON public.collect_settings
  FOR ALL TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY collect_units_read ON public.collect_units
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));
CREATE POLICY collect_units_admin_write ON public.collect_units
  FOR ALL TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY collect_waivers_read ON public.collect_late_fee_waivers
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));
CREATE POLICY collect_waivers_admin_write ON public.collect_late_fee_waivers
  FOR ALL TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY collect_payments_read ON public.collect_payments
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));
-- No INSERT/UPDATE/DELETE policies: payments are only created through
-- record_collect_payment() and cancelled through void_collect_payment(),
-- so nobody — collector or admin — can edit or delete a receipt directly.

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------

-- Record a payment with the next receipt number for the org (gap-free, safe
-- under concurrent collectors thanks to the row lock on collect_settings).
CREATE OR REPLACE FUNCTION public.record_collect_payment(
  p_unit_id uuid,
  p_amount numeric,
  p_mode text,
  p_covered jsonb,
  p_balance_after numeric,
  p_received_at timestamptz DEFAULT now()
)
RETURNS public.collect_payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org uuid;
  v_no integer;
  v_row public.collect_payments;
BEGIN
  SELECT organization_id INTO v_org
  FROM public.collect_units WHERE id = p_unit_id AND archived_at IS NULL;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'Unknown unit';
  END IF;
  IF NOT public.is_org_member(v_org) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  INSERT INTO public.collect_settings (organization_id) VALUES (v_org)
  ON CONFLICT (organization_id) DO NOTHING;

  UPDATE public.collect_settings
  SET next_receipt_no = next_receipt_no + 1
  WHERE organization_id = v_org
  RETURNING next_receipt_no - 1 INTO v_no;

  INSERT INTO public.collect_payments (
    organization_id, unit_id, receipt_no, received_at, amount, mode,
    covered, balance_after, collected_by
  ) VALUES (
    v_org, p_unit_id, v_no, p_received_at, p_amount, p_mode,
    p_covered, p_balance_after, auth.uid()
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- Cancel a receipt (admins only). The row stays, marked void, for the audit trail.
CREATE OR REPLACE FUNCTION public.void_collect_payment(p_payment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org uuid;
BEGIN
  SELECT organization_id INTO v_org FROM public.collect_payments WHERE id = p_payment_id;
  IF v_org IS NULL OR NOT public.is_org_admin(v_org) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  UPDATE public.collect_payments
  SET voided_at = now(), voided_by = auth.uid()
  WHERE id = p_payment_id AND voided_at IS NULL;
END;
$$;

-- Public receipt page: anyone with the token sees that one receipt, nothing else.
CREATE OR REPLACE FUNCTION public.get_public_receipt(p_token text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'organization', o.name,
    'receiptNo', p.receipt_no,
    'unitLabel', u.label,
    'unitWord', COALESCE(s.config ->> 'unitWord', 'Flat'),
    'currency', COALESCE(s.config ->> 'currency', 'Rs'),
    'residentName', u.resident_name,
    'receivedAt', p.received_at,
    'amount', p.amount,
    'mode', p.mode,
    'covered', p.covered,
    'balanceAfter', p.balance_after,
    'voided', p.voided_at IS NOT NULL
  )
  FROM public.collect_payments p
  JOIN public.collect_units u ON u.id = p.unit_id
  JOIN public.organizations o ON o.id = p.organization_id
  LEFT JOIN public.collect_settings s ON s.organization_id = p.organization_id
  WHERE p.public_token = p_token;
$$;

REVOKE ALL ON FUNCTION public.record_collect_payment(uuid, numeric, text, jsonb, numeric, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.void_collect_payment(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_collect_payment(uuid, numeric, text, jsonb, numeric, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.void_collect_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_receipt(text) TO anon, authenticated;
