CREATE TABLE charity_institutions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name varchar(120) NOT NULL,
 official_origin text NOT NULL,
 verification_reference varchar(300) NOT NULL,
 valid_until timestamptz NOT NULL,
 suspended boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(name,official_origin)
);

ALTER TABLE charity_projects ADD COLUMN institution_id uuid REFERENCES charity_institutions(id);
CREATE INDEX charity_projects_institution_idx ON charity_projects(institution_id) WHERE institution_id IS NOT NULL;
