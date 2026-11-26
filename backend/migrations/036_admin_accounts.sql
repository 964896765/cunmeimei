CREATE TABLE admin_accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 username varchar(48) NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,47}$'),
 display_name varchar(80) NOT NULL,
 role text NOT NULL CHECK (role IN ('operator','verifier','superadmin')),
 grants text[] NOT NULL DEFAULT '{}' CHECK (grants <@ ARRAY['privacy','evidence']::text[]),
 password_salt bytea NOT NULL CHECK (octet_length(password_salt)=16),
 password_hash bytea NOT NULL CHECK (octet_length(password_hash)=64),
 active boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE admin_audit_events ADD COLUMN admin_account_id uuid REFERENCES admin_accounts(id);
