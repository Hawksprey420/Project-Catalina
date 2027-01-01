-- Phase 01E: cash drawers (uncounted), postings, allocations, immutable acknowledgments,
-- audit events, and scoped review items (PAY-01).
-- Additive migration preserving 0001_init.sql through 0004_authorized_fees_and_balances.sql.

CREATE TABLE public.cash_drawers (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  label TEXT NOT NULL CHECK (btrim(label) <> ''),
  assigned_collector_person_id TEXT NOT NULL REFERENCES public.people(id),
  count_status TEXT NOT NULL DEFAULT 'uncounted' CHECK (count_status IN ('uncounted', 'counted')),
  reconciliation_status TEXT NOT NULL DEFAULT 'pending_phase_02' CHECK (reconciliation_status IN ('pending_phase_02', 'reconciled')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, org_id)
);

CREATE TABLE public.postings (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  operation_key TEXT NOT NULL CHECK (btrim(operation_key) <> ''),
  method TEXT NOT NULL CHECK (method IN ('cash', 'simulated_qr')),
  drawer_id TEXT,
  provider_account_ref TEXT,
  currency TEXT NOT NULL CHECK (currency = 'PHP'),
  amount_centavos INT NOT NULL CHECK (amount_centavos > 0 AND amount_centavos <= 100000000),
  operator_person_id TEXT NOT NULL REFERENCES public.people(id),
  business_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  correlation_ref TEXT,
  reconciliation_status TEXT NOT NULL DEFAULT 'pending_phase_02' CHECK (reconciliation_status IN ('pending_phase_02', 'reconciled')),
  FOREIGN KEY (drawer_id, org_id) REFERENCES public.cash_drawers(id, org_id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, operation_key),
  CHECK (
    (method = 'cash' AND drawer_id IS NOT NULL AND provider_account_ref IS NULL)
    OR (method = 'simulated_qr' AND drawer_id IS NULL AND provider_account_ref IS NOT NULL AND btrim(provider_account_ref) <> '')
  )
);

CREATE TABLE public.allocations (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  posting_id TEXT NOT NULL,
  obligation_id TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency = 'PHP'),
  amount_centavos INT NOT NULL CHECK (amount_centavos > 0 AND amount_centavos <= 100000000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (posting_id, org_id) REFERENCES public.postings(id, org_id),
  FOREIGN KEY (obligation_id, org_id) REFERENCES public.obligations(id, org_id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, posting_id),
  UNIQUE (org_id, obligation_id)
);

CREATE TABLE public.receipts (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  receipt_number TEXT NOT NULL CHECK (btrim(receipt_number) <> ''),
  posting_id TEXT NOT NULL,
  allocation_id TEXT NOT NULL,
  obligation_id TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('cash', 'simulated_qr')),
  currency TEXT NOT NULL CHECK (currency = 'PHP'),
  amount_centavos INT NOT NULL CHECK (amount_centavos > 0 AND amount_centavos <= 100000000),
  issued_by_person_id TEXT NOT NULL REFERENCES public.people(id),
  business_at TIMESTAMPTZ NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  acknowledgment_label TEXT NOT NULL DEFAULT 'Synthetic Payment Acknowledgment (Non-Official Receipt)',
  FOREIGN KEY (posting_id, org_id) REFERENCES public.postings(id, org_id),
  FOREIGN KEY (allocation_id, org_id) REFERENCES public.allocations(id, org_id),
  FOREIGN KEY (obligation_id, org_id) REFERENCES public.obligations(id, org_id),
  FOREIGN KEY (membership_id, org_id) REFERENCES public.memberships(id, org_id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, receipt_number),
  UNIQUE (org_id, posting_id),
  UNIQUE (org_id, allocation_id),
  UNIQUE (org_id, obligation_id)
);

CREATE TABLE public.posting_audit_events (
  id BIGSERIAL PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  posting_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('cash_posted', 'simulated_qr_posted')),
  actor_person_id TEXT NOT NULL REFERENCES public.people(id),
  correlation_ref TEXT,
  business_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (posting_id, org_id) REFERENCES public.postings(id, org_id)
);

CREATE TABLE public.collection_review_items (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  obligation_id TEXT,
  operation_key TEXT,
  source_channel TEXT NOT NULL CHECK (source_channel IN ('cash', 'simulated_qr')),
  reason_code TEXT NOT NULL CHECK (
    reason_code IN (
      'conflicting_retry',
      'unexpected_verified_funds',
      'mismatched_evidence',
      'duplicate_payment_after_settled'
    )
  ),
  summary TEXT NOT NULL CHECK (btrim(summary) <> ''),
  amount_centavos INT CHECK (amount_centavos IS NULL OR (amount_centavos > 0 AND amount_centavos <= 100000000)),
  currency TEXT NOT NULL DEFAULT 'PHP' CHECK (currency = 'PHP'),
  correlation_ref TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_by_person_id TEXT NOT NULL REFERENCES public.people(id),
  observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (obligation_id, org_id) REFERENCES public.obligations(id, org_id),
  UNIQUE (id, org_id)
);

-- Enforce open drawer ownership on every cash posting insert, even without an allocation row.
CREATE FUNCTION public.enforce_posting_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  d_rec RECORD;
BEGIN
  IF NEW.method = 'cash' THEN
    SELECT id, assigned_collector_person_id, status
      INTO d_rec
    FROM public.cash_drawers
    WHERE id = NEW.drawer_id AND org_id = NEW.org_id;

    IF d_rec.id IS NULL OR d_rec.status <> 'open' OR d_rec.assigned_collector_person_id <> NEW.operator_person_id THEN
      RAISE EXCEPTION 'Cash posting requires an open drawer assigned to the collecting operator'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_postings_validate
  BEFORE INSERT ON public.postings
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_posting_invariants();

-- Enforce exact full-payment match, open assigned drawer, and self-collection ban at the DB boundary.
CREATE FUNCTION public.enforce_allocation_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  p_rec RECORD;
  o_rec RECORD;
  d_rec RECORD;
  obligor_person_id TEXT;
BEGIN
  SELECT id, org_id, method, drawer_id, currency, amount_centavos, operator_person_id
    INTO p_rec
  FROM public.postings
  WHERE id = NEW.posting_id AND org_id = NEW.org_id;

  IF p_rec.id IS NULL THEN
    RAISE EXCEPTION 'Posting not found for organization' USING ERRCODE = '23503';
  END IF;

  SELECT id, org_id, membership_id, currency, amount_centavos
    INTO o_rec
  FROM public.obligations
  WHERE id = NEW.obligation_id AND org_id = NEW.org_id;

  IF o_rec.id IS NULL THEN
    RAISE EXCEPTION 'Obligation not found for organization' USING ERRCODE = '23503';
  END IF;

  IF NEW.currency <> p_rec.currency
     OR NEW.currency <> o_rec.currency
     OR NEW.amount_centavos <> p_rec.amount_centavos
     OR NEW.amount_centavos <> o_rec.amount_centavos THEN
    RAISE EXCEPTION 'Allocation must match exact full posting and obligation amount and currency'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_rec.method = 'cash' THEN
    SELECT m.person_id
      INTO obligor_person_id
    FROM public.memberships m
    WHERE m.id = o_rec.membership_id AND m.org_id = o_rec.org_id;

    IF obligor_person_id = p_rec.operator_person_id THEN
      RAISE EXCEPTION 'Collectors cannot post cash against their own dues'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT id, assigned_collector_person_id, status
      INTO d_rec
    FROM public.cash_drawers
    WHERE id = p_rec.drawer_id AND org_id = p_rec.org_id;

    IF d_rec.id IS NULL OR d_rec.status <> 'open' OR d_rec.assigned_collector_person_id <> p_rec.operator_person_id THEN
      RAISE EXCEPTION 'Cash posting requires an open drawer assigned to the collecting operator'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_allocations_validate
  BEFORE INSERT ON public.allocations
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_allocation_invariants();

-- Ensure every receipt references consistent posting, allocation, obligation, and membership rows.
CREATE FUNCTION public.enforce_receipt_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  p_rec RECORD;
  a_rec RECORD;
  o_rec RECORD;
BEGIN
  SELECT id, org_id, method, operator_person_id, currency, amount_centavos
    INTO p_rec
  FROM public.postings
  WHERE id = NEW.posting_id AND org_id = NEW.org_id;

  SELECT id, org_id, posting_id, obligation_id, currency, amount_centavos
    INTO a_rec
  FROM public.allocations
  WHERE id = NEW.allocation_id AND org_id = NEW.org_id;

  SELECT id, org_id, membership_id, currency, amount_centavos
    INTO o_rec
  FROM public.obligations
  WHERE id = NEW.obligation_id AND org_id = NEW.org_id;

  IF p_rec.id IS NULL OR a_rec.id IS NULL OR o_rec.id IS NULL THEN
    RAISE EXCEPTION 'Receipt requires valid posting, allocation, and obligation rows'
      USING ERRCODE = '23503';
  END IF;

  IF a_rec.posting_id <> p_rec.id
     OR a_rec.obligation_id <> o_rec.id
     OR NEW.membership_id <> o_rec.membership_id
     OR NEW.issued_by_person_id <> p_rec.operator_person_id
     OR NEW.method <> p_rec.method
     OR NEW.currency <> p_rec.currency
     OR NEW.amount_centavos <> p_rec.amount_centavos
     OR NEW.amount_centavos <> a_rec.amount_centavos
     OR NEW.amount_centavos <> o_rec.amount_centavos THEN
    RAISE EXCEPTION 'Receipt fields must match committed posting, allocation, and obligation'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_receipts_validate
  BEFORE INSERT ON public.receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_receipt_invariants();

CREATE TRIGGER trg_postings_immutable
  BEFORE UPDATE OR DELETE ON public.postings
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_fee_record_immutable();

CREATE TRIGGER trg_allocations_immutable
  BEFORE UPDATE OR DELETE ON public.allocations
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_fee_record_immutable();

CREATE TRIGGER trg_receipts_immutable
  BEFORE UPDATE OR DELETE ON public.receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_fee_record_immutable();

CREATE TRIGGER trg_posting_audit_immutable
  BEFORE UPDATE OR DELETE ON public.posting_audit_events
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_fee_record_immutable();

-- Anti-oracle helper returning open review count only to the obligor or active financial officers.
CREATE FUNCTION public.count_open_reviews_for_obligation(p_org_id TEXT, p_obligation_id TEXT)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_org_id IS NOT NULL
      AND p_org_id = nullif(current_setting('app.org_id', true), '')
      AND nullif(current_setting('app.person_id', true), '') IS NOT NULL
      AND (
        public.has_active_financial_officer_access(p_org_id)
        OR (
          public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), p_org_id)
          AND EXISTS (
            SELECT 1
            FROM public.obligations o
            JOIN public.memberships m ON m.id = o.membership_id AND m.org_id = o.org_id
            WHERE o.id = p_obligation_id
              AND o.org_id = p_org_id
              AND m.person_id = nullif(current_setting('app.person_id', true), '')
              AND m.status = 'active'
          )
        )
      )
    THEN (
      SELECT count(*)::int
      FROM public.collection_review_items r
      WHERE r.org_id = p_org_id
        AND r.obligation_id = p_obligation_id
        AND r.status = 'open'
    )
    ELSE 0
  END;
$$;

-- Return operator display name (never email) only to active collector/treasurer or the receipt's own active member.
CREATE FUNCTION public.get_receipt_operator_display_name(p_org_id TEXT, p_receipt_id TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_org_id IS NOT NULL
      AND p_org_id = nullif(current_setting('app.org_id', true), '')
      AND nullif(current_setting('app.person_id', true), '') IS NOT NULL
    THEN (
      SELECT op.display_name
      FROM public.receipts r
      JOIN public.people op ON op.id = r.issued_by_person_id
      WHERE r.org_id = p_org_id
        AND r.id = p_receipt_id
        AND (
          public.has_active_org_role(p_org_id, 'collector')
          OR public.has_active_org_role(p_org_id, 'treasurer')
          OR (
            public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), p_org_id)
            AND EXISTS (
              SELECT 1 FROM public.memberships m
              WHERE m.id = r.membership_id
                AND m.org_id = r.org_id
                AND m.person_id = nullif(current_setting('app.person_id', true), '')
                AND m.status = 'active'
            )
          )
        )
      LIMIT 1
    )
    ELSE NULL
  END;
$$;

-- Non-recursive helper allowing members to read uncounted drawer metadata strictly for their own receipt.
CREATE FUNCTION public.can_member_view_drawer(p_org_id TEXT, p_drawer_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    p_org_id IS NOT NULL
    AND p_org_id = nullif(current_setting('app.org_id', true), '')
    AND public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), p_org_id)
    AND EXISTS (
      SELECT 1
      FROM public.postings po
      JOIN public.receipts r ON r.posting_id = po.id AND r.org_id = po.org_id
      JOIN public.memberships m ON m.id = r.membership_id AND m.org_id = r.org_id
      WHERE po.org_id = p_org_id
        AND po.drawer_id = p_drawer_id
        AND m.person_id = nullif(current_setting('app.person_id', true), '')
        AND m.status = 'active'
    ),
    false
  );
$$;

ALTER TABLE public.cash_drawers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_drawers FORCE ROW LEVEL SECURITY;

ALTER TABLE public.postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.postings FORCE ROW LEVEL SECURITY;

ALTER TABLE public.allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allocations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipts FORCE ROW LEVEL SECURITY;

ALTER TABLE public.posting_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posting_audit_events FORCE ROW LEVEL SECURITY;

ALTER TABLE public.collection_review_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_review_items FORCE ROW LEVEL SECURITY;

CREATE POLICY cash_drawers_migrator ON public.cash_drawers
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY postings_migrator ON public.postings
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY allocations_migrator ON public.allocations
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY receipts_migrator ON public.receipts
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY posting_audit_migrator ON public.posting_audit_events
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY collection_reviews_migrator ON public.collection_review_items
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);

CREATE POLICY cash_drawers_select_scoped ON public.cash_drawers
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_org_role(cash_drawers.org_id, 'treasurer')
      OR public.has_active_org_role(cash_drawers.org_id, 'collector')
      OR public.can_member_view_drawer(cash_drawers.org_id, cash_drawers.id)
    )
  );

CREATE POLICY postings_select_scoped ON public.postings
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_org_role(postings.org_id, 'collector')
      OR public.has_active_org_role(postings.org_id, 'treasurer')
      OR (
        public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), postings.org_id)
        AND EXISTS (
          SELECT 1
          FROM public.allocations a
          JOIN public.obligations o ON o.id = a.obligation_id AND o.org_id = a.org_id
          JOIN public.memberships m ON m.id = o.membership_id AND m.org_id = o.org_id
          WHERE a.posting_id = postings.id
            AND a.org_id = postings.org_id
            AND m.person_id = nullif(current_setting('app.person_id', true), '')
            AND m.status = 'active'
        )
      )
    )
  );

CREATE POLICY postings_insert_collector ON public.postings
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND method = 'cash'
    AND operator_person_id = nullif(current_setting('app.person_id', true), '')
    AND public.has_active_org_role(postings.org_id, 'collector')
  );

CREATE POLICY allocations_select_scoped ON public.allocations
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_financial_officer_access(allocations.org_id)
      OR (
        public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), allocations.org_id)
        AND EXISTS (
          SELECT 1
          FROM public.obligations o
          JOIN public.memberships m ON m.id = o.membership_id AND m.org_id = o.org_id
          WHERE o.id = allocations.obligation_id
            AND o.org_id = allocations.org_id
            AND m.person_id = nullif(current_setting('app.person_id', true), '')
            AND m.status = 'active'
        )
      )
    )
  );

CREATE POLICY allocations_insert_collector ON public.allocations
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_org_role(allocations.org_id, 'collector')
  );

CREATE POLICY receipts_select_scoped ON public.receipts
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_org_role(receipts.org_id, 'collector')
      OR public.has_active_org_role(receipts.org_id, 'treasurer')
      OR (
        public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), receipts.org_id)
        AND EXISTS (
          SELECT 1
          FROM public.memberships m
          WHERE m.id = receipts.membership_id
            AND m.org_id = receipts.org_id
            AND m.person_id = nullif(current_setting('app.person_id', true), '')
            AND m.status = 'active'
        )
      )
    )
  );

CREATE POLICY receipts_insert_collector ON public.receipts
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND issued_by_person_id = nullif(current_setting('app.person_id', true), '')
    AND public.has_active_org_role(receipts.org_id, 'collector')
  );

CREATE POLICY posting_audit_select_scoped ON public.posting_audit_events
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_org_role(posting_audit_events.org_id, 'collector')
      OR public.has_active_org_role(posting_audit_events.org_id, 'treasurer')
    )
  );

CREATE POLICY posting_audit_insert_collector ON public.posting_audit_events
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND actor_person_id = nullif(current_setting('app.person_id', true), '')
    AND public.has_active_org_role(posting_audit_events.org_id, 'collector')
  );

CREATE POLICY collection_reviews_select_treasurer ON public.collection_review_items
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_org_role(collection_review_items.org_id, 'treasurer')
  );

CREATE POLICY collection_reviews_insert_scoped ON public.collection_review_items
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND created_by_person_id = nullif(current_setting('app.person_id', true), '')
    AND (
      public.has_active_org_role(collection_review_items.org_id, 'collector')
      OR public.has_active_org_role(collection_review_items.org_id, 'treasurer')
    )
  );

REVOKE ALL ON TABLE
  public.cash_drawers,
  public.postings,
  public.allocations,
  public.receipts,
  public.posting_audit_events,
  public.collection_review_items
FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public.enforce_posting_invariants(),
  public.enforce_allocation_invariants(),
  public.enforce_receipt_invariants(),
  public.count_open_reviews_for_obligation(TEXT, TEXT),
  public.get_receipt_operator_display_name(TEXT, TEXT),
  public.can_member_view_drawer(TEXT, TEXT)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  public.count_open_reviews_for_obligation(TEXT, TEXT),
  public.get_receipt_operator_display_name(TEXT, TEXT),
  public.can_member_view_drawer(TEXT, TEXT)
TO catalina_runtime;

GRANT SELECT ON public.cash_drawers TO catalina_runtime;
GRANT SELECT, INSERT ON public.postings TO catalina_runtime;
GRANT SELECT, INSERT ON public.allocations TO catalina_runtime;
GRANT SELECT, INSERT ON public.receipts TO catalina_runtime;
GRANT SELECT, INSERT ON public.posting_audit_events TO catalina_runtime;
GRANT USAGE, SELECT ON SEQUENCE public.posting_audit_events_id_seq TO catalina_runtime;
GRANT SELECT, INSERT ON public.collection_review_items TO catalina_runtime;
