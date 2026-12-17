-- Anwendungsrolle ohne Superuser-Rechte, damit Row Level Security greift.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chacra_app') THEN
    CREATE ROLE chacra_app LOGIN PASSWORD 'change-me';
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO chacra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO chacra_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO chacra_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO chacra_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO chacra_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO chacra_app;
-- Audit-Log: Anwendung darf nur lesen und (über Trigger) einfügen
REVOKE UPDATE, DELETE ON audit_log FROM chacra_app;
