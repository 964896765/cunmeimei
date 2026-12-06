ALTER TABLE trust_actions ADD COLUMN admin_account_id uuid REFERENCES admin_accounts(id);
ALTER TABLE trust_appeals ADD COLUMN review_action_id uuid REFERENCES trust_actions(id);

CREATE INDEX account_risk_action_history ON trust_actions(user_id,created_at DESC,id DESC)
 WHERE action IN ('risk_normal','risk_suspicious','risk_severe');
CREATE INDEX account_appeal_history ON trust_appeals(user_id,created_at DESC,id DESC);
