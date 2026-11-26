CREATE FUNCTION merchant_subject_current(mid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (
   SELECT 1 FROM verified_merchants m
   JOIN merchant_applications a ON a.id = m.application_id
   LEFT JOIN merchant_offline_evidence e
     ON e.application_id = a.id AND e.id = a.current_offline_evidence_id
   WHERE m.id = mid AND m.status = 'active'
     -- Existing approved merchants without a dated record go to the renewal queue.
     AND (a.current_offline_evidence_id IS NULL OR e.valid_until > clock_timestamp())
 );
$$;

CREATE OR REPLACE VIEW industry_service_eligibility AS
 SELECT l.* FROM industry_service_links l
 JOIN industry_entries e ON e.id=l.entry_id AND e.user_id=l.owner_id
   AND e.revision=l.source_revision AND e.status='published'
   AND e.policy IN ('MERCHANT_SERVICE','LICENSED_PROVIDER')
 JOIN industry_public_eligibility ok ON ok.id=e.id
 JOIN publications p ON p.id=e.id AND p.status='published' AND (p.expires_at IS NULL OR p.expires_at>now())
 JOIN service_regions r ON r.name=p.district AND r.enabled
 JOIN verified_merchants m ON m.id=l.merchant_id AND m.district=p.district
 JOIN merchant_members mm ON mm.merchant_id=m.id AND mm.user_id=l.owner_id
   AND mm.status='active' AND mm.role='owner'
 WHERE l.active AND merchant_subject_current(m.id);

CREATE OR REPLACE FUNCTION public_service_source_ok(sid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (
   SELECT 1 FROM service_catalog s WHERE s.id = sid
     AND (s.merchant_id IS NULL OR merchant_subject_current(s.merchant_id))
     AND (NOT EXISTS (SELECT 1 FROM industry_service_links WHERE service_id = sid)
       OR EXISTS (SELECT 1 FROM industry_service_eligibility WHERE service_id = sid))
 );
$$;
