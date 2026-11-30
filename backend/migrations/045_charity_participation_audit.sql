ALTER TABLE charity_requests DROP CONSTRAINT charity_requests_kind_check;
ALTER TABLE charity_requests DROP CONSTRAINT charity_requests_status_check;
ALTER TABLE charity_requests ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE charity_requests ADD COLUMN purpose_code text;
ALTER TABLE charity_requests ADD CONSTRAINT charity_request_subject_check CHECK (
 (kind='proposal' AND project_id IS NULL AND purpose_code IS NOT NULL
  AND purpose_code IN ('living','medical','school','elder','disability','emergency','public'))
 OR (kind IN ('aid','oversight') AND project_id IS NOT NULL AND purpose_code IS NULL)
);
ALTER TABLE charity_requests ADD CONSTRAINT charity_request_status_check CHECK (
 (kind='aid' AND status IN ('submitted','referred','closed','withdrawn'))
 OR (kind='oversight' AND status IN ('submitted','answered','withdrawn'))
 OR (kind='proposal' AND status IN ('submitted','accepted','rejected','withdrawn'))
);
CREATE UNIQUE INDEX charity_pending_proposal ON charity_requests(user_id,purpose_code)
 WHERE kind='proposal' AND status='submitted';

ALTER TABLE charity_votes ADD COLUMN review_state text NOT NULL DEFAULT 'counted'
 CHECK (review_state IN ('counted','flagged','confirmed','void'));
ALTER TABLE charity_votes ADD COLUMN review_revision integer NOT NULL DEFAULT 1 CHECK (review_revision>0);
CREATE INDEX charity_vote_detection ON charity_votes(project_id,choice,created_at DESC);
CREATE INDEX charity_vote_review_queue ON charity_votes(project_id,created_at DESC,id DESC)
 WHERE review_state='flagged';

CREATE INDEX charity_audit_project_events ON charity_audit((detail->>'projectId'),id DESC);
CREATE INDEX charity_audit_record_events ON charity_audit(record_id,id DESC);
