ALTER TABLE charity_projects ADD COLUMN cover_url varchar(600),
 ADD COLUMN goal_cents bigint CHECK (goal_cents BETWEEN 1 AND 100000000000),
 ADD COLUMN category_code text CHECK (category_code IN ('living','medical','school','elder','disability','emergency','public'));

ALTER TABLE charity_ledger DROP CONSTRAINT charity_ledger_kind_check;
ALTER TABLE charity_ledger ADD CONSTRAINT charity_ledger_kind_check CHECK (kind IN ('receipt','expense','commitment','release','refund'));
CREATE INDEX charity_ledger_public_order ON charity_ledger(occurred_on DESC,id DESC);

ALTER TABLE charity_requests ADD COLUMN details jsonb;
ALTER TABLE charity_requests ADD CONSTRAINT charity_request_details_check CHECK (
 details IS NULL OR (kind IN ('aid','oversight') AND jsonb_typeof(details)='object')
);

CREATE TABLE charity_follows (
 user_id uuid NOT NULL REFERENCES app_users(id),
 project_id uuid NOT NULL REFERENCES charity_projects(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,project_id)
);
