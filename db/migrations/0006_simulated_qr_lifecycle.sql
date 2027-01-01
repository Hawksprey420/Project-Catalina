-- Phase 01F: simulated QR payment lifecycle (PAY-02), mock provider accounts,
-- immutable verified evidence/events, monotonic attempt state transitions,
-- and treasurer-scoped review triage.
-- Additive migration preserving 0001_init.sql through 0005_cash_collection_and_receipts.sql.

-- 1. Extend collection_review_items with late_success_after_expiry and resolution fields.
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'collection_review_items'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%reason_code%'
    AND pg_get_constraintdef(c.oid) ILIKE '%conflicting_retry%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.collection_review_items DROP CONSTRAINT %I', v_conname);
  END IF;

  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'collection_review_items'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%currency%'
    AND pg_get_constraintdef(c.oid) ILIKE '%PHP%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.collection_review_items DROP CONSTRAINT %I', v_conname);
  END IF;
END;
$$;

ALTER TABLE public.collection_review_items
  ADD CONSTRAINT collection_review_items_currency_check CHECK (btrim(currency) <> ''),
  ADD CONSTRAINT collection_review_items_reason_code_check CHECK (
    reason_code IN (
      'conflicting_retry',
      'unexpected_verified_funds',
      'mismatched_evidence',
      'duplicate_payment_after_settled',
      'late_success_after_expiry'
    )
  ),
  ADD COLUMN resolved_by_person_id TEXT REFERENCES public.people(id),
  ADD COLUMN resolved_at TIMESTAMPTZ,
  ADD COLUMN resolution_note TEXT,
  ADD CONSTRAINT collection_review_items_resolution_check CHECK (
    (status = 'open' AND resolved_by_person_id IS NULL AND resolved_at IS NULL AND resolution_note IS NULL)
    OR (
      status = 'resolved'
      AND resolved_by_person_id IS NOT NULL
      AND resolved_at IS NOT NULL
      AND resolution_note IS NOT NULL
      AND btrim(resolution_note) <> ''
    )
  );

-- 2. Provider context anti-oracle helpers (bound to app.org_id and app.provider_account_ref).
CREATE TABLE public.mock_provider_accounts (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  provider TEXT NOT NULL CHECK (btrim(provider) <> ''),
  provider_account_ref TEXT NOT NULL CHECK (btrim(provider_account_ref) <> ''),
  label TEXT NOT NULL CHECK (btrim(label) <> ''),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  UNIQUE (provider, provider_account_ref),
  UNIQUE (provider_account_ref, org_id)
);

CREATE FUNCTION public.is_active_provider_context(p_provider_account_ref TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    p_provider_account_ref IS NOT NULL
    AND nullif(current_setting('app.provider_account_ref', true), '') IS NOT NULL
    AND p_provider_account_ref = nullif(current_setting('app.provider_account_ref', true), '')
    AND nullif(current_setting('app.org_id', true), '') IS NOT NULL
    AND nullif(current_setting('app.person_id', true), '') IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.mock_provider_accounts mpa
      JOIN public.organizations o ON o.id = mpa.org_id
      WHERE mpa.provider_account_ref = p_provider_account_ref
        AND mpa.org_id = nullif(current_setting('app.org_id', true), '')
        AND mpa.status = 'active'
        AND o.status = 'active'
    ),
    false
  );
$$;

CREATE FUNCTION public.has_active_provider_context_for_org(p_org_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    p_org_id IS NOT NULL
    AND p_org_id = nullif(current_setting('app.org_id', true), '')
    AND nullif(current_setting('app.provider_account_ref', true), '') IS NOT NULL
    AND nullif(current_setting('app.person_id', true), '') IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.mock_provider_accounts mpa
      JOIN public.organizations o ON o.id = mpa.org_id
      WHERE mpa.org_id = p_org_id
        AND mpa.provider_account_ref = nullif(current_setting('app.provider_account_ref', true), '')
        AND mpa.status = 'active'
        AND o.status = 'active'
    ),
    false
  );
$$;

-- 3. Simulated QR attempts, verified provider payments, and delivery events.
CREATE TABLE public.payment_attempts (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  obligation_id TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  provider_account_id TEXT NOT NULL,
  provider_account_ref TEXT NOT NULL,
  internal_ref TEXT NOT NULL CHECK (btrim(internal_ref) <> ''),
  currency TEXT NOT NULL CHECK (currency = 'PHP'),
  amount_centavos INT NOT NULL CHECK (amount_centavos > 0 AND amount_centavos <= 100000000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'expired', 'cancelled')),
  posting_id TEXT,
  receipt_id TEXT,
  created_by_person_id TEXT NOT NULL REFERENCES public.people(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_return_at TIMESTAMPTZ,
  FOREIGN KEY (obligation_id, org_id) REFERENCES public.obligations(id, org_id),
  FOREIGN KEY (membership_id, org_id) REFERENCES public.memberships(id, org_id),
  FOREIGN KEY (provider_account_id, org_id) REFERENCES public.mock_provider_accounts(id, org_id),
  FOREIGN KEY (provider_account_ref, org_id) REFERENCES public.mock_provider_accounts(provider_account_ref, org_id),
  FOREIGN KEY (posting_id, org_id) REFERENCES public.postings(id, org_id),
  FOREIGN KEY (receipt_id, org_id) REFERENCES public.receipts(id, org_id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, internal_ref),
  CHECK (expires_at > created_at),
  CHECK (
    (status = 'paid' AND posting_id IS NOT NULL AND receipt_id IS NOT NULL)
    OR (status <> 'paid' AND posting_id IS NULL AND receipt_id IS NULL)
  )
);

CREATE TABLE public.verified_provider_payments (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  provider TEXT NOT NULL CHECK (btrim(provider) <> ''),
  provider_account_ref TEXT NOT NULL CHECK (btrim(provider_account_ref) <> ''),
  provider_payment_id TEXT NOT NULL CHECK (btrim(provider_payment_id) <> ''),
  attempt_id TEXT,
  obligation_id TEXT,
  currency TEXT NOT NULL CHECK (btrim(currency) <> ''),
  amount_centavos INT NOT NULL CHECK (amount_centavos > 0 AND amount_centavos <= 100000000),
  posting_id TEXT,
  disposition TEXT NOT NULL CHECK (
    disposition IN ('posted', 'review_late', 'review_duplicate', 'review_mismatch')
  ),
  occurred_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (attempt_id, org_id) REFERENCES public.payment_attempts(id, org_id),
  FOREIGN KEY (obligation_id, org_id) REFERENCES public.obligations(id, org_id),
  FOREIGN KEY (posting_id, org_id) REFERENCES public.postings(id, org_id),
  UNIQUE (id, org_id),
  UNIQUE (provider, provider_account_ref, provider_payment_id),
  CHECK (disposition <> 'posted' OR currency = 'PHP')
);

CREATE TABLE public.provider_events (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  provider TEXT NOT NULL CHECK (btrim(provider) <> ''),
  provider_account_ref TEXT NOT NULL CHECK (btrim(provider_account_ref) <> ''),
  event_id TEXT NOT NULL CHECK (btrim(event_id) <> ''),
  provider_payment_id TEXT NOT NULL CHECK (btrim(provider_payment_id) <> ''),
  attempt_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('paid', 'failed', 'expired')),
  currency TEXT NOT NULL CHECK (btrim(currency) <> ''),
  amount_centavos INT NOT NULL CHECK (amount_centavos > 0 AND amount_centavos <= 100000000),
  payload_sha256 TEXT NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  processing_status TEXT NOT NULL CHECK (
    processing_status IN (
      'processed',
      'duplicate_payment',
      'ignored_stale',
      'review_late',
      'review_duplicate',
      'review_mismatch',
      'failed_status',
      'expired_status'
    )
  ),
  occurred_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (attempt_id, org_id) REFERENCES public.payment_attempts(id, org_id),
  UNIQUE (id, org_id),
  UNIQUE (provider, provider_account_ref, event_id)
);

-- 4. Monotonic & immutability triggers.
CREATE FUNCTION public.enforce_payment_attempt_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  o_rec RECORD;
  m_rec RECORD;
  acct_rec RECORD;
  r_rec RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payment attempts cannot be deleted' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'New payment attempts must start in pending status' USING ERRCODE = 'P0001';
    END IF;

    SELECT id, org_id, provider_account_ref, status
      INTO acct_rec
    FROM public.mock_provider_accounts
    WHERE id = NEW.provider_account_id
      AND org_id = NEW.org_id
      AND provider_account_ref = NEW.provider_account_ref;

    IF acct_rec.id IS NULL OR acct_rec.status <> 'active' THEN
      RAISE EXCEPTION 'Payment attempt requires an active mock provider account bound to the organization'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT id, org_id, membership_id, currency, amount_centavos
      INTO o_rec
    FROM public.obligations
    WHERE id = NEW.obligation_id AND org_id = NEW.org_id;

    SELECT id, org_id, person_id, status
      INTO m_rec
    FROM public.memberships
    WHERE id = NEW.membership_id AND org_id = NEW.org_id;

    IF o_rec.id IS NULL OR m_rec.id IS NULL OR m_rec.status <> 'active' THEN
      RAISE EXCEPTION 'Payment attempt requires an active membership and matching obligation'
        USING ERRCODE = 'P0001';
    END IF;

    IF NEW.membership_id <> o_rec.membership_id
       OR NEW.currency <> o_rec.currency
       OR NEW.amount_centavos <> o_rec.amount_centavos THEN
      RAISE EXCEPTION 'Payment attempt must match obligation membership, currency, and exact amount'
        USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
  END IF;

  -- UPDATE guards: immutable identity/terms columns.
  IF NEW.id <> OLD.id
     OR NEW.org_id <> OLD.org_id
     OR NEW.obligation_id <> OLD.obligation_id
     OR NEW.membership_id <> OLD.membership_id
     OR NEW.provider_account_id <> OLD.provider_account_id
     OR NEW.provider_account_ref <> OLD.provider_account_ref
     OR NEW.internal_ref <> OLD.internal_ref
     OR NEW.currency <> OLD.currency
     OR NEW.amount_centavos <> OLD.amount_centavos
     OR NEW.created_by_person_id <> OLD.created_by_person_id
     OR NEW.created_at <> OLD.created_at
     OR NEW.expires_at <> OLD.expires_at THEN
    RAISE EXCEPTION 'Payment attempt identity and amount fields are immutable'
      USING ERRCODE = 'P0001';
  END IF;

  IF OLD.status = 'paid' AND (
     NEW.status <> 'paid'
     OR NEW.posting_id IS DISTINCT FROM OLD.posting_id
     OR NEW.receipt_id IS DISTINCT FROM OLD.receipt_id
  ) THEN
    RAISE EXCEPTION 'Paid payment attempts and receipt links are terminal and immutable'
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.status = 'paid' AND OLD.status <> 'paid' THEN
    IF OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'Only pending payment attempts can transition to paid'
        USING ERRCODE = 'P0001';
    END IF;
    IF NOT public.has_active_provider_context_for_org(NEW.org_id) THEN
      RAISE EXCEPTION 'Only verified provider context can mark a payment attempt paid'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT id, posting_id, obligation_id
      INTO r_rec
    FROM public.receipts
    WHERE id = NEW.receipt_id AND org_id = NEW.org_id;

    IF r_rec.id IS NULL
       OR r_rec.posting_id <> NEW.posting_id
       OR r_rec.obligation_id <> NEW.obligation_id THEN
      RAISE EXCEPTION 'Paid attempt receipt must match posting and obligation'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF OLD.status IN ('cancelled', 'failed', 'expired') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'Terminal payment attempts cannot transition to another status'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_payment_attempts_monotonic
  BEFORE INSERT OR UPDATE OR DELETE ON public.payment_attempts
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_payment_attempt_invariants();

CREATE TRIGGER trg_verified_provider_payments_immutable
  BEFORE UPDATE OR DELETE ON public.verified_provider_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_fee_record_immutable();

CREATE TRIGGER trg_provider_events_immutable
  BEFORE UPDATE OR DELETE ON public.provider_events
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_fee_record_immutable();

CREATE FUNCTION public.enforce_collection_review_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Collection review items cannot be deleted' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' THEN
      RAISE EXCEPTION 'New review items must start open' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id <> OLD.id
     OR NEW.org_id <> OLD.org_id
     OR NEW.obligation_id IS DISTINCT FROM OLD.obligation_id
     OR NEW.operation_key IS DISTINCT FROM OLD.operation_key
     OR NEW.source_channel <> OLD.source_channel
     OR NEW.reason_code <> OLD.reason_code
     OR NEW.summary <> OLD.summary
     OR NEW.amount_centavos IS DISTINCT FROM OLD.amount_centavos
     OR NEW.currency <> OLD.currency
     OR NEW.correlation_ref IS DISTINCT FROM OLD.correlation_ref
     OR NEW.created_by_person_id <> OLD.created_by_person_id
     OR NEW.observed_at <> OLD.observed_at THEN
    RAISE EXCEPTION 'Review item evidence fields are immutable' USING ERRCODE = 'P0001';
  END IF;

  IF OLD.status = 'resolved' THEN
    RAISE EXCEPTION 'Resolved review items cannot be modified or reopened' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_collection_review_items_update
  BEFORE INSERT OR UPDATE OR DELETE ON public.collection_review_items
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_collection_review_update();

-- 5. Enable FORCE ROW LEVEL SECURITY on all new tables.
ALTER TABLE public.mock_provider_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mock_provider_accounts FORCE ROW LEVEL SECURITY;

ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_attempts FORCE ROW LEVEL SECURITY;

ALTER TABLE public.verified_provider_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verified_provider_payments FORCE ROW LEVEL SECURITY;

ALTER TABLE public.provider_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_events FORCE ROW LEVEL SECURITY;

CREATE POLICY mock_provider_accounts_migrator ON public.mock_provider_accounts
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY payment_attempts_migrator ON public.payment_attempts
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY verified_provider_payments_migrator ON public.verified_provider_payments
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY provider_events_migrator ON public.provider_events
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);

CREATE POLICY mock_provider_accounts_select_scoped ON public.mock_provider_accounts
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_provider_context_for_org(mock_provider_accounts.org_id)
      OR public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), mock_provider_accounts.org_id)
    )
  );

CREATE POLICY payment_attempts_select_scoped ON public.payment_attempts
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_provider_context_for_org(payment_attempts.org_id)
      OR public.has_active_org_role(payment_attempts.org_id, 'treasurer')
      OR public.has_active_org_role(payment_attempts.org_id, 'collector')
      OR (
        public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), payment_attempts.org_id)
        AND EXISTS (
          SELECT 1 FROM public.memberships m
          WHERE m.id = payment_attempts.membership_id
            AND m.org_id = payment_attempts.org_id
            AND m.person_id = nullif(current_setting('app.person_id', true), '')
            AND m.status = 'active'
        )
      )
    )
  );

CREATE POLICY payment_attempts_insert_member ON public.payment_attempts
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND status = 'pending'
    AND posting_id IS NULL
    AND receipt_id IS NULL
    AND created_by_person_id = nullif(current_setting('app.person_id', true), '')
    AND public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), payment_attempts.org_id)
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.id = payment_attempts.membership_id
        AND m.org_id = payment_attempts.org_id
        AND m.person_id = nullif(current_setting('app.person_id', true), '')
        AND m.status = 'active'
    )
  );

CREATE POLICY payment_attempts_update_member_return_or_cancel ON public.payment_attempts
  FOR UPDATE TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND status = 'pending'
    AND public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), payment_attempts.org_id)
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.id = payment_attempts.membership_id
        AND m.org_id = payment_attempts.org_id
        AND m.person_id = nullif(current_setting('app.person_id', true), '')
        AND m.status = 'active'
    )
  )
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND status IN ('pending', 'cancelled')
    AND posting_id IS NULL
    AND receipt_id IS NULL
  );

CREATE POLICY payment_attempts_update_provider ON public.payment_attempts
  FOR UPDATE TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_provider_context_for_org(payment_attempts.org_id)
  )
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_provider_context_for_org(payment_attempts.org_id)
  );

CREATE POLICY verified_provider_payments_select_scoped ON public.verified_provider_payments
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_provider_context_for_org(verified_provider_payments.org_id)
      OR public.has_active_org_role(verified_provider_payments.org_id, 'treasurer')
    )
  );

CREATE POLICY verified_provider_payments_insert_provider ON public.verified_provider_payments
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND provider_account_ref = nullif(current_setting('app.provider_account_ref', true), '')
    AND public.has_active_provider_context_for_org(verified_provider_payments.org_id)
  );

CREATE POLICY provider_events_select_scoped ON public.provider_events
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_provider_context_for_org(provider_events.org_id)
      OR public.has_active_org_role(provider_events.org_id, 'treasurer')
    )
  );

CREATE POLICY provider_events_insert_provider ON public.provider_events
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND provider_account_ref = nullif(current_setting('app.provider_account_ref', true), '')
    AND public.has_active_provider_context_for_org(provider_events.org_id)
  );

-- 6. Additive policies on 0003-0005 tables for active provider context and treasurer review triage.
CREATE POLICY memberships_select_provider ON public.memberships
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_provider_context_for_org(memberships.org_id)
  );

CREATE POLICY obligations_select_provider ON public.obligations
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_provider_context_for_org(obligations.org_id)
  );

CREATE POLICY postings_select_provider ON public.postings
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_provider_context_for_org(postings.org_id)
  );

CREATE POLICY postings_insert_provider_qr ON public.postings
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND method = 'simulated_qr'
    AND drawer_id IS NULL
    AND provider_account_ref = nullif(current_setting('app.provider_account_ref', true), '')
    AND operator_person_id = 'SYSTEM_QR_MOCK'
    AND public.has_active_provider_context_for_org(postings.org_id)
  );

CREATE POLICY allocations_select_provider ON public.allocations
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_provider_context_for_org(allocations.org_id)
  );

CREATE POLICY allocations_insert_provider_qr ON public.allocations
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_provider_context_for_org(allocations.org_id)
  );

CREATE POLICY receipts_select_provider ON public.receipts
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_provider_context_for_org(receipts.org_id)
  );

CREATE POLICY receipts_insert_provider_qr ON public.receipts
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND method = 'simulated_qr'
    AND issued_by_person_id = 'SYSTEM_QR_MOCK'
    AND public.has_active_provider_context_for_org(receipts.org_id)
  );

CREATE POLICY posting_audit_select_provider ON public.posting_audit_events
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_provider_context_for_org(posting_audit_events.org_id)
  );

CREATE POLICY posting_audit_insert_provider_qr ON public.posting_audit_events
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND event_type = 'simulated_qr_posted'
    AND actor_person_id = 'SYSTEM_QR_MOCK'
    AND public.has_active_provider_context_for_org(posting_audit_events.org_id)
  );

CREATE POLICY collection_reviews_select_provider ON public.collection_review_items
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_provider_context_for_org(collection_review_items.org_id)
  );

CREATE POLICY collection_reviews_insert_provider_qr ON public.collection_review_items
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND status = 'open'
    AND source_channel = 'simulated_qr'
    AND created_by_person_id = 'SYSTEM_QR_MOCK'
    AND public.has_active_provider_context_for_org(collection_review_items.org_id)
  );

CREATE POLICY collection_reviews_update_treasurer ON public.collection_review_items
  FOR UPDATE TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND status = 'open'
    AND public.has_active_org_role(collection_review_items.org_id, 'treasurer')
  )
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND status = 'resolved'
    AND resolved_by_person_id = nullif(current_setting('app.person_id', true), '')
    AND public.has_active_org_role(collection_review_items.org_id, 'treasurer')
  );

REVOKE ALL ON TABLE
  public.mock_provider_accounts,
  public.payment_attempts,
  public.verified_provider_payments,
  public.provider_events
FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public.is_active_provider_context(TEXT),
  public.has_active_provider_context_for_org(TEXT),
  public.enforce_payment_attempt_invariants(),
  public.enforce_collection_review_update()
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  public.is_active_provider_context(TEXT),
  public.has_active_provider_context_for_org(TEXT)
TO catalina_runtime;

GRANT SELECT ON public.mock_provider_accounts TO catalina_runtime;
GRANT SELECT, INSERT, UPDATE ON public.payment_attempts TO catalina_runtime;
GRANT SELECT, INSERT ON public.verified_provider_payments TO catalina_runtime;
GRANT SELECT, INSERT ON public.provider_events TO catalina_runtime;
GRANT UPDATE ON public.collection_review_items TO catalina_runtime;
