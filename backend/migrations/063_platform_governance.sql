CREATE TABLE platform_brand (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 revision int NOT NULL DEFAULT 1,
 name varchar(40) NOT NULL DEFAULT '青方睐村美美',
 subtitle varchar(60) NOT NULL DEFAULT '综合管理平台',
 logo bytea CHECK (octet_length(logo)<=65536)
);
INSERT INTO platform_brand DEFAULT VALUES;

CREATE TABLE platform_legal_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK (kind IN ('terms','privacy','publication')),
 version varchar(64) NOT NULL UNIQUE,
 content text NOT NULL,
 admin_id uuid NOT NULL REFERENCES admin_accounts(id),
 reason text NOT NULL,
 published_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX platform_legal_versions_current ON platform_legal_versions(kind,published_at DESC,id DESC);
CREATE TRIGGER platform_legal_versions_immutable BEFORE UPDATE OR DELETE ON platform_legal_versions
 FOR EACH ROW EXECUTE FUNCTION immutable_financial_record();

CREATE TABLE platform_material_rules (
 project_id text PRIMARY KEY,
 revision integer NOT NULL CHECK (revision>0),
 conditions text NOT NULL,
 materials text NOT NULL,
 require_evidence boolean NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE platform_visit_events (
 id uuid PRIMARY KEY,
 visitor char(64) NOT NULL,
 account char(64),
 page varchar(64) NOT NULL,
 region varchar(12) NOT NULL,
 visited_on date NOT NULL DEFAULT ((clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date)
);
CREATE INDEX platform_visit_events_day ON platform_visit_events(visited_on);
CREATE INDEX platform_visit_events_visitor_day ON platform_visit_events(visitor,visited_on);

CREATE TABLE platform_wechat_policy (
 topic text PRIMARY KEY CHECK (topic IN ('review','booking')),
 enabled boolean NOT NULL,
 revision integer NOT NULL DEFAULT 1
);
ALTER TABLE wechat_notice_deliveries ADD COLUMN retry_count smallint NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 1);

CREATE TABLE platform_alert_policy (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 enabled boolean NOT NULL DEFAULT false,
 minimum text NOT NULL DEFAULT 'warning' CHECK (minimum IN ('warning','critical')),
 revision integer NOT NULL DEFAULT 1
);
INSERT INTO platform_alert_policy DEFAULT VALUES;
CREATE TABLE platform_alert_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 alert_id uuid NOT NULL REFERENCES operational_alerts(id),
 job text NOT NULL,
 code text NOT NULL,
 severity text NOT NULL CHECK (severity IN ('warning','critical')),
 event text NOT NULL CHECK (event IN ('opened','recovered')),
 delivery text NOT NULL DEFAULT 'pending' CHECK (delivery IN ('pending','sending','sent','rejected','unknown')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 started_at timestamptz,
 finished_at timestamptz,
 result varchar(40)
);
CREATE INDEX platform_alert_deliveries_pending ON platform_alert_deliveries(created_at,id) WHERE delivery='pending';

CREATE OR REPLACE FUNCTION capture_platform_alert_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 level text;
 policy platform_alert_policy%ROWTYPE;
BEGIN
 IF NEW.job_name='external_alert_delivery' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.status=NEW.status THEN RETURN NEW; END IF;
 SELECT * INTO policy FROM platform_alert_policy WHERE id=true;
 IF NOT policy.enabled THEN RETURN NEW; END IF;
 IF NEW.status='pending' THEN
  level := CASE WHEN NEW.job_name IN ('api_request_health','points_reconciliation') THEN 'critical' ELSE 'warning' END;
  IF policy.minimum='critical' AND level='warning' THEN RETURN NEW; END IF;
  INSERT INTO platform_alert_deliveries(alert_id,job,code,severity,event) VALUES(NEW.id,NEW.job_name,NEW.code,level,'opened');
 ELSE
  SELECT severity INTO level FROM platform_alert_deliveries WHERE alert_id=NEW.id ORDER BY created_at DESC,id DESC LIMIT 1;
  IF level IS NULL OR NOT EXISTS (
   SELECT 1 FROM platform_alert_deliveries WHERE alert_id=NEW.id AND event='opened' AND created_at>=NEW.created_at
   AND created_at>(SELECT coalesce(max(created_at),'-infinity') FROM platform_alert_deliveries WHERE alert_id=NEW.id AND event='recovered')
  ) THEN RETURN NEW; END IF;
  INSERT INTO platform_alert_deliveries(alert_id,job,code,severity,event) VALUES(NEW.id,NEW.job_name,NEW.code,level,'recovered');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER operational_alerts_capture_delivery AFTER INSERT OR UPDATE ON operational_alerts
 FOR EACH ROW EXECUTE FUNCTION capture_platform_alert_delivery();
CREATE INDEX platform_alert_deliveries_alert ON platform_alert_deliveries(alert_id,created_at DESC);
