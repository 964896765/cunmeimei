CREATE TABLE admin_review_assignments (
 kind text NOT NULL CHECK (kind ~ '^[a-z]{2,32}$'),
 target_id uuid NOT NULL,
 source_version text NOT NULL,
 assignee_id uuid NOT NULL REFERENCES admin_accounts(id),
 assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (kind,target_id)
);

CREATE INDEX admin_review_assignments_assignee_idx ON admin_review_assignments(assignee_id,kind,target_id);
ALTER TABLE admin_accounts DROP CONSTRAINT admin_accounts_grants_check;
ALTER TABLE admin_accounts ADD CONSTRAINT admin_accounts_grants_check
 CHECK (grants <@ ARRAY['privacy','evidence','charity','analytics','system']::text[]);

CREATE INDEX admin_charity_requests_pending_idx ON charity_requests(updated_at,id)
 WHERE status IN ('submitted','delivery_issue');
CREATE INDEX admin_memorial_halls_pending_idx ON memorial_halls(updated_at,id)
 WHERE status='pending_review';

CREATE INDEX admin_users_created_idx ON app_users(created_at) WHERE status='active';
CREATE INDEX admin_publications_created_idx ON publications(created_at,district) WHERE NOT is_test;
CREATE INDEX admin_services_created_idx ON service_catalog(created_at,district) WHERE NOT is_test;
CREATE INDEX admin_sessions_created_idx ON app_sessions(created_at,user_id);
CREATE INDEX admin_publication_decision_period_idx ON admin_audit_events(created_at,target_id)
 WHERE target_type='publication' AND action IN ('published','rejected');
