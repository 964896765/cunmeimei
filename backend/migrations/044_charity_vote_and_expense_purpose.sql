ALTER TABLE charity_projects ADD COLUMN vote_ends_at timestamptz;
ALTER TABLE charity_projects ALTER COLUMN vote_ends_at SET DEFAULT (now() + interval '168 hours');
ALTER TABLE charity_projects ADD CONSTRAINT charity_vote_end_after_creation
 CHECK (vote_ends_at IS NULL OR vote_ends_at > created_at);

ALTER TABLE charity_ledger ADD COLUMN purpose_code text;
ALTER TABLE charity_ledger ADD CONSTRAINT charity_expense_purpose_check
 CHECK (purpose_code IS NULL OR (kind='expense' AND purpose_code IN
  ('living','medical','school','elder','disability','emergency','public')));
