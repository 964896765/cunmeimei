DROP TRIGGER operational_alerts_capture_delivery ON operational_alerts;
DROP FUNCTION capture_platform_alert_delivery();
DROP TABLE platform_alert_deliveries;
DROP TABLE platform_alert_policy;

DELETE FROM maintenance_jobs WHERE name='external_alert_delivery';

ALTER TABLE operational_alerts
 ADD COLUMN severity text NOT NULL DEFAULT 'warning' CHECK (severity IN ('warning','critical')),
 ADD COLUMN revision int NOT NULL DEFAULT 1 CHECK (revision>0),
 ADD COLUMN occurrence int NOT NULL DEFAULT 1 CHECK (occurrence>0),
 ADD COLUMN opened_at timestamptz,
 ADD COLUMN acknowledged_at timestamptz,
 ADD COLUMN assigned_to uuid REFERENCES admin_accounts(id),
 ADD COLUMN processing_at timestamptz,
 ADD COLUMN recovered_at timestamptz,
 ADD COLUMN reviewed_at timestamptz,
 ADD COLUMN archived_at timestamptz,
 ADD COLUMN action_actor uuid REFERENCES admin_accounts(id),
 ADD COLUMN action_note text NOT NULL DEFAULT '';
UPDATE operational_alerts SET status='resolved',archived_at=updated_at WHERE job_name='external_alert_delivery';
UPDATE operational_alerts SET opened_at=created_at,
 recovered_at=CASE WHEN status='resolved' THEN updated_at END,
 severity=CASE WHEN job_name IN ('api_request_health','points_reconciliation','storage_capacity','backend_process') THEN 'critical' ELSE 'warning' END;
ALTER TABLE operational_alerts ALTER COLUMN opened_at SET NOT NULL;
CREATE INDEX operational_alerts_worklist ON operational_alerts(status,archived_at,updated_at DESC,id);

CREATE TABLE operational_alert_events (
 alert_id uuid NOT NULL REFERENCES operational_alerts(id),
 revision int NOT NULL,
 occurrence int NOT NULL,
 event text NOT NULL CHECK (event IN ('imported','opened','changed','acknowledged','assigned','processing','recovered','reviewed','archived')),
 code text NOT NULL,
 actor_id uuid REFERENCES admin_accounts(id),
 note text NOT NULL DEFAULT '',
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(alert_id,revision)
);

ALTER TABLE admin_notifications DROP CONSTRAINT admin_notifications_event_check;
ALTER TABLE admin_notifications ADD CONSTRAINT admin_notifications_event_check
 CHECK (event IN ('review_transfer','review_reopened','system_alert_opened','system_alert_recovered'));

CREATE FUNCTION prepare_internal_alert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.severity := CASE WHEN NEW.job_name IN ('api_request_health','points_reconciliation','storage_capacity','backend_process') THEN 'critical' ELSE 'warning' END;
 IF TG_OP='INSERT' THEN
  NEW.opened_at := NEW.created_at;
  IF NEW.status='resolved' THEN NEW.recovered_at := NEW.updated_at; END IF;
 ELSE
  IF OLD.status='resolved' AND NEW.status='pending' THEN
   NEW.occurrence := OLD.occurrence + 1;
   NEW.opened_at := NEW.updated_at;
   NEW.acknowledged_at := NULL;
   NEW.assigned_to := NULL;
   NEW.processing_at := NULL;
   NEW.recovered_at := NULL;
   NEW.reviewed_at := NULL;
   NEW.archived_at := NULL;
   NEW.action_actor := NULL;
   NEW.action_note := '';
  ELSIF OLD.status='pending' AND NEW.status='resolved' THEN
   NEW.recovered_at := NEW.updated_at;
  END IF;
  IF (NEW.status,NEW.code,NEW.acknowledged_at,NEW.assigned_to,NEW.processing_at,NEW.reviewed_at,NEW.archived_at)
    IS DISTINCT FROM (OLD.status,OLD.code,OLD.acknowledged_at,OLD.assigned_to,OLD.processing_at,OLD.reviewed_at,OLD.archived_at) THEN
   NEW.revision := OLD.revision + 1;
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER operational_alerts_prepare_internal BEFORE INSERT OR UPDATE ON operational_alerts
 FOR EACH ROW EXECUTE FUNCTION prepare_internal_alert();

CREATE FUNCTION record_internal_alert_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 action text;
BEGIN
 IF TG_OP='INSERT' THEN
  action := CASE WHEN NEW.status='pending' THEN 'opened' ELSE 'imported' END;
 ELSE
  IF OLD.revision=NEW.revision THEN RETURN NEW; END IF;
  action := CASE
   WHEN OLD.status<>NEW.status THEN CASE WHEN NEW.status='pending' THEN 'opened' ELSE 'recovered' END
   WHEN OLD.archived_at IS DISTINCT FROM NEW.archived_at THEN 'archived'
   WHEN OLD.reviewed_at IS DISTINCT FROM NEW.reviewed_at THEN 'reviewed'
   WHEN OLD.assigned_to IS DISTINCT FROM NEW.assigned_to THEN 'assigned'
   WHEN OLD.processing_at IS DISTINCT FROM NEW.processing_at THEN 'processing'
   WHEN OLD.acknowledged_at IS DISTINCT FROM NEW.acknowledged_at THEN 'acknowledged'
   ELSE 'changed' END;
 END IF;
 INSERT INTO operational_alert_events(alert_id,revision,occurrence,event,code,actor_id,note)
 VALUES(NEW.id,NEW.revision,NEW.occurrence,action,NEW.code,
  CASE WHEN action IN ('acknowledged','assigned','processing','reviewed','archived') THEN NEW.action_actor END,
  CASE WHEN action IN ('acknowledged','assigned','processing','reviewed','archived') THEN NEW.action_note ELSE '' END);
 IF action IN ('opened','recovered') THEN
  INSERT INTO admin_notifications(account_id,event,kind,target_id)
   SELECT id,'system_alert_'||action,'systemalert',NEW.id FROM admin_accounts
   WHERE active AND (role='superadmin' OR 'system'=ANY(grants));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER operational_alerts_record_internal AFTER INSERT OR UPDATE ON operational_alerts
 FOR EACH ROW EXECUTE FUNCTION record_internal_alert_event();
INSERT INTO operational_alert_events(alert_id,revision,occurrence,event,code,recorded_at)
 SELECT id,revision,occurrence,'imported',code,updated_at FROM operational_alerts WHERE archived_at IS NULL;
INSERT INTO admin_notifications(account_id,event,kind,target_id)
 SELECT a.id,'system_alert_opened','systemalert',o.id FROM admin_accounts a CROSS JOIN operational_alerts o
 WHERE a.active AND (a.role='superadmin' OR 'system'=ANY(a.grants)) AND o.status='pending';

CREATE TABLE system_operation_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 action text NOT NULL CHECK (action IN ('snapshot','backup','verify_backup','restore_drill')),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','passed','failed')),
 requested_by uuid NOT NULL REFERENCES admin_accounts(id),
 reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 started_at timestamptz,
 finished_at timestamptz,
 result_code text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX one_active_system_operation ON system_operation_requests((true)) WHERE status IN ('pending','running');
CREATE INDEX system_operation_request_history ON system_operation_requests(created_at DESC,id);
