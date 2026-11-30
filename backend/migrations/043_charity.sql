ALTER TABLE admin_accounts DROP CONSTRAINT admin_accounts_grants_check;
ALTER TABLE admin_accounts ADD CONSTRAINT admin_accounts_grants_check
 CHECK (grants <@ ARRAY['privacy','evidence','charity']::text[]);

CREATE TABLE charity_projects (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 title varchar(80) NOT NULL,
 purpose varchar(500) NOT NULL,
 partner varchar(120) NOT NULL,
 source varchar(240) NOT NULL,
 partner_url varchar(600) NOT NULL,
 donation_url varchar(600),
 aid_region varchar(60),
 status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
 result varchar(600),
 result_url varchar(600),
 created_at timestamptz NOT NULL DEFAULT now(),
 closed_at timestamptz,
 UNIQUE(partner_url,title),
 CHECK ((status='closed')=(result IS NOT NULL AND result_url IS NOT NULL AND closed_at IS NOT NULL))
);

CREATE TABLE charity_votes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES charity_projects(id),
 user_id uuid REFERENCES app_users(id),
 choice text NOT NULL CHECK (choice IN ('elder','school','infrastructure','emergency')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,user_id)
);

CREATE TABLE charity_ledger (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES charity_projects(id),
 kind text NOT NULL CHECK (kind IN ('receipt','expense','commitment','release')),
 amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 100000000000),
 reference varchar(80) NOT NULL,
 related_reference varchar(80),
 description varchar(240) NOT NULL,
 evidence_url varchar(600) NOT NULL,
 occurred_on date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,reference),
 FOREIGN KEY(project_id,related_reference) REFERENCES charity_ledger(project_id,reference),
 CHECK (related_reference IS NULL OR kind IN ('expense','release')),
 CHECK (kind<>'release' OR related_reference IS NOT NULL)
);
CREATE INDEX charity_ledger_order ON charity_ledger(project_id,occurred_on DESC,id DESC);

CREATE TABLE charity_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES charity_projects(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 kind text NOT NULL CHECK (kind IN ('aid','oversight')),
 reason text NOT NULL,
 status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','referred','answered','closed','withdrawn')),
 response varchar(400),
 revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX charity_one_pending_request ON charity_requests(project_id,user_id,kind)
 WHERE status IN ('submitted','referred');
CREATE INDEX charity_requests_owner ON charity_requests(user_id,created_at DESC,id DESC);

CREATE TABLE charity_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 operation text NOT NULL,
 record_id uuid NOT NULL,
 admin_id uuid REFERENCES admin_accounts(id),
 detail jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now()
);
