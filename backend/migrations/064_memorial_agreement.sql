ALTER TABLE platform_legal_versions DROP CONSTRAINT platform_legal_versions_kind_check;
ALTER TABLE platform_legal_versions ADD CONSTRAINT platform_legal_versions_kind_check
 CHECK (kind IN ('terms','privacy','publication','memorial'));
