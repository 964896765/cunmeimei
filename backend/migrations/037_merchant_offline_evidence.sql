CREATE TABLE merchant_offline_evidence (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 application_id uuid NOT NULL REFERENCES merchant_applications(id),
 reviewer_id uuid NOT NULL REFERENCES admin_accounts(id),
 source text NOT NULL CHECK (source IN ('original_document','official_registry','issuer_confirmation')),
 registration_code varchar(40) NOT NULL,
 license_holder varchar(120) NOT NULL,
 reference varchar(160) NOT NULL,
 summary varchar(500) NOT NULL,
 valid_until timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(application_id,id)
);

ALTER TABLE merchant_applications ADD COLUMN current_offline_evidence_id uuid;
ALTER TABLE merchant_applications ADD CONSTRAINT merchant_application_offline_evidence_scope
 FOREIGN KEY (id,current_offline_evidence_id) REFERENCES merchant_offline_evidence(application_id,id);
