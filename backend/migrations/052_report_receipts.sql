ALTER TABLE industry_reports ADD COLUMN reviewed_at timestamptz;
ALTER TABLE memorial_reports ADD COLUMN reviewed_at timestamptz;

CREATE INDEX content_report_owner_cursor_idx ON content_reports(user_id,created_at DESC,id DESC);
CREATE INDEX industry_report_owner_cursor_idx ON industry_reports(user_id,created_at DESC,id DESC);
CREATE INDEX home_report_owner_cursor_idx ON home_content_reports(user_id,created_at DESC,id DESC);
CREATE INDEX memorial_report_owner_cursor_idx ON memorial_reports(user_id,created_at DESC,id DESC);

CREATE OR REPLACE FUNCTION report_result_notification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
  VALUES(NEW.user_id,'举报处理结果','可查看这条举报的处理答复。','report-record',NEW.id);
 END IF;
 RETURN NEW;
END $$;

-- The earlier trigger and reviewed_at both used the same transaction timestamp.
-- Only rewrite historical notifications when exactly one receipt matches.
WITH matches AS (
 SELECT n.id AS notification_id, array_agg(r.id) AS report_ids
 FROM user_notifications n
 JOIN content_reports r ON r.user_id=n.user_id AND r.target_id=n.target_id AND r.reviewed_at=n.created_at
 WHERE n.target_kind='publication' AND n.title='举报处理结果'
 GROUP BY n.id HAVING count(*)=1
)
UPDATE user_notifications n SET target_kind='report-record',target_id=matches.report_ids[1],
 body='可查看这条举报的处理答复。' FROM matches WHERE n.id=matches.notification_id;

UPDATE user_notifications SET target_kind='report-history',body='可在举报记录中查看处理答复。'
 WHERE (target_kind='publication' AND title='举报处理结果')
    OR (target_kind='industry' AND title='项目举报已有处理答复');
