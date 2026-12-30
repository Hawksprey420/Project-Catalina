-- Initial schema for Project Catalina 01A. Runs as catalina_migrator inside a transaction.

CREATE TABLE public.catalina_disposable_marker (
  marker TEXT PRIMARY KEY CHECK (marker = 'catalina-01a-disposable')
);

CREATE TABLE public.schema_migrations (
  filename TEXT PRIMARY KEY CHECK (btrim(filename) <> ''),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.organizations (
  id TEXT PRIMARY KEY CHECK (btrim(id) <> ''),
  name TEXT NOT NULL CHECK (btrim(name) <> '')
);

CREATE TABLE public.collectors (
  actor_id TEXT NOT NULL CHECK (btrim(actor_id) <> ''),
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  PRIMARY KEY (actor_id, org_id)
);

CREATE TABLE public.operations (
  org_id TEXT NOT NULL REFERENCES public.organizations(id),
  id TEXT NOT NULL CHECK (btrim(id) <> ''),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (created_by, org_id) REFERENCES public.collectors(actor_id, org_id)
);

-- Force RLS on every public table so even accidental owner queries cannot bypass policies silently.
ALTER TABLE public.catalina_disposable_marker ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalina_disposable_marker FORCE ROW LEVEL SECURITY;

ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schema_migrations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.collectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collectors FORCE ROW LEVEL SECURITY;

ALTER TABLE public.operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operations FORCE ROW LEVEL SECURITY;

-- Allow catalina_migrator to run migrations and synthetic seeds under FORCE RLS.
CREATE POLICY disposable_marker_migrator ON public.catalina_disposable_marker
  FOR ALL TO catalina_migrator
  USING (true) WITH CHECK (true);

CREATE POLICY schema_migrations_migrator ON public.schema_migrations
  FOR ALL TO catalina_migrator
  USING (true) WITH CHECK (true);

CREATE POLICY organizations_migrator ON public.organizations
  FOR ALL TO catalina_migrator
  USING (true) WITH CHECK (true);

CREATE POLICY collectors_migrator ON public.collectors
  FOR ALL TO catalina_migrator
  USING (true) WITH CHECK (true);

CREATE POLICY operations_migrator ON public.operations
  FOR ALL TO catalina_migrator
  USING (true) WITH CHECK (true);

-- Transaction-local context is set via set_config('app.actor_id', ..., true) and set_config('app.org_id', ..., true).
CREATE POLICY org_select_scoped ON public.organizations
  FOR SELECT TO catalina_runtime
  USING (
    id = nullif(current_setting('app.org_id', true), '')
    AND EXISTS (
      SELECT 1 FROM public.collectors c
      WHERE c.org_id = organizations.id
        AND c.actor_id = nullif(current_setting('app.actor_id', true), '')
    )
  );

CREATE POLICY collectors_select_scoped ON public.collectors
  FOR SELECT TO catalina_runtime
  USING (
    actor_id = nullif(current_setting('app.actor_id', true), '')
    AND org_id = nullif(current_setting('app.org_id', true), '')
  );

CREATE POLICY operations_select_scoped ON public.operations
  FOR SELECT TO catalina_runtime
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND EXISTS (
      SELECT 1 FROM public.collectors c
      WHERE c.org_id = operations.org_id
        AND c.actor_id = nullif(current_setting('app.actor_id', true), '')
    )
  );

CREATE POLICY operations_insert_scoped ON public.operations
  FOR INSERT TO catalina_runtime
  WITH CHECK (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND created_by = nullif(current_setting('app.actor_id', true), '')
    AND EXISTS (
      SELECT 1 FROM public.collectors c
      WHERE c.org_id = operations.org_id
        AND c.actor_id = nullif(current_setting('app.actor_id', true), '')
    )
  );

REVOKE ALL ON TABLE
  public.catalina_disposable_marker,
  public.schema_migrations,
  public.organizations,
  public.collectors,
  public.operations
FROM PUBLIC;

GRANT SELECT ON public.catalina_disposable_marker TO catalina_runtime;
GRANT SELECT ON public.organizations, public.collectors TO catalina_runtime;
GRANT SELECT, INSERT ON public.operations TO catalina_runtime;

-- Allow catalina_runtime to verify the disposable marker without modifying it.
CREATE POLICY disposable_marker_read ON public.catalina_disposable_marker
  FOR SELECT TO catalina_runtime
  USING (marker = 'catalina-01a-disposable');

-- Better Auth 1.7.32 core tables live in the isolated auth schema, separate from public RLS tables.
CREATE TABLE auth."user" (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  "emailVerified" BOOLEAN NOT NULL,
  image TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL,
  "updatedAt" TIMESTAMPTZ NOT NULL
);

CREATE TABLE auth."session" (
  id TEXT PRIMARY KEY,
  "expiresAt" TIMESTAMPTZ NOT NULL,
  token TEXT NOT NULL UNIQUE,
  "createdAt" TIMESTAMPTZ NOT NULL,
  "updatedAt" TIMESTAMPTZ NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "userId" TEXT NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE
);

CREATE TABLE auth."account" (
  id TEXT PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  "accessToken" TEXT,
  "refreshToken" TEXT,
  "idToken" TEXT,
  "accessTokenExpiresAt" TIMESTAMPTZ,
  "refreshTokenExpiresAt" TIMESTAMPTZ,
  scope TEXT,
  password TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL,
  "updatedAt" TIMESTAMPTZ NOT NULL
);

CREATE TABLE auth."verification" (
  id TEXT PRIMARY KEY,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL,
  "updatedAt" TIMESTAMPTZ NOT NULL
);

REVOKE ALL ON ALL TABLES IN SCHEMA auth FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO catalina_runtime;
