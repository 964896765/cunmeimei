'use strict';
const {ApiError}=require('./rules');

function options(params){
 const days=Number(params.get('days')||7),district=(params.get('district')||'').trim();
 if(![1,7,30,90].includes(days)||district.length>40||/[\u0000-\u001f]/.test(district))
  throw new ApiError(400,'INVALID_ANALYTICS_FILTER','请选择有效周期或区县');
 const format=params.get('format')||'json';
 if(!['json','csv'].includes(format))throw new ApiError(400,'INVALID_ANALYTICS_FILTER','导出格式无效');
 return {days,district,format};
}

function csv(data){
 const columns=['date','users','publications','applications','services','bookings'];
 return '\uFEFF'+[columns.join(','),...data.daily.map(row=>columns.map(key=>row[key]??'').join(','))].join('\r\n')+'\r\n';
}
async function infrastructureStatus(production){
 if(!production)return {diskPercent:null,operatorChecks:null};
 const fs=require('node:fs/promises'),root='/var/lib/cunmeimei';
 const [status,operatorChecks]=await Promise.allSettled([
  fs.statfs(root),require('./platform-monitor').operationsSnapshot(root+'/ops-status.json')
 ]);
 const disk=status.value;
 const diskPercent=disk?.blocks?Math.round((1-disk.bavail/disk.blocks)*100):null;
 return {diskPercent,operatorChecks:operatorChecks.value||null};
}

function catalogDistribution(){
  const {projects}=require('../../miniprogram/utils/classification-contract');
  const {modeFor}=require('./category-contracts');
  const catalogBreakdown={};
  for(const project of projects){
   const mode=modeFor(project.publication.policy);
   catalogBreakdown[mode]=(catalogBreakdown[mode]||0)+1;
  }
  return catalogBreakdown;
}

function attach(repo,pool){
 repo.adminAnalytics=async({days,district,production,permissions=[]})=>{
  const {rows:[result]}=await pool.query(`
   WITH period AS (
    SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date AS last_day,
     ((now() AT TIME ZONE 'Asia/Shanghai')::date-($1::int-1))::timestamp AT TIME ZONE 'Asia/Shanghai' AS start
   ), registered_users AS (
    SELECT u.id,u.created_at,u.status FROM app_users u WHERE
     NOT $3::boolean OR EXISTS(SELECT 1 FROM app_identities i WHERE i.user_id=u.id AND i.provider='wechat_miniapp')
   ), active_users AS (SELECT id,created_at FROM registered_users WHERE status='active'), events AS (
    SELECT 'users' AS metric,u.created_at,NULL::text AS district FROM active_users u,period WHERE $2='' AND u.created_at>=period.start
    UNION ALL SELECT 'sessions',s.created_at,NULL::text FROM app_sessions s JOIN registered_users u ON u.id=s.user_id,period
      WHERE $2='' AND s.created_at>=period.start
    UNION ALL SELECT 'publications',p.created_at,p.district FROM publications p,period
     WHERE NOT p.is_test AND p.created_at>=period.start AND ($2='' OR p.district=$2)
    UNION ALL SELECT 'applications',a.created_at,a.district FROM merchant_applications a,period
     WHERE NOT a.is_test AND a.created_at>=period.start AND ($2='' OR a.district=$2)
    UNION ALL SELECT 'services',s.created_at,s.district FROM service_catalog s,period
     WHERE NOT s.is_test AND s.created_at>=period.start AND ($2='' OR s.district=$2)
    UNION ALL SELECT 'bookings',b.created_at,s.district FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id,period
     WHERE NOT s.is_test AND b.created_at>=period.start AND ($2='' OR s.district=$2)
      AND (NOT $3::boolean OR EXISTS(SELECT 1 FROM app_identities i WHERE i.user_id=b.user_id AND i.provider='wechat_miniapp'))
   ), daily AS (
    SELECT (created_at AT TIME ZONE 'Asia/Shanghai')::date AS day,
     count(*) FILTER(WHERE metric='users')::int AS users,
     count(*) FILTER(WHERE metric='publications')::int AS publications,
     count(*) FILTER(WHERE metric='applications')::int AS applications,
     count(*) FILTER(WHERE metric='services')::int AS services,
     count(*) FILTER(WHERE metric='bookings')::int AS bookings,
     count(*) FILTER(WHERE metric='sessions')::int AS sessions
    FROM events GROUP BY 1
   ), regional AS (
    SELECT district,count(*)::int AS total FROM events WHERE district IS NOT NULL AND district<>''
     AND metric IN ('publications','applications','services','bookings')
    GROUP BY district ORDER BY total DESC,district LIMIT 10
   ), decisions AS (
    SELECT count(*)::int AS reviewed,count(*) FILTER(WHERE a.action='published')::int AS approved,
     round(avg(extract(epoch FROM a.created_at-p.created_at)/3600),1)::float8 AS "averageHours"
    FROM admin_audit_events a JOIN publications p ON p.id=a.target_id,period
     WHERE a.target_type='publication' AND a.action IN ('published','rejected') AND a.created_at>=period.start
      AND NOT p.is_test AND ($2='' OR p.district=$2)
   )
   SELECT now() AS "asOf",
    (SELECT CASE WHEN $2='' THEN count(*)::int END FROM active_users) AS users,
    (SELECT CASE WHEN $2='' THEN count(*)::int END FROM registered_users) AS "registeredUsers",
    (SELECT CASE WHEN $2='' THEN coalesce(sum(sessions),0)::int END FROM daily) AS sessions,
    (SELECT coalesce(sum(publications),0)::int FROM daily) AS "newPublications",
    (SELECT coalesce(sum(applications),0)::int FROM daily) AS "newMerchantApplications",
    (SELECT coalesce(sum(bookings),0)::int FROM daily) AS bookings,
    CASE WHEN $4::boolean AND $2='' THEN jsonb_build_object(
      'projects',(SELECT count(*)::int FROM charity_projects),
      'requests',(SELECT count(*)::int FROM charity_requests r,period WHERE r.created_at>=period.start),
      'participation',(SELECT count(*)::int FROM charity_participations c,period WHERE c.created_at>=period.start)
    ) END AS charity,
    CASE WHEN $5::boolean AND $2='' THEN jsonb_build_object(
      'submitted',(SELECT count(*)::int FROM memorial_halls h WHERE h.status<>'deleted'
       AND EXISTS(SELECT 1 FROM memorial_submissions a WHERE a.hall_id=h.id)),
      'publicApproved',(SELECT count(*)::int FROM public_memorial_eligibility),
      'comments',(SELECT count(*)::int FROM memorial_comments c,period WHERE c.created_at>=period.start)
    ) END AS memorial,
    (SELECT CASE WHEN $2='' THEN count(DISTINCT s.user_id)::int END FROM app_sessions s
     JOIN active_users u ON u.id=s.user_id,period WHERE s.created_at>=period.start) AS "signedInUsers",
    (SELECT count(*)::int FROM publications p WHERE NOT p.is_test AND p.status='published'
      AND (p.expires_at IS NULL OR p.expires_at>now()) AND ($2='' OR p.district=$2)) AS "publishedPublications",
    (SELECT count(*)::int FROM verified_merchants m WHERE NOT m.is_test AND merchant_subject_current(m.id)
      AND ($2='' OR m.district=$2)) AS "verifiedMerchants",
    (SELECT count(*)::int FROM service_catalog s WHERE NOT s.is_test AND s.status='published' AND public_service_source_ok(s.id)
      AND ($2='' OR s.district=$2)) AS "listedServices",
    (SELECT count(*)::int FROM content_reports r,period WHERE r.created_at>=period.start AND ($2=''
      OR r.target_type='publication' AND EXISTS(SELECT 1 FROM publications p WHERE p.id=r.target_id AND p.district=$2 AND NOT p.is_test)
      OR r.target_type='service' AND EXISTS(SELECT 1 FROM service_catalog s WHERE s.id=r.target_id AND s.district=$2 AND NOT s.is_test))) AS reports,
    (SELECT count(*)::int FROM trust_appeals a,period WHERE $2='' AND a.created_at>=period.start AND a.status<>'pending') AS "resolvedAppeals",
    (SELECT row_to_json(decisions) FROM decisions) AS decisions,
    (SELECT coalesce(jsonb_agg(regional ORDER BY total DESC,district),'[]'::jsonb) FROM regional) AS regional,
    (SELECT jsonb_agg(jsonb_build_object('date',to_char(p.last_day-d.n,'YYYY-MM-DD'),
      'users',CASE WHEN $2='' THEN coalesce(x.users,0) END,'publications',coalesce(x.publications,0),
      'applications',coalesce(x.applications,0),'services',coalesce(x.services,0),'bookings',coalesce(x.bookings,0),
      'sessions',CASE WHEN $2='' THEN coalesce(x.sessions,0) END)
      ORDER BY d.n DESC) FROM period p CROSS JOIN generate_series(0,$1::int-1) d(n)
      LEFT JOIN daily x ON x.day=p.last_day-d.n) AS daily`,[days,district,production,permissions.includes('charity'),permissions.includes('operations')]);
  return {days,district,timeZone:'Asia/Shanghai',...result,catalogBreakdown:catalogDistribution()};
 };
 repo.recordAnalyticsExport=(accountId,days,rows)=>pool.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
  VALUES('analytics_csv_export','admin_analytics',$1,$2,$1)`,[accountId,JSON.stringify({days,rows})]);
}

module.exports={attach,options,csv,infrastructureStatus,catalogDistribution};
