CREATE INDEX privacy_request_owner_history ON privacy_requests(user_id,created_at DESC,id DESC);
CREATE INDEX privacy_request_notice_history ON user_notifications(target_id,created_at DESC,id DESC)
 WHERE target_kind='privacy';
