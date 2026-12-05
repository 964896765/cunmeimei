CREATE TABLE admin_review_rechecks (
 kind text NOT NULL CHECK (kind ~ '^[a-z]{2,32}$'),
 target_id uuid NOT NULL,
 status text NOT NULL CHECK (status IN ('open','closed')),
 revision integer NOT NULL CHECK (revision > 0),
 reason text NOT NULL,
 result text NOT NULL DEFAULT '',
 updated_by uuid NOT NULL REFERENCES admin_accounts(id),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (kind,target_id)
);
CREATE INDEX admin_review_rechecks_queue ON admin_review_rechecks(status,updated_at DESC,kind,target_id);

CREATE TABLE admin_notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES admin_accounts(id),
 event text NOT NULL CHECK (event IN ('review_transfer','review_reopened')),
 kind text NOT NULL CHECK (kind ~ '^[a-z]{2,32}$'),
 target_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 read_at timestamptz
);
CREATE INDEX admin_notifications_inbox ON admin_notifications(account_id,created_at DESC,id DESC);
CREATE INDEX admin_notifications_unread ON admin_notifications(account_id,kind) WHERE read_at IS NULL;
