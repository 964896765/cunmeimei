CREATE INDEX merchant_application_notice_history_idx ON user_notifications(target_id,created_at DESC,id DESC)
 WHERE target_kind='merchant';
