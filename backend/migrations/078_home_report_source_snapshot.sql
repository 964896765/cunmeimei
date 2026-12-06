ALTER TABLE home_content_reports ADD COLUMN source_revision integer;
ALTER TABLE home_content_reports ADD COLUMN source_snapshot jsonb;
ALTER TABLE home_content_reports ADD CONSTRAINT home_report_source_snapshot_pair CHECK (
 (source_revision IS NULL AND source_snapshot IS NULL) OR
 (source_revision IS NOT NULL AND source_revision > 0 AND source_snapshot IS NOT NULL AND jsonb_typeof(source_snapshot)='object')
);
