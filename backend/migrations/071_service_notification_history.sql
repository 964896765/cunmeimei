CREATE INDEX service_notification_admin_history ON user_notifications(target_id,created_at DESC,id DESC)
 WHERE target_kind='merchant-service';
