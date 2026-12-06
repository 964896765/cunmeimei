ALTER TABLE system_operation_requests
 DROP CONSTRAINT system_operation_requests_status_check,
 ADD CONSTRAINT system_operation_requests_status_check
  CHECK (status IN ('pending','running','passed','failed','canceled')),
 ADD COLUMN canceled_by uuid REFERENCES admin_accounts(id),
 ADD COLUMN cancel_reason text,
 ADD COLUMN backup_ref text CHECK (backup_ref ~ '^backup-[A-Za-z0-9-]{1,64}$'),
 ADD COLUMN alert_id uuid REFERENCES operational_alerts(id),
 ADD COLUMN alert_occurrence integer CHECK (alert_occurrence>0);
