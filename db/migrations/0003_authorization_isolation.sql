-- Phase 01C: bind SECURITY DEFINER helpers to session GUCs (anti-oracle), enforce active org status,
-- return strict booleans (COALESCE) when GUCs are unset, and tighten people/memberships/appointments
-- SELECT policies to officer roster roles only.
-- Additive migration preserving 0001_init.sql and 0002_organizations_memberships_terms.sql.

CREATE OR REPLACE FUNCTION public.is_platform_reviewer(p_person_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    p_person_id IS NOT NULL
    AND p_person_id = nullif(current_setting('app.person_id', true), '')
    AND EXISTS (
      SELECT 1 FROM public.people p
      WHERE p.id = p_person_id AND p.is_platform_reviewer = true
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_org_member(p_person_id TEXT, p_org_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    p_person_id IS NOT NULL
    AND p_person_id = nullif(current_setting('app.person_id', true), '')
    AND EXISTS (
      SELECT 1
      FROM public.memberships m
      JOIN public.organizations o ON o.id = m.org_id
      WHERE m.person_id = p_person_id
        AND m.org_id = p_org_id
        AND m.status = 'active'
        AND o.status = 'active'
    ),
    false
  );
$$;

CREATE FUNCTION public.has_active_org_role(p_org_id TEXT, p_role TEXT)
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
        AND a.role = p_role
        AND a.status = 'active'
        AND t.starts_at <= public.catalina_now()
        AND public.catalina_now() < t.ends_at
    ),
    false
  );
$$;

CREATE FUNCTION public.has_active_officer_roster_access(p_org_id TEXT)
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
        AND a.role IN ('org_admin', 'treasurer', 'collector', 'fee_officer')
        AND a.status = 'active'
        AND t.starts_at <= public.catalina_now()
        AND public.catalina_now() < t.ends_at
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_org_admin(p_person_id TEXT, p_org_id TEXT, p_now TIMESTAMPTZ)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  -- Always evaluate against session catalina_now(); ignore caller-supplied p_now.
  SELECT COALESCE(
    p_person_id IS NOT NULL
    AND p_person_id = nullif(current_setting('app.person_id', true), '')
    AND public.has_active_org_role(p_org_id, 'org_admin'),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_org_member_any_status(p_person_id TEXT, p_org_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    p_org_id IS NOT NULL
    AND p_org_id = nullif(current_setting('app.org_id', true), '')
    AND public.has_active_officer_roster_access(p_org_id)
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.person_id = p_person_id
        AND m.org_id = p_org_id
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_visible_request_person(p_person_id TEXT, p_viewer_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    p_viewer_id IS NOT NULL
    AND p_viewer_id = nullif(current_setting('app.person_id', true), '')
    AND public.is_platform_reviewer(p_viewer_id)
    AND EXISTS (
      SELECT 1 FROM public.organization_requests r
      WHERE r.applicant_person_id = p_person_id OR r.reviewer_person_id = p_person_id
    ),
    false
  );
$$;

CREATE FUNCTION public.get_active_org_treasurer_person_id(p_org_id TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_org_id IS NOT NULL
      AND p_org_id = nullif(current_setting('app.org_id', true), '')
      AND public.is_active_org_member(nullif(current_setting('app.person_id', true), ''), p_org_id)
    THEN (
      SELECT m.person_id
      FROM public.appointments a
      JOIN public.memberships m ON m.id = a.membership_id AND m.org_id = a.org_id
      JOIN public.terms t ON t.id = a.term_id AND t.org_id = a.org_id
      WHERE a.org_id = p_org_id
        AND a.role = 'treasurer'
        AND a.status = 'active'
        AND m.status = 'active'
        AND t.starts_at <= public.catalina_now()
        AND public.catalina_now() < t.ends_at
      ORDER BY t.starts_at DESC, a.id ASC
      LIMIT 1
    )
    ELSE NULL
  END;
$$;

DROP POLICY people_select_scoped ON public.people;
CREATE POLICY people_select_scoped ON public.people
  FOR SELECT TO catalina_runtime
  USING (
    id = nullif(current_setting('app.person_id', true), '')
    OR auth_user_id = nullif(current_setting('app.auth_user_id', true), '')
    OR (
      nullif(current_setting('app.org_id', true), '') IS NOT NULL
      AND public.has_active_officer_roster_access(nullif(current_setting('app.org_id', true), ''))
      AND public.is_org_member_any_status(people.id, nullif(current_setting('app.org_id', true), ''))
    )
    OR public.is_visible_request_person(
      people.id,
      nullif(current_setting('app.person_id', true), '')
    )
  );

DROP POLICY memberships_select_scoped ON public.memberships;
CREATE POLICY memberships_select_scoped ON public.memberships
  FOR SELECT TO catalina_runtime
  USING (
    person_id = nullif(current_setting('app.person_id', true), '')
    OR (
      org_id = nullif(current_setting('app.org_id', true), '')
      AND public.has_active_officer_roster_access(memberships.org_id)
    )
  );

DROP POLICY appointments_select_scoped ON public.appointments;
CREATE POLICY appointments_select_scoped ON public.appointments
  FOR SELECT TO catalina_runtime
  USING (
    (
      org_id = nullif(current_setting('app.org_id', true), '')
      AND public.has_active_officer_roster_access(appointments.org_id)
    )
    OR EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.id = appointments.membership_id
        AND m.org_id = appointments.org_id
        AND m.person_id = nullif(current_setting('app.person_id', true), '')
    )
  );

REVOKE ALL ON FUNCTION
  public.has_active_org_role(TEXT, TEXT),
  public.has_active_officer_roster_access(TEXT),
  public.get_active_org_treasurer_person_id(TEXT)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  public.has_active_org_role(TEXT, TEXT),
  public.has_active_officer_roster_access(TEXT),
  public.get_active_org_treasurer_person_id(TEXT)
TO catalina_runtime;
