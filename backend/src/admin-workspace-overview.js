'use strict';

const {requirePermission}=require('./admin-permissions');
const {ApiError}=require('./rules');

const domains={
 users:{permissions:['operations','qualification','privacy'],sql:`
  SELECT 'users' kind,status,created_at FROM app_users u
   WHERE NOT $1::boolean OR EXISTS(SELECT 1 FROM app_identities i WHERE i.user_id=u.id AND i.provider='wechat_miniapp')
  UNION ALL SELECT 'phone','verified',ph.updated_at FROM verified_phones ph
   JOIN app_users u ON u.id=ph.user_id AND u.status='active'
   WHERE ph.verified_until>now() AND (NOT $1::boolean OR EXISTS(SELECT 1 FROM app_identities i WHERE i.user_id=u.id AND i.provider='wechat_miniapp'))
  UNION ALL SELECT 'risk',risk_level,risk_until FROM account_trust WHERE $2::boolean AND risk_level<>'normal' AND (risk_until IS NULL OR risk_until>now())
  UNION ALL SELECT 'closure',status,created_at FROM privacy_requests WHERE $3::boolean AND kind='closure'`},
 merchants:{permissions:['operations','qualification'],sql:`
  SELECT 'intake' kind,status,created_at FROM merchant_applications WHERE NOT is_test
  UNION ALL SELECT 'merchants',CASE WHEN merchant_subject_current(id) THEN 'current' ELSE 'inactive' END,created_at
   FROM verified_merchants WHERE NOT is_test
  UNION ALL SELECT 'renewals','due',NULL FROM merchant_applications a JOIN verified_merchants m ON m.application_id=a.id
   LEFT JOIN merchant_offline_evidence e ON e.id=a.current_offline_evidence_id
   WHERE $1::boolean AND m.status='active' AND NOT m.is_test AND NOT a.is_test
    AND (e.valid_until IS NULL OR e.valid_until<=now()+interval '30 days')`},
 content:{permissions:['operations'],records:'information'},
 community:{permissions:['operations'],records:'community'},
 services:{permissions:['operations'],sql:`
  SELECT 'bookings' kind,b.status,b.created_at FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id WHERE NOT s.is_test
  UNION ALL SELECT 'services',status,created_at FROM service_catalog WHERE NOT is_test
  UNION ALL SELECT 'cases',status,created_at FROM business_cases`},
 charity:{permissions:['charity'],sql:`
  SELECT 'projects' kind,status,created_at FROM charity_projects
  UNION ALL SELECT 'projectCategory',coalesce(category_code,'unclassified'),NULL FROM charity_projects
  UNION ALL SELECT 'aid',status,created_at FROM charity_requests WHERE kind='aid'
  UNION ALL SELECT 'oversight',status,created_at FROM charity_requests WHERE kind='oversight'
  UNION ALL SELECT 'participation',status,created_at FROM charity_participations
  UNION ALL SELECT 'donations',status,occurred_on::timestamp AT TIME ZONE 'Asia/Shanghai' FROM charity_participations
   WHERE kind='donation' AND status='verified' AND date_trunc('month',occurred_on)=date_trunc('month',now() AT TIME ZONE 'Asia/Shanghai')`},
 memorial:{permissions:['operations'],sql:`
  SELECT 'halls' kind,status,created_at FROM memorial_halls h WHERE status<>'deleted'
   AND EXISTS(SELECT 1 FROM memorial_submissions s WHERE s.hall_id=h.id)
  UNION ALL SELECT 'public','published',NULL FROM public_memorial_eligibility
  UNION ALL SELECT 'publicReview',public_review_state,NULL FROM memorial_halls WHERE status='published' AND requested_public
  UNION ALL SELECT 'disputes',status,created_at FROM memorial_reports
  UNION ALL SELECT 'comments',status,created_at FROM memorial_comments`},
 business:{permissions:['operations'],sql:`
  SELECT kind,status,created_at FROM home_content
  UNION ALL SELECT 'corrections',status,created_at FROM home_content_reports
  UNION ALL SELECT 'scheduled',kind,starts_at FROM home_content WHERE status='published' AND starts_at>now()`},
 governance:{permissions:['operations'],sql:`
  SELECT 'content' kind,status,created_at FROM content_reports
  UNION ALL SELECT 'industry',status,created_at FROM industry_reports
  UNION ALL SELECT 'home',status,created_at FROM home_content_reports
  UNION ALL SELECT 'memorial',status,created_at FROM memorial_reports
  UNION ALL SELECT 'appeals',status,created_at FROM trust_appeals`}
};

async function aggregate(pool,sql,args=[]){
 const {rows:[data]}=await pool.query(`
  WITH records AS (${sql}), rollup AS (
   SELECT kind,status,count(*)::int AS total FROM records GROUP BY kind,status
  ), history AS (
   SELECT kind,(created_at AT TIME ZONE 'Asia/Shanghai')::date AS day,count(*)::int AS total FROM records
   WHERE created_at>=((now() AT TIME ZONE 'Asia/Shanghai')::date-29)::timestamp AT TIME ZONE 'Asia/Shanghai' AND created_at<=now()
   GROUP BY kind,day
  ), days AS (
   SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date-n AS day FROM generate_series(0,29) d(n)
  )
  SELECT (SELECT coalesce(jsonb_agg(rollup),'[]'::jsonb) FROM rollup) AS counts,
   (SELECT coalesce(jsonb_object_agg(day,totals),'{}'::jsonb) FROM (
    SELECT days.day,coalesce(jsonb_object_agg(h.kind,h.total) FILTER(WHERE h.kind IS NOT NULL),'{}'::jsonb) totals
    FROM days LEFT JOIN history h ON h.day=days.day GROUP BY days.day) h) AS daily`,args);
 return data;
}

function attach(repo,pool){
 repo.adminWorkspaceOverview=async(domain,session,production)=>{
  if(!Object.hasOwn(domains,domain))throw new ApiError(404,'UNKNOWN_WORKSPACE','工作区统计不存在');
  const view=domains[domain];
  const has=permission=>session.permissions.includes(permission);
  if(!view.permissions.some(has))requirePermission(session,view.permissions[0]);
  if(view.records){
   const result=await repo.adminRecordOverview(view.records);
   if(domain==='content')result.catalogBreakdown=require('./admin-insights').catalogDistribution();
   return result;
  }
  const args=domain==='users'?[production,has('operations'),has('privacy')]:
   domain==='merchants'?[has('qualification')]:[];
  return aggregate(pool,view.sql,args);
 };
}

module.exports={attach,aggregate};
