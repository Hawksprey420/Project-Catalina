-- Phase 01D: SRC-01a authority facts, versioned charge definitions, immutable obligations,
-- and durable fee issuance batches with partial-retry recovery.
-- Additive migration preserving 0001_init.sql, 0002, and 0003.

CREATE FUNCTION public.has_active_financial_officer_access(p_org_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    p_org_id IS NOT NULL
    AND p_org_id = nullif(current_setting('app.org_id', true), '')
    AND nullif(current_setting('app.person_id', true), '') IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.appointments a
      JOIN public.memberships m ON m.id = a.membership_id AND m.org_id = a.org_id
      JOIN public.organizations o ON o.id = m.org_id
      JOIN public.terms t ON t.id = a.term_id AND t.org_id = a.org_id
      WHERE m.person_id = nullif(current_setting('app.person_id', true), '')
        AND m.status = 'active'
        AND o.status = 'active'
        AND a.org_id = p_org_id
        AND a.role IN ('fee_officer', 'collector', 'treasurer')
        AND a.status = 'active'
        AND t.starts_at <= public.catalina_now()
        AND public.catalina_now() < t.ends_at
    ),
    false
  );
$$;

CREATE TABLE public.organization_authority_facts (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  term_id TEXT NOT NULL,
  fact_type TEXT NOT NULL CHECK (
    fact_type IN (
      'accreditation',
      'revalidation',
      'fee_approval',
      'fee_increase_plebiscite',
      'fee_increase_usg_confirmation'
    )
  ),
  status TEXT NOT NULL CHECK (status IN ('verified', 'pending', 'rejected', 'revoked')),
  reference_code TEXT NOT NULL CHECK (btrim(reference_code) <> ''),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (term_id, org_id) REFERENCES public.terms(id, org_id),
  UNIQUE (id, org_id)
);

CREATE TABLE public.charge_families (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  code TEXT NOT NULL CHECK (btrim(code) <> ''),
  title TEXT NOT NULL CHECK (btrim(title) <> ''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, code),
  UNIQUE (id, org_id)
);

CREATE TABLE public.charge_versions (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  family_id TEXT NOT NULL,
  term_id TEXT NOT NULL,
  version_number INT NOT NULL CHECK (version_number > 0),
  currency TEXT NOT NULL CHECK (currency = 'PHP'),
  amount_centavos INT NOT NULL CHECK (amount_centavos > 0 AND amount_centavos <= 100000000),
  accreditation_fact_id TEXT NOT NULL,
  revalidation_fact_id TEXT NOT NULL,
  fee_approval_fact_id TEXT NOT NULL,
  increase_plebiscite_fact_id TEXT,
  increase_usg_confirmation_fact_id TEXT,
  approved_by_person_id TEXT NOT NULL REFERENCES public.people(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (family_id, org_id) REFERENCES public.charge_families(id, org_id),
  FOREIGN KEY (term_id, org_id) REFERENCES public.terms(id, org_id),
  FOREIGN KEY (accreditation_fact_id, org_id) REFERENCES public.organization_authority_facts(id, org_id),
  FOREIGN KEY (revalidation_fact_id, org_id) REFERENCES public.organization_authority_facts(id, org_id),
  FOREIGN KEY (fee_approval_fact_id, org_id) REFERENCES public.organization_authority_facts(id, org_id),
  FOREIGN KEY (increase_plebiscite_fact_id, org_id) REFERENCES public.organization_authority_facts(id, org_id),
  FOREIGN KEY (increase_usg_confirmation_fact_id, org_id) REFERENCES public.organization_authority_facts(id, org_id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, family_id, version_number),
  UNIQUE (org_id, family_id, term_id)
);

CREATE TABLE public.obligations (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  family_id TEXT NOT NULL,
  term_id TEXT NOT NULL,
  charge_version_id TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency = 'PHP'),
  amount_centavos INT NOT NULL CHECK (amount_centavos > 0 AND amount_centavos <= 100000000),
  issued_by_person_id TEXT NOT NULL REFERENCES public.people(id),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (family_id, org_id) REFERENCES public.charge_families(id, org_id),
  FOREIGN KEY (term_id, org_id) REFERENCES public.terms(id, org_id),
  FOREIGN KEY (charge_version_id, org_id) REFERENCES public.charge_versions(id, org_id),
  FOREIGN KEY (membership_id, org_id) REFERENCES public.memberships(id, org_id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, family_id, term_id, membership_id)
);

CREATE TABLE public.fee_issuance_batches (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  charge_version_id TEXT NOT NULL,
  operation_key TEXT NOT NULL CHECK (btrim(operation_key) <> ''),
  target_fingerprint TEXT NOT NULL CHECK (btrim(target_fingerprint) <> ''),
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'partial', 'completed')),
  issued_by_person_id TEXT NOT NULL REFERENCES public.people(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  FOREIGN KEY (charge_version_id, org_id) REFERENCES public.charge_versions(id, org_id),
  UNIQUE (org_id, operation_key),
  UNIQUE (id, org_id)
);

CREATE TABLE public.fee_issuance_batch_items (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  batch_id TEXT NOT NULL,
  target_membership_id TEXT NOT NULL CHECK (btrim(target_membership_id) <> ''),
  outcome TEXT NOT NULL CHECK (outcome IN ('issued', 'already_issued', 'skipped_inactive', 'invalid', 'failed')),
  obligation_id TEXT,
  reason TEXT,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (batch_id, org_id) REFERENCES public.fee_issuance_batches(id, org_id),
  FOREIGN KEY (obligation_id, org_id) REFERENCES public.obligations(id, org_id),
  UNIQUE (batch_id, target_membership_id),
  CHECK (
    (outcome IN ('issued', 'already_issued') AND obligation_id IS NOT NULL)
    OR (outcome IN ('skipped_inactive', 'invalid', 'failed') AND obligation_id IS NULL)
  )
);

-- Verify SRC-01a facts match org/term/type/verified status and require increase approvals above prior max.
CREATE FUNCTION public.enforce_charge_version_authority()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  new_starts_at TIMESTAMPTZ;
  prev_rate INT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('catalina_charge_ver:' || NEW.org_id || ':' || NEW.family_id));

  SELECT t.starts_at
    INTO new_starts_at
  FROM public.terms t
  WHERE t.id = NEW.term_id
    AND t.org_id = NEW.org_id;

  IF new_starts_at IS NULL THEN
    RAISE EXCEPTION 'Term % not found for org %', NEW.term_id, NEW.org_id
      USING ERRCODE = '23503';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.organization_authority_facts f
    WHERE f.id = NEW.accreditation_fact_id
      AND f.org_id = NEW.org_id
      AND f.term_id = NEW.term_id
      AND f.fact_type = 'accreditation'
      AND f.status = 'verified'
  ) THEN
    RAISE EXCEPTION 'Verified accreditation fact required for org % term %', NEW.org_id, NEW.term_id
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.organization_authority_facts f
    WHERE f.id = NEW.revalidation_fact_id
      AND f.org_id = NEW.org_id
      AND f.term_id = NEW.term_id
      AND f.fact_type = 'revalidation'
      AND f.status = 'verified'
  ) THEN
    RAISE EXCEPTION 'Verified revalidation fact required for org % term %', NEW.org_id, NEW.term_id
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.organization_authority_facts f
    WHERE f.id = NEW.fee_approval_fact_id
      AND f.org_id = NEW.org_id
      AND f.term_id = NEW.term_id
      AND f.fact_type = 'fee_approval'
      AND f.status = 'verified'
  ) THEN
    RAISE EXCEPTION 'Verified fee_approval fact required for org % term %', NEW.org_id, NEW.term_id
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.increase_plebiscite_fact_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.organization_authority_facts f
    WHERE f.id = NEW.increase_plebiscite_fact_id
      AND f.org_id = NEW.org_id
      AND f.term_id = NEW.term_id
      AND f.fact_type = 'fee_increase_plebiscite'
      AND f.status = 'verified'
  ) THEN
    RAISE EXCEPTION 'Verified fee_increase_plebiscite fact required for org % term %', NEW.org_id, NEW.term_id
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.increase_usg_confirmation_fact_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.organization_authority_facts f
    WHERE f.id = NEW.increase_usg_confirmation_fact_id
      AND f.org_id = NEW.org_id
      AND f.term_id = NEW.term_id
      AND f.fact_type = 'fee_increase_usg_confirmation'
      AND f.status = 'verified'
  ) THEN
    RAISE EXCEPTION 'Verified fee_increase_usg_confirmation fact required for org % term %', NEW.org_id, NEW.term_id
      USING ERRCODE = 'P0001';
  END IF;

  -- Check chronologically preceding term/version rate to catch decrease-then-increase.
  SELECT cv.amount_centavos
    INTO prev_rate
  FROM public.charge_versions cv
  JOIN public.terms t ON t.id = cv.term_id AND t.org_id = cv.org_id
  WHERE cv.org_id = NEW.org_id
    AND cv.family_id = NEW.family_id
    AND t.starts_at <= new_starts_at
  ORDER BY t.starts_at DESC, cv.version_number DESC
  LIMIT 1;

  IF prev_rate IS NOT NULL AND NEW.amount_centavos > prev_rate THEN
    IF NEW.increase_plebiscite_fact_id IS NULL OR NEW.increase_usg_confirmation_fact_id IS NULL THEN
      RAISE EXCEPTION 'Fee increase above prior rate % requires verified plebiscite and USG confirmation', prev_rate
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Prevent out-of-order backfill of a lower earlier term beneath an unapproved higher later term.
  IF EXISTS (
    SELECT 1
    FROM public.charge_versions cv
    JOIN public.terms t ON t.id = cv.term_id AND t.org_id = cv.org_id
    WHERE cv.org_id = NEW.org_id
      AND cv.family_id = NEW.family_id
      AND t.starts_at > new_starts_at
      AND cv.amount_centavos > NEW.amount_centavos
      AND (cv.increase_plebiscite_fact_id IS NULL OR cv.increase_usg_confirmation_fact_id IS NULL)
  ) THEN
    RAISE EXCEPTION 'Cannot backfill lower rate % before an unapproved higher future charge version', NEW.amount_centavos
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_charge_versions_validate_authority
  BEFORE INSERT ON public.charge_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_charge_version_authority();

CREATE FUNCTION public.enforce_fee_record_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME
    USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER trg_charge_versions_immutable
  BEFORE UPDATE OR DELETE ON public.charge_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_fee_record_immutable();

-- Pin obligation rate, currency, family, and term to the approved charge version and require active membership.
CREATE FUNCTION public.enforce_obligation_pin_and_active_member()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  mem_status TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.charge_versions cv
    WHERE cv.id = NEW.charge_version_id
      AND cv.org_id = NEW.org_id
      AND cv.family_id = NEW.family_id
      AND cv.term_id = NEW.term_id
      AND cv.currency = NEW.currency
      AND cv.amount_centavos = NEW.amount_centavos
  ) THEN
    RAISE EXCEPTION 'Obligation must match pinned charge version attributes'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT m.status
    INTO mem_status
  FROM public.memberships m
  WHERE m.id = NEW.membership_id
    AND m.org_id = NEW.org_id;

  IF mem_status IS NULL OR mem_status <> 'active' THEN
    RAISE EXCEPTION 'Cannot issue obligation to inactive or unknown membership %', NEW.membership_id
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_obligations_validate_and_pin
  BEFORE INSERT ON public.obligations
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_obligation_pin_and_active_member();

CREATE TRIGGER trg_obligations_immutable
  BEFORE UPDATE OR DELETE ON public.obligations
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_fee_record_immutable();

ALTER TABLE public.organization_authority_facts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_authority_facts FORCE ROW LEVEL SECURITY;

ALTER TABLE public.charge_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.charge_families FORCE ROW LEVEL SECURITY;

ALTER TABLE public.charge_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.charge_versions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.obligations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obligations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.fee_issuance_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fee_issuance_batches FORCE ROW LEVEL SECURITY;

ALTER TABLE public.fee_issuance_batch_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fee_issuance_batch_items FORCE ROW LEVEL SECURITY;

CREATE POLICY authority_facts_migrator ON public.organization_authority_facts
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY charge_families_migrator ON public.charge_families
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY charge_versions_migrator ON public.charge_versions
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY obligations_migrator ON public.obligations
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY fee_batches_migrator ON public.fee_issuance_batches
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY fee_batch_items_migrator ON public.fee_issuance_batch_items
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);

CREATE POLICY authority_facts_select_member ON public.organization_authority_facts
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), organization_authority_facts.org_id)
  );

CREATE POLICY charge_families_select_member ON public.charge_families
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), charge_families.org_id)
  );

CREATE POLICY charge_families_insert_fee_officer ON public.charge_families
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_org_role(charge_families.org_id, 'fee_officer')
  );

CREATE POLICY charge_versions_select_member ON public.charge_versions
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), charge_versions.org_id)
  );

CREATE POLICY charge_versions_insert_fee_officer ON public.charge_versions
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND approved_by_person_id = nullif(current_setting('app.person_id', true), '')
    AND public.has_active_org_role(charge_versions.org_id, 'fee_officer')
  );

CREATE POLICY obligations_select_scoped ON public.obligations
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_financial_officer_access(obligations.org_id)
      OR (
        public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), obligations.org_id)
        AND EXISTS (
          SELECT 1 FROM public.memberships m
          WHERE m.id = obligations.membership_id
            AND m.org_id = obligations.org_id
            AND m.person_id = nullif(current_setting('app.person_id', true), '')
            AND m.status = 'active'
        )
      )
    )
  );

CREATE POLICY obligations_insert_fee_officer ON public.obligations
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND issued_by_person_id = nullif(current_setting('app.person_id', true), '')
    AND public.has_active_org_role(obligations.org_id, 'fee_officer')
  );

CREATE POLICY fee_batches_select_scoped ON public.fee_issuance_batches
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_org_role(fee_issuance_batches.org_id, 'fee_officer')
      OR public.has_active_org_role(fee_issuance_batches.org_id, 'treasurer')
    )
  );

CREATE POLICY fee_batches_insert_fee_officer ON public.fee_issuance_batches
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND issued_by_person_id = nullif(current_setting('app.person_id', true), '')
    AND public.has_active_org_role(fee_issuance_batches.org_id, 'fee_officer')
  );

CREATE POLICY fee_batches_update_fee_officer ON public.fee_issuance_batches
  FOR UPDATE TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_org_role(fee_issuance_batches.org_id, 'fee_officer')
  )
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_org_role(fee_issuance_batches.org_id, 'fee_officer')
  );

CREATE POLICY fee_batch_items_select_scoped ON public.fee_issuance_batch_items
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND (
      public.has_active_org_role(fee_issuance_batch_items.org_id, 'fee_officer')
      OR public.has_active_org_role(fee_issuance_batch_items.org_id, 'treasurer')
    )
  );

CREATE POLICY fee_batch_items_insert_fee_officer ON public.fee_issuance_batch_items
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_org_role(fee_issuance_batch_items.org_id, 'fee_officer')
  );

CREATE POLICY fee_batch_items_update_fee_officer ON public.fee_issuance_batch_items
  FOR UPDATE TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_org_role(fee_issuance_batch_items.org_id, 'fee_officer')
  )
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_org_role(fee_issuance_batch_items.org_id, 'fee_officer')
  );

REVOKE ALL ON TABLE
  public.organization_authority_facts,
  public.charge_families,
  public.charge_versions,
  public.obligations,
  public.fee_issuance_batches,
  public.fee_issuance_batch_items
FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public.has_active_financial_officer_access(TEXT),
  public.enforce_charge_version_authority(),
  public.enforce_fee_record_immutable(),
  public.enforce_obligation_pin_and_active_member()
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.has_active_financial_officer_access(TEXT) TO catalina_runtime;

GRANT SELECT ON public.organization_authority_facts TO catalina_runtime;
GRANT SELECT, INSERT ON public.charge_families TO catalina_runtime;
GRANT SELECT, INSERT ON public.charge_versions TO catalina_runtime;
GRANT SELECT, INSERT ON public.obligations TO catalina_runtime;
GRANT SELECT, INSERT, UPDATE ON public.fee_issuance_batches TO catalina_runtime;
GRANT SELECT, INSERT, UPDATE ON public.fee_issuance_batch_items TO catalina_runtime;
