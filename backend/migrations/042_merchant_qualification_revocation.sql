ALTER TABLE merchant_applications ADD COLUMN qualification_revoked_at timestamptz;

CREATE OR REPLACE FUNCTION merchant_subject_current(mid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (
   SELECT 1 FROM verified_merchants m
   JOIN merchant_applications a ON a.id = m.application_id
   LEFT JOIN merchant_offline_evidence e
     ON e.application_id = a.id AND e.id = a.current_offline_evidence_id
   WHERE m.id = mid AND m.status = 'active' AND a.qualification_revoked_at IS NULL
     AND (a.current_offline_evidence_id IS NULL OR e.valid_until > clock_timestamp())
 );
$$;

CREATE FUNCTION lock_merchant_subject(mid uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  -- Serialize business writes with qualification changes and read after the lock.
  PERFORM 1 FROM merchant_applications a
    JOIN verified_merchants m ON m.application_id = a.id
    WHERE m.id = mid FOR SHARE OF a;
  RETURN merchant_subject_current(mid);
END;
$$;

CREATE FUNCTION protect_booking_merchant_subject() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mid uuid;
BEGIN
  IF NEW.status IN ('pending_confirm', 'confirmed') THEN
    SELECT merchant_id INTO mid FROM service_catalog WHERE id = NEW.service_id;
    IF mid IS NOT NULL AND NOT lock_merchant_subject(mid) THEN
      RAISE EXCEPTION 'MERCHANT_SUBJECT_UNAVAILABLE' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER merchant_subject_booking BEFORE INSERT OR UPDATE OF status ON booking_requests
 FOR EACH ROW EXECUTE FUNCTION protect_booking_merchant_subject();
