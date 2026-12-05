CREATE TABLE memorial_member_invites (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 hall_id uuid NOT NULL REFERENCES memorial_halls(id),
 authorization_id uuid NOT NULL REFERENCES memorial_authorizations(id),
 secret_digest text NOT NULL UNIQUE,
 expires_at timestamptz NOT NULL,
 redeemed_at timestamptz,
 revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX memorial_member_invites_hall ON memorial_member_invites(hall_id,created_at DESC);

CREATE TABLE memorial_members (
 hall_id uuid NOT NULL REFERENCES memorial_halls(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 authorization_id uuid NOT NULL REFERENCES memorial_authorizations(id),
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz,
 PRIMARY KEY(hall_id,user_id)
);
CREATE INDEX memorial_members_user ON memorial_members(user_id,granted_at DESC) WHERE revoked_at IS NULL;

CREATE TABLE memorial_comments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 hall_id uuid NOT NULL REFERENCES memorial_halls(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 authorization_id uuid NOT NULL REFERENCES memorial_authorizations(id),
 audience text NOT NULL CHECK (audience IN ('members','public')),
 body text NOT NULL CHECK (char_length(body) BETWEEN 2 AND 500),
 client_key text NOT NULL CHECK (char_length(client_key) BETWEEN 8 AND 64),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','removed')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 response text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(user_id,client_key)
);
CREATE INDEX memorial_comments_publication ON memorial_comments(hall_id,audience,created_at DESC,id DESC) WHERE status='approved';
CREATE INDEX memorial_comments_queue ON memorial_comments(created_at,id) WHERE status='pending';
CREATE INDEX memorial_comments_author ON memorial_comments(user_id,created_at DESC,id DESC);
