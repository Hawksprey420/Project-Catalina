-- Synthetic 01A fixture data. Idempotent when run once on a fresh migrated database.
INSERT INTO public.catalina_disposable_marker (marker) VALUES ('catalina-01a-disposable');

INSERT INTO public.organizations (id, name) VALUES
  ('A', 'Synthetic Organization A'),
  ('B', 'Synthetic Organization B');

INSERT INTO public.collectors (actor_id, org_id) VALUES
  ('C', 'A'),
  ('D', 'B');

INSERT INTO public.operations (org_id, id, created_by) VALUES
  ('A', 'A1', 'C'),
  ('B', 'B1', 'D');
