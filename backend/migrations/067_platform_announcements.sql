CREATE TABLE platform_announcements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 author_id uuid NOT NULL REFERENCES admin_accounts(id),
 audience text NOT NULL CHECK (audience IN ('users','merchants','admins')),
 title varchar(60) NOT NULL,
 body varchar(500) NOT NULL,
 recipient_count integer NOT NULL CHECK (recipient_count>0),
 audience_hash char(64) NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 published_at timestamptz
);
CREATE INDEX platform_announcements_history ON platform_announcements(published_at DESC,id DESC)
 WHERE published_at IS NOT NULL;
CREATE INDEX platform_announcements_previews ON platform_announcements(created_at) WHERE published_at IS NULL;
CREATE INDEX user_notifications_announcement ON user_notifications(target_id) WHERE target_kind='announcement';
CREATE INDEX admin_notifications_announcement ON admin_notifications(target_id) WHERE kind='announcement';

ALTER TABLE admin_notifications DROP CONSTRAINT admin_notifications_event_check;
ALTER TABLE admin_notifications ADD CONSTRAINT admin_notifications_event_check
 CHECK (event IN ('review_transfer','review_reopened','system_alert_opened','system_alert_recovered','announcement_published'));
