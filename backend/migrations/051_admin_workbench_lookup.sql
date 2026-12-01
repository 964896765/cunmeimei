CREATE INDEX admin_audit_target_timeline_idx ON admin_audit_events(target_type,target_id,created_at DESC,id DESC);
CREATE INDEX merchant_intake_cursor_idx ON merchant_applications(created_at DESC,id DESC) WHERE NOT is_test;
