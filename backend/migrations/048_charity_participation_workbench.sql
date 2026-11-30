ALTER TABLE charity_projects DROP CONSTRAINT charity_projects_category_code_check;
ALTER TABLE charity_projects ADD CONSTRAINT charity_projects_category_code_check CHECK (category_code IN ('living','medical','school','elder','disability','emergency','public','child','environment','other'));
ALTER TABLE charity_ledger DROP CONSTRAINT charity_expense_purpose_check;
ALTER TABLE charity_ledger ADD CONSTRAINT charity_expense_purpose_check CHECK (purpose_code IS NULL OR (kind='expense' AND purpose_code IN ('living','medical','school','elder','disability','emergency','public','child','environment','other')));
ALTER TABLE charity_requests DROP CONSTRAINT charity_request_subject_check;
ALTER TABLE charity_requests ADD CONSTRAINT charity_request_subject_check CHECK (
 (kind='proposal' AND project_id IS NULL AND purpose_code IS NOT NULL AND purpose_code IN ('living','medical','school','elder','disability','emergency','public','child','environment','other'))
 OR (kind='oversight' AND project_id IS NOT NULL AND purpose_code IS NULL)
 OR (kind='aid' AND purpose_code IS NULL AND (project_id IS NOT NULL OR coalesce(details ? 'regionCode',false)))
);
CREATE UNIQUE INDEX charity_pending_unmatched_aid ON charity_requests(user_id,reason) WHERE kind='aid' AND project_id IS NULL AND status IN ('submitted','referred');
CREATE INDEX charity_project_category_order ON charity_projects(category_code,created_at DESC,id DESC);
