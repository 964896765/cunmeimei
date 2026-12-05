CREATE TABLE platform_settings (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 settings jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(settings)='object'),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO platform_settings DEFAULT VALUES;
CREATE TABLE platform_settings_history (
 revision integer PRIMARY KEY CHECK (revision > 1),
 settings jsonb NOT NULL CHECK (jsonb_typeof(settings)='object'),
 account_id uuid NOT NULL REFERENCES admin_accounts(id),
 reason text NOT NULL,
 restored_from integer,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
