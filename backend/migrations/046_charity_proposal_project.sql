ALTER TABLE charity_requests ADD COLUMN related_project_id uuid REFERENCES charity_projects(id);
ALTER TABLE charity_requests ADD CONSTRAINT charity_proposal_project_check CHECK (
 related_project_id IS NULL OR (kind='proposal' AND status='accepted')
);
CREATE INDEX charity_proposal_project_lookup ON charity_requests(related_project_id) WHERE related_project_id IS NOT NULL;
