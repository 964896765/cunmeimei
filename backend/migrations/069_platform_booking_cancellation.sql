ALTER TABLE booking_requests
 DROP CONSTRAINT booking_requests_system_cancellation_reason_check,
 ADD COLUMN platform_cancellation_note varchar(300),
 ADD CONSTRAINT booking_requests_system_cancellation_reason_check CHECK
  (system_cancellation_reason IN ('','industry_source_unavailable','platform_canceled')),
 ADD CONSTRAINT booking_requests_platform_cancellation_note_check CHECK (
  (system_cancellation_reason='platform_canceled' AND status='cancelled' AND platform_cancellation_note IS NOT NULL)
  OR (system_cancellation_reason<>'platform_canceled' AND platform_cancellation_note IS NULL)
 );

CREATE INDEX booking_notification_admin_history ON user_notifications(target_id,created_at DESC,id DESC)
 WHERE target_kind IN ('booking','merchant-booking-record');
