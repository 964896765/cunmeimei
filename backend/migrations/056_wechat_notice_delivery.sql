CREATE TABLE wechat_notice_grants (
 user_id uuid NOT NULL REFERENCES app_users(id),
 topic text NOT NULL CHECK (topic IN ('review','booking')),
 template_id text NOT NULL,
 openid_digest char(64) NOT NULL,
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (user_id,topic)
);
CREATE INDEX wechat_notice_grants_time ON wechat_notice_grants(granted_at);

CREATE TABLE wechat_notice_deliveries (
 notification_id uuid PRIMARY KEY REFERENCES user_notifications(id) ON DELETE CASCADE,
 topic text NOT NULL CHECK (topic IN ('review','booking')),
 state text NOT NULL DEFAULT 'sending' CHECK (state IN ('sending','sent','rejected','unknown')),
 provider_code integer,
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz
);
CREATE INDEX wechat_notice_deliveries_time ON wechat_notice_deliveries(claimed_at);
