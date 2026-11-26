ALTER TABLE app_users ADD COLUMN phone_binding_revision integer NOT NULL DEFAULT 0
 CHECK (phone_binding_revision>=0);

ALTER TABLE sms_challenges ADD COLUMN account_phone_revision integer CHECK (account_phone_revision>=0);
