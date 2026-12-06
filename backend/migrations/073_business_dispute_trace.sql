ALTER TABLE business_case_events ADD COLUMN admin_account_id uuid REFERENCES admin_accounts(id);

CREATE INDEX business_case_receipts_idx ON user_notifications(target_id,created_at DESC,id DESC)
 WHERE target_kind='businesscase';
