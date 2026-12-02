CREATE FUNCTION publication_state_notification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE label text;
BEGIN
 IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
 -- Industry entries keep their own notice and workflow history.
 IF EXISTS (SELECT 1 FROM industry_entries WHERE id=NEW.id) THEN RETURN NEW; END IF;
 label:=CASE NEW.status WHEN 'published' THEN '审核通过，已公开展示'
  WHEN 'rejected' THEN '审核未通过，请查看原因'
  WHEN 'closed' THEN '信息已结束展示'
  WHEN 'pending' THEN '等待审核'
  ELSE '信息状态已更新' END;
 INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
 VALUES(NEW.user_id,'发布状态更新',label,'publication-record',NEW.id);
 RETURN NEW;
END $$;

DROP TRIGGER publication_notification ON publications;
CREATE TRIGGER publication_notification AFTER UPDATE OF status ON publications
 FOR EACH ROW EXECUTE FUNCTION publication_state_notification();

UPDATE user_notifications n SET target_kind='publication-record',
 body='可查看本条发布的当前状态和处理记录。'
 FROM publications p WHERE p.id=n.target_id AND p.user_id=n.user_id
 AND n.target_kind='publication' AND n.title='发布状态更新'
 AND NOT EXISTS (SELECT 1 FROM industry_entries WHERE id=p.id);
