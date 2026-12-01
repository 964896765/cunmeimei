-- Run with psql as the owner of the dedicated application database.
-- Provision the three named roles with independent credentials before running.
\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF current_user <> 'cunmeimei_migrate'
    OR NOT EXISTS (SELECT 1 FROM pg_database WHERE datname=current_database() AND datdba=current_user::regrole)
  THEN
    RAISE EXCEPTION 'Run as cunmeimei_migrate in its dedicated application database';
  END IF;

  IF (SELECT count(*) FROM pg_roles
      WHERE rolname IN ('cunmeimei_migrate','cunmeimei_runtime','cunmeimei_backup')
        AND rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb
        AND NOT rolreplication AND NOT rolbypassrls) <> 3
    OR pg_has_role('cunmeimei_runtime','cunmeimei_migrate','MEMBER')
    OR pg_has_role('cunmeimei_backup','cunmeimei_migrate','MEMBER')
    OR pg_has_role('cunmeimei_backup','cunmeimei_runtime','MEMBER')
  THEN
    RAISE EXCEPTION 'The application database roles must be independent and unprivileged at cluster level';
  END IF;

  EXECUTE format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM PUBLIC, cunmeimei_runtime, cunmeimei_backup',current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO cunmeimei_runtime, cunmeimei_backup',current_database());
END
$$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC, cunmeimei_runtime, cunmeimei_backup;
GRANT USAGE ON SCHEMA public TO cunmeimei_runtime, cunmeimei_backup;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO cunmeimei_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO cunmeimei_runtime;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public FROM cunmeimei_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO cunmeimei_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO cunmeimei_backup;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON schema_migrations FROM cunmeimei_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON admin_audit_events, charity_audit FROM cunmeimei_runtime;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO cunmeimei_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO cunmeimei_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO cunmeimei_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO cunmeimei_backup;
COMMIT;
