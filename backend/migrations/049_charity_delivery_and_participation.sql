ALTER TABLE charity_projects ADD COLUMN volunteer_open boolean NOT NULL DEFAULT false;

ALTER TABLE charity_requests DROP CONSTRAINT charity_request_status_check;
ALTER TABLE charity_requests ADD CONSTRAINT charity_request_status_check CHECK (
 (kind='aid' AND status IN ('submitted','supplement_required','referred','fulfilled','delivery_issue','confirmed','closed','withdrawn'))
 OR (kind='oversight' AND status IN ('submitted','answered','withdrawn'))
 OR (kind='proposal' AND status IN ('submitted','accepted','rejected','withdrawn'))
);

DROP INDEX charity_one_pending_request;
CREATE UNIQUE INDEX charity_one_pending_request ON charity_requests(project_id,user_id,kind)
 WHERE status IN ('submitted','supplement_required','referred','fulfilled','delivery_issue');
DROP INDEX charity_pending_unmatched_aid;
CREATE UNIQUE INDEX charity_pending_unmatched_aid ON charity_requests(user_id,reason)
 WHERE kind='aid' AND project_id IS NULL AND status IN ('submitted','supplement_required','referred','fulfilled','delivery_issue');

CREATE TABLE charity_aid_updates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id uuid NOT NULL REFERENCES charity_requests(id) ON DELETE CASCADE,
 revision integer NOT NULL CHECK (revision>1),
 action text NOT NULL CHECK (action IN ('supplement_required','supplemented','referred','fulfilled','delivery_issue','confirmed','closed','withdrawn')),
 note varchar(400),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(request_id,revision)
);

CREATE TABLE charity_participations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES charity_projects(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 kind text NOT NULL CHECK (kind IN ('donation','volunteer')),
 status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','accepted','verified','rejected','withdrawn')),
 reference varchar(80),
 issuer_origin varchar(600),
 note varchar(240) NOT NULL,
 response varchar(400),
 amount_cents bigint CHECK (amount_cents BETWEEN 1 AND 100000000000),
 minutes integer CHECK (minutes BETWEEN 1 AND 525600),
 occurred_on date,
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((kind='donation' AND reference IS NOT NULL AND issuer_origin IS NOT NULL AND minutes IS NULL AND status<>'accepted')
     OR (kind='volunteer' AND reference IS NULL AND issuer_origin IS NULL AND amount_cents IS NULL)),
 CHECK ((status='verified') = (amount_cents IS NOT NULL OR minutes IS NOT NULL)),
 CHECK ((status='verified') = (occurred_on IS NOT NULL))
);
CREATE UNIQUE INDEX charity_donation_claim_active ON charity_participations(project_id,user_id,reference)
 WHERE kind='donation' AND status IN ('submitted','verified');
CREATE UNIQUE INDEX charity_donation_claim_verified ON charity_participations(issuer_origin,reference)
 WHERE kind='donation' AND status='verified';
CREATE UNIQUE INDEX charity_volunteer_application_active ON charity_participations(project_id,user_id)
 WHERE kind='volunteer' AND status IN ('submitted','accepted','verified');
CREATE INDEX charity_participation_owner ON charity_participations(user_id,kind,created_at DESC,id DESC);
CREATE INDEX charity_participation_queue ON charity_participations(status,created_at DESC,id DESC);
CREATE UNIQUE INDEX charity_audit_verified_receipt ON charity_audit((detail->>'receiptDigest'))
 WHERE operation='donation_verified' AND detail ? 'receiptDigest';
