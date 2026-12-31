-- Phase 01B: organization requests, people, memberships, terms, and appointments.
-- Runs as catalina_migrator inside a transaction. Preserves 0001_init.sql tables and 01A probes.

ALTER TABLE public.organizations
  ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  ADD COLUMN approved_request_id TEXT UNIQUE,
  ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE public.people (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  auth_user_id TEXT UNIQUE REFERENCES auth."user"(id),
  email TEXT NOT NULL UNIQUE CHECK (btrim(email) <> ''),
  display_name TEXT NOT NULL CHECK (btrim(display_name) <> ''),
  is_platform_reviewer BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.organization_requests (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  applicant_person_id TEXT NOT NULL REFERENCES public.people(id),
  operation_key TEXT NOT NULL CHECK (btrim(operation_key) <> ''),
  proposed_org_id TEXT NOT NULL CHECK (btrim(proposed_org_id) <> ''),
  proposed_name TEXT NOT NULL CHECK (btrim(proposed_name) <> ''),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewer_person_id TEXT REFERENCES public.people(id),
  decision_reason TEXT,
  decided_at TIMESTAMPTZ,
  resulting_organization_id TEXT UNIQUE REFERENCES public.organizations(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (applicant_person_id, operation_key),
  CHECK (
    (status = 'pending' AND reviewer_person_id IS NULL AND decided_at IS NULL AND resulting_organization_id IS NULL)
    OR (status = 'approved' AND reviewer_person_id IS NOT NULL AND reviewer_person_id <> applicant_person_id AND decided_at IS NOT NULL AND resulting_organization_id IS NOT NULL)
    OR (status = 'rejected' AND reviewer_person_id IS NOT NULL AND reviewer_person_id <> applicant_person_id AND decided_at IS NOT NULL AND decision_reason IS NOT NULL AND btrim(decision_reason) <> '' AND resulting_organization_id IS NULL)
  )
);

ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_approved_request_fk
  FOREIGN KEY (approved_request_id) REFERENCES public.organization_requests(id);

CREATE TABLE public.organization_request_audit (
  id BIGSERIAL PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES public.organization_requests(id),
  action TEXT NOT NULL CHECK (action IN ('submitted', 'approved', 'rejected')),
  actor_person_id TEXT NOT NULL REFERENCES public.people(id),
  reason TEXT,
  resulting_organization_id TEXT REFERENCES public.organizations(id),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.memberships (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  person_id TEXT NOT NULL REFERENCES public.people(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, person_id),
  UNIQUE (id, org_id)
);

CREATE TABLE public.terms (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  label TEXT NOT NULL CHECK (btrim(label) <> ''),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (starts_at < ends_at),
  UNIQUE (id, org_id)
);

CREATE TABLE public.appointments (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  membership_id TEXT NOT NULL,
  term_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('org_admin', 'treasurer', 'collector', 'fee_officer', 'activity_reviewer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  assigned_by_person_id TEXT NOT NULL REFERENCES public.people(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (membership_id, org_id) REFERENCES public.memberships(id, org_id),
  FOREIGN KEY (term_id, org_id) REFERENCES public.terms(id, org_id),
  UNIQUE (membership_id, term_id, role)
);

-- Terminal approval or rejection decisions cannot be overwritten at the database boundary.
CREATE FUNCTION public.enforce_org_request_terminal_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'Terminal organization request decision is immutable'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_org_request_terminal_immutable
  BEFORE UPDATE ON public.organization_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_org_request_terminal_immutable();

-- Serialize and reject overlapping active exclusive appointments (treasurer) per organization.
CREATE FUNCTION public.enforce_exclusive_appointment_no_overlap()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  new_start TIMESTAMPTZ;
  new_end TIMESTAMPTZ;
  conflict_count INT;
BEGIN
  IF NEW.status <> 'active' OR NEW.role <> 'treasurer' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('catalina_excl_appt:' || NEW.org_id || ':' || NEW.role));

  SELECT t.starts_at, t.ends_at
    INTO new_start, new_end
  FROM public.terms t
  WHERE t.id = NEW.term_id AND t.org_id = NEW.org_id;

  IF new_start IS NULL THEN
    RAISE EXCEPTION 'Term not found for organization' USING ERRCODE = '23503';
  END IF;

  SELECT count(*)
    INTO conflict_count
  FROM public.appointments a
  JOIN public.terms t ON t.id = a.term_id AND t.org_id = a.org_id
  WHERE a.org_id = NEW.org_id
    AND a.role = NEW.role
    AND a.status = 'active'
    AND a.id <> NEW.id
    AND tstzrange(t.starts_at, t.ends_at, '[)') && tstzrange(new_start, new_end, '[)');

  IF conflict_count > 0 THEN
    RAISE EXCEPTION 'Overlapping active % appointment for organization %', NEW.role, NEW.org_id
      USING ERRCODE = '23P01';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_exclusive_appointment_no_overlap
  BEFORE INSERT OR UPDATE ON public.appointments
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_exclusive_appointment_no_overlap();

-- Force RLS on every new public table so 01A pre-flight stays clean.
ALTER TABLE public.people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.people FORCE ROW LEVEL SECURITY;

ALTER TABLE public.organization_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_requests FORCE ROW LEVEL SECURITY;

ALTER TABLE public.organization_request_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_request_audit FORCE ROW LEVEL SECURITY;

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships FORCE ROW LEVEL SECURITY;

ALTER TABLE public.terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terms FORCE ROW LEVEL SECURITY;

ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments FORCE ROW LEVEL SECURITY;

CREATE POLICY people_migrator ON public.people
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY org_requests_migrator ON public.organization_requests
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY org_request_audit_migrator ON public.organization_request_audit
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY memberships_migrator ON public.memberships
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY terms_migrator ON public.terms
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);
CREATE POLICY appointments_migrator ON public.appointments
  FOR ALL TO catalina_migrator USING (true) WITH CHECK (true);

-- Non-recursive SECURITY DEFINER helpers for RLS evaluation under FORCE RLS.
CREATE FUNCTION public.catalina_now()
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(nullif(current_setting('app.now', true), '')::timestamptz, now());
$$;

CREATE FUNCTION public.is_platform_reviewer(p_person_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.people p
    WHERE p.id = p_person_id AND p.is_platform_reviewer = true
  );
$$;

CREATE FUNCTION public.is_active_org_member(p_person_id TEXT, p_org_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.person_id = p_person_id
      AND m.org_id = p_org_id
      AND m.status = 'active'
  );
$$;

CREATE FUNCTION public.is_active_org_admin(p_person_id TEXT, p_org_id TEXT, p_now TIMESTAMPTZ)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.appointments a
    JOIN public.memberships m ON m.id = a.membership_id AND m.org_id = a.org_id
    JOIN public.terms t ON t.id = a.term_id AND t.org_id = a.org_id
    WHERE m.person_id = p_person_id
      AND m.status = 'active'
      AND a.org_id = p_org_id
      AND a.role = 'org_admin'
      AND a.status = 'active'
      AND t.starts_at <= p_now
      AND p_now < t.ends_at
  );
$$;

CREATE FUNCTION public.is_org_member_any_status(p_person_id TEXT, p_org_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.person_id = p_person_id
      AND m.org_id = p_org_id
  );
$$;

CREATE FUNCTION public.is_visible_request_person(p_person_id TEXT, p_viewer_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_platform_reviewer(p_viewer_id) AND EXISTS (
    SELECT 1 FROM public.organization_requests r
    WHERE r.applicant_person_id = p_person_id OR r.reviewer_person_id = p_person_id
  );
$$;

CREATE POLICY people_select_scoped ON public.people
  FOR SELECT TO catalina_runtime
  USING (
    id = nullif(current_setting('app.person_id', true), '')
    OR auth_user_id = nullif(current_setting('app.auth_user_id', true), '')
    OR (
      nullif(current_setting('app.org_id', true), '') IS NOT NULL
      AND public.is_active_org_member(
        nullif(current_setting('app.person_id', true), ''),
        nullif(current_setting('app.org_id', true), '')
      )
      AND public.is_org_member_any_status(
        people.id,
        nullif(current_setting('app.org_id', true), '')
      )
    )
    OR public.is_visible_request_person(
      people.id,
      nullif(current_setting('app.person_id', true), '')
    )
  );

-- Extend organizations policies while keeping 01A collector policy intact.
CREATE POLICY org_select_member ON public.organizations
  FOR SELECT TO catalina_runtime
  USING (
    public.is_active_org_member(
      nullif(current_setting('app.person_id', true), ''),
      organizations.id
    )
    OR (
      public.is_platform_reviewer(nullif(current_setting('app.person_id', true), ''))
      AND organizations.approved_request_id IS NOT NULL
    )
  );

CREATE POLICY org_insert_reviewer ON public.organizations
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    public.is_platform_reviewer(nullif(current_setting('app.person_id', true), ''))
    AND approved_request_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.organization_requests r
      WHERE r.id = organizations.approved_request_id
        AND r.status = 'pending'
        AND r.proposed_org_id = organizations.id
        AND r.proposed_name = organizations.name
        AND r.applicant_person_id <> nullif(current_setting('app.person_id', true), '')
    )
  );

CREATE POLICY org_requests_select_scoped ON public.organization_requests
  FOR SELECT TO catalina_runtime
  USING (
    applicant_person_id = nullif(current_setting('app.person_id', true), '')
    OR public.is_platform_reviewer(nullif(current_setting('app.person_id', true), ''))
  );

CREATE POLICY org_requests_insert_applicant ON public.organization_requests
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    applicant_person_id = nullif(current_setting('app.person_id', true), '')
    AND status = 'pending'
    AND reviewer_person_id IS NULL
    AND decided_at IS NULL
    AND resulting_organization_id IS NULL
  );

CREATE POLICY org_requests_update_reviewer ON public.organization_requests
  FOR UPDATE TO catalina_runtime
  USING (
    public.is_platform_reviewer(nullif(current_setting('app.person_id', true), ''))
    AND applicant_person_id <> nullif(current_setting('app.person_id', true), '')
  )
  WITH CHECK (
    public.is_platform_reviewer(nullif(current_setting('app.person_id', true), ''))
    AND reviewer_person_id = nullif(current_setting('app.person_id', true), '')
    AND applicant_person_id <> reviewer_person_id
  );

CREATE POLICY org_request_audit_select_scoped ON public.organization_request_audit
  FOR SELECT TO catalina_runtime
  USING (
    public.is_platform_reviewer(nullif(current_setting('app.person_id', true), ''))
    OR EXISTS (
      SELECT 1 FROM public.organization_requests r
      WHERE r.id = organization_request_audit.request_id
        AND r.applicant_person_id = nullif(current_setting('app.person_id', true), '')
    )
  );

CREATE POLICY org_request_audit_insert_scoped ON public.organization_request_audit
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    actor_person_id = nullif(current_setting('app.person_id', true), '')
    AND (
      (
        action = 'submitted'
        AND EXISTS (
          SELECT 1 FROM public.organization_requests r
          WHERE r.id = organization_request_audit.request_id
            AND r.applicant_person_id = actor_person_id
        )
      )
      OR (
        action IN ('approved', 'rejected')
        AND public.is_platform_reviewer(actor_person_id)
      )
    )
  );

CREATE POLICY memberships_select_scoped ON public.memberships
  FOR SELECT TO catalina_runtime
  USING (
    person_id = nullif(current_setting('app.person_id', true), '')
    OR (
      org_id = nullif(current_setting('app.org_id', true), '')
      AND public.is_active_org_member(
        nullif(current_setting('app.person_id', true), ''),
        memberships.org_id
      )
    )
  );

CREATE POLICY memberships_insert_admin ON public.memberships
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.is_active_org_admin(
      nullif(current_setting('app.person_id', true), ''),
      memberships.org_id,
      public.catalina_now()
    )
  );

CREATE POLICY memberships_update_admin ON public.memberships
  FOR UPDATE TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.is_active_org_admin(
      nullif(current_setting('app.person_id', true), ''),
      memberships.org_id,
      public.catalina_now()
    )
  )
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.is_active_org_admin(
      nullif(current_setting('app.person_id', true), ''),
      memberships.org_id,
      public.catalina_now()
    )
  );

CREATE POLICY terms_select_scoped ON public.terms
  FOR SELECT TO catalina_runtime
  USING (
    (
      org_id = nullif(current_setting('app.org_id', true), '')
      AND public.is_active_org_member(
        nullif(current_setting('app.person_id', true), ''),
        terms.org_id
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.appointments a
      JOIN public.memberships m ON m.id = a.membership_id AND m.org_id = a.org_id
      WHERE a.term_id = terms.id
        AND a.org_id = terms.org_id
        AND m.person_id = nullif(current_setting('app.person_id', true), '')
    )
  );

CREATE POLICY terms_insert_admin ON public.terms
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.is_active_org_admin(
      nullif(current_setting('app.person_id', true), ''),
      terms.org_id,
      public.catalina_now()
    )
  );

CREATE POLICY appointments_select_scoped ON public.appointments
  FOR SELECT TO catalina_runtime
  USING (
    (
      org_id = nullif(current_setting('app.org_id', true), '')
      AND public.is_active_org_member(
        nullif(current_setting('app.person_id', true), ''),
        appointments.org_id
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.id = appointments.membership_id
        AND m.org_id = appointments.org_id
        AND m.person_id = nullif(current_setting('app.person_id', true), '')
    )
  );

CREATE POLICY appointments_insert_admin ON public.appointments
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND assigned_by_person_id = nullif(current_setting('app.person_id', true), '')
    AND public.is_active_org_admin(
      nullif(current_setting('app.person_id', true), ''),
      appointments.org_id,
      public.catalina_now()
    )
  );

CREATE POLICY appointments_update_admin ON public.appointments
  FOR UPDATE TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.is_active_org_admin(
      nullif(current_setting('app.person_id', true), ''),
      appointments.org_id,
      public.catalina_now()
    )
  )
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND public.is_active_org_admin(
      nullif(current_setting('app.person_id', true), ''),
      appointments.org_id,
      public.catalina_now()
    )
  );

REVOKE ALL ON TABLE
  public.people,
  public.organization_requests,
  public.organization_request_audit,
  public.memberships,
  public.terms,
  public.appointments
FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public.catalina_now(),
  public.is_platform_reviewer(TEXT),
  public.is_active_org_member(TEXT, TEXT),
  public.is_org_member_any_status(TEXT, TEXT),
  public.is_active_org_admin(TEXT, TEXT, TIMESTAMPTZ),
  public.is_visible_request_person(TEXT, TEXT),
  public.enforce_org_request_terminal_immutable(),
  public.enforce_exclusive_appointment_no_overlap()
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  public.catalina_now(),
  public.is_platform_reviewer(TEXT),
  public.is_active_org_member(TEXT, TEXT),
  public.is_org_member_any_status(TEXT, TEXT),
  public.is_active_org_admin(TEXT, TEXT, TIMESTAMPTZ),
  public.is_visible_request_person(TEXT, TEXT)
TO catalina_runtime;

GRANT SELECT ON public.people TO catalina_runtime;
GRANT INSERT ON public.organizations TO catalina_runtime;
GRANT SELECT, INSERT, UPDATE ON public.organization_requests TO catalina_runtime;
GRANT SELECT, INSERT ON public.organization_request_audit TO catalina_runtime;
GRANT USAGE, SELECT ON SEQUENCE public.organization_request_audit_id_seq TO catalina_runtime;
GRANT SELECT, INSERT, UPDATE ON public.memberships TO catalina_runtime;
GRANT SELECT, INSERT ON public.terms TO catalina_runtime;
GRANT SELECT, INSERT, UPDATE ON public.appointments TO catalina_runtime;
