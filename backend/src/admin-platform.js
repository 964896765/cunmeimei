'use strict';

const {ApiError,text,uuid}=require('./rules');
const {requirePermission}=require('./admin-permissions');
const {literalSearchPattern}=require('./search-pattern');
const {redact}=require('./trust-policy');
const {transaction}=require('./points-repository');
const {serviceReviewRevision}=require('./publication-records');
const {forumProjectIds,practicalInformationProjectIds}=require('../../miniprogram/utils/product-scope');
const communityProjects=[...forumProjectIds,...practicalInformationProjectIds];
const publications=`SELECT p.id,p.user_id,p.title,COALESCE(e.status,p.status) status,p.district,
  COALESCE(e.project_id,p.attributes->>'categoryId','') project,COALESCE(e.revision,p.revision) revision,
  CASE WHEN e.id IS NULL THEN 'publication' ELSE 'industry' END source,p.created_at,
  jsonb_build_object('expired',p.expires_at<=now(),'type',p.type) metadata
 FROM publications p LEFT JOIN industry_entries e ON e.id=p.id WHERE NOT p.is_test`;

const kinds={
 information:{permission:'operations',sql:publications+" AND NOT (COALESCE(e.project_id,p.attributes->>'categoryId','')=ANY($8::text[]) OR (e.id IS NULL AND p.type='community'))"},
 community:{permission:'operations',sql:publications+" AND (COALESCE(e.project_id,p.attributes->>'categoryId','')=ANY($8::text[]) OR (e.id IS NULL AND p.type='community'))"},
 merchants:{permission:'qualification',sql:`SELECT m.id,a.user_id,m.name title,m.status,m.district,'' project,0 revision,'merchant' source,m.created_at,
  jsonb_build_object('applicationId',a.id,'current',merchant_subject_current(m.id)) metadata
  FROM verified_merchants m JOIN merchant_applications a ON a.id=m.application_id WHERE NOT m.is_test AND NOT a.is_test`},
 services:{permission:'operations',sql:`SELECT s.id,a.user_id,s.title,s.status,s.district,COALESCE(e.project_id,'') project,${serviceReviewRevision('s')} revision,'service' source,s.created_at,
  jsonb_build_object('merchant',m.name,'merchantId',m.id,'applicationId',a.id,'entryId',e.id,'public',s.status='published' AND public_service_source_ok(s.id)) metadata
  FROM service_catalog s LEFT JOIN verified_merchants m ON m.id=s.merchant_id AND NOT m.is_test
  LEFT JOIN merchant_applications a ON a.id=m.application_id LEFT JOIN industry_service_links x ON x.service_id=s.id
  LEFT JOIN industry_entries e ON e.id=x.entry_id WHERE NOT s.is_test`},
 bookings:{permission:'operations',sql:`SELECT b.id,b.user_id,s.title,b.status,s.district,'' project,0 revision,'booking' source,b.created_at,
  jsonb_build_object('requestedAt',b.requested_at,'serviceId',s.id,'cancellation',b.system_cancellation_reason,
    'caseId',(SELECT c.id FROM business_cases c WHERE c.source_kind='booking' AND c.source_id=b.id)) metadata
  FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id WHERE NOT s.is_test`},
 cases:{permission:'operations',sql:`SELECT b.id,b.applicant_id user_id,b.snapshot->>'title' title,b.status,'' district,COALESCE(b.project_id,'') project,
  b.revision,'businesscase' source,b.created_at,jsonb_build_object('ownerId',b.owner_id,'sourceKind',b.source_kind) metadata FROM business_cases b`},
 reports:{permission:'operations',sql:`SELECT r.id,r.user_id,'内容举报' title,r.status,'' district,'' project,0 revision,'report' source,r.created_at,
  jsonb_build_object('targetType',r.target_type) metadata FROM content_reports r
  UNION ALL SELECT r.id,r.user_id,'行业举报',r.status,'',e.project_id,r.revision,'industryreport',r.created_at,'{}'::jsonb
  FROM industry_reports r JOIN industry_entries e ON e.id=r.entry_id
  UNION ALL SELECT id,user_id,'资讯纠错',status,'','',revision,'homereport',created_at,'{}'::jsonb FROM home_content_reports
  UNION ALL SELECT id,user_id,'纪念馆争议',status,'','',revision,'memorialreport',created_at,'{}'::jsonb FROM memorial_reports`},
 qualifications:{permission:'qualification',sql:`SELECT id,user_id,scope title,status,'' district,'' project,revision,'qualification' source,created_at,
  jsonb_build_object('validUntil',valid_until) metadata FROM qualification_checks
  UNION ALL SELECT id,user_id,'行业主体资质',status,'',project_id,revision,'industrycredential',created_at,
  jsonb_build_object('validUntil',valid_until) FROM industry_credentials`},
 memorials:{permission:'operations',sql:`SELECT h.id,NULL::uuid user_id,h.payload->>'name' title,h.status,'' district,'' project,h.revision,'memorialhall' source,h.created_at,
  jsonb_build_object('publicState',h.public_review_state,'publicAllowed',h.public_allowed,
   'members',(SELECT count(*)::int FROM memorial_members m JOIN app_users u ON u.id=m.user_id WHERE m.hall_id=h.id AND m.revoked_at IS NULL
     AND m.authorization_id=h.authorization_id AND u.status='active' AND h.status='published'
     AND EXISTS(SELECT 1 FROM memorial_authorizations a JOIN app_users owner ON owner.id=h.owner_id WHERE a.id=h.authorization_id
      AND a.status='verified' AND a.subject_hash=h.subject_hash AND owner.status='active')),
   'comments',(SELECT count(*)::int FROM memorial_comments c WHERE c.hall_id=h.id AND c.status='pending'),
   'reports',(SELECT count(*)::int FROM memorial_reports r WHERE r.hall_id=h.id AND r.status='pending')) metadata
  FROM memorial_halls h WHERE h.status<>'deleted' AND EXISTS(SELECT 1 FROM memorial_submissions a WHERE a.hall_id=h.id)`}
};
const typesFor=permissions=>Object.entries(kinds).filter(([,value])=>permissions.includes(value.permission)).map(([key])=>key);
function filters(params){
 const page=Number(params.get('page')||1),q=text(params.get('q')||'',80),status=text(params.get('status')||'',30),
  district=text(params.get('district')||'',80),project=text(params.get('project')||'',16),uid=params.get('userId')||'';
 if(!Number.isSafeInteger(page)||page<1||page>500||status&&!/^[a-z_]+$/.test(status)
  ||project&&!/^C\d{2}G\d{2}S\d{2}$/.test(project)||uid&&!uuid(uid))
  throw new ApiError(400,'INVALID_MANAGEMENT_FILTER','请输入有效筛选条件');
 return {page,q,status,district,project,uid};
}

function attach(repo,pool){
 repo.adminPlatformRecords=async(kind,params,session)=>{
  if(!Object.hasOwn(kinds,kind))throw new ApiError(404,'UNKNOWN_MANAGEMENT_RECORD','管理记录类型不存在');
  const scope=kinds[kind];requirePermission(session,scope.permission);
  const {page,q,status,district,project,uid}=filters(params);
  const result=await pool.query(`WITH records AS (${scope.sql})
   SELECT id,user_id AS "userId",title,status,district,project,revision,source,created_at AS "createdAt",metadata
   FROM records WHERE ($1='' OR status=$1) AND ($2='' OR id::text=$2 OR title ILIKE $3)
    AND ($4='' OR district=$4) AND ($5='' OR project=$5)
    AND ($6::uuid IS NULL OR user_id=$6 OR source='businesscase' AND metadata->>'ownerId'=$6::text)
    AND cardinality($8::text[])>0
   ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET $7`,
   [status,q,literalSearchPattern(q),district,project,uid||null,(page-1)*20,communityProjects]);
  return {items:result.rows.slice(0,20).map(row=>({...row,title:redact(row.title),metadata:{
   ...row.metadata,...(row.metadata.merchant?{merchant:redact(row.metadata.merchant)}:{})
  }})),page,hasMore:result.rows.length>20};
 };
 repo.pausePlatformService=(id,revision,reason,session)=>transaction(pool,async c=>{
  const {rows:[service]}=await c.query(`SELECT id,merchant_id,status FROM service_catalog
   WHERE id=$1 AND merchant_id IS NOT NULL AND NOT is_test FOR UPDATE`,[id]);
  const stale=()=>new ApiError(409,'SERVICE_CHANGED','服务状态或版本已变化，请刷新后重试');
  if(service?.status!=='published')throw stale();
  const {rows:[current]}=await c.query(`SELECT ${serviceReviewRevision('s')} revision,
    EXISTS(SELECT 1 FROM industry_service_links l WHERE l.service_id=s.id) linked FROM service_catalog s WHERE id=$1`,[id]);
  if(current.linked)throw new ApiError(409,'SERVICE_SOURCE_EDIT_REQUIRED','请在关联行业原单上办理下架');
  if(current.revision!==revision)throw stale();
  await c.query("UPDATE service_catalog SET status='draft' WHERE id=$1",[id]);
  await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
   VALUES('service_platform_paused','service',$1,$2,$3)`,[id,reason,session.accountId]);
  await c.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
   SELECT m.user_id,'服务已暂停展示',$3,'merchant-service',$1 FROM merchant_members m JOIN app_users u ON u.id=m.user_id
    WHERE m.merchant_id=$2 AND m.role='owner' AND m.status='active' AND u.status='active'`,[id,service.merchant_id,reason]);
  return {ok:true};
 });
 repo.searchPlatform=async(query,session)=>{
  const q=text(query,80,2),known=typesFor(session.permissions).filter(kind=>!['reports','qualifications'].includes(kind));
  const params=new URLSearchParams({q});
  const groups=await Promise.all(known.map(async kind=>{
   const {items}=await repo.adminPlatformRecords(kind,params,session);
   return {kind,items:items.slice(0,5).map(({id,title,status,district,project})=>({id,title,status,district,project}))};
  }));
  return {groups:groups.filter(group=>group.items.length)};
 };
 repo.adminMessageSummary=async()=>{
  const {rows}=await pool.query(`SELECT n.target_kind AS "kind", count(*)::int AS inbox,
   count(*) FILTER(WHERE n.read_at IS NOT NULL)::int AS read,
   count(*) FILTER(WHERE w.state='sent')::int AS sent,
   count(*) FILTER(WHERE w.state='rejected')::int AS rejected,
   count(*) FILTER(WHERE w.state IN ('unknown','sending'))::int AS pending
   FROM user_notifications n LEFT JOIN wechat_notice_deliveries w ON w.notification_id=n.id
   WHERE n.created_at>=now()-interval '30 days' GROUP BY n.target_kind ORDER BY n.target_kind`);
  const sms=await pool.query(`SELECT purpose,state,count(*)::int AS total FROM sms_challenges
   WHERE created_at>=now()-interval '30 days' GROUP BY purpose,state ORDER BY purpose,state`);
  return {items:rows,sms:sms.rows,days:30};
 };
 repo.adminBookingHistory=async id=>{
  const booking=(await pool.query(`SELECT b.id,b.user_id FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id
   WHERE b.id=$1 AND NOT s.is_test`,[id])).rows[0];
  if(!booking)throw new ApiError(404,'BOOKING_NOT_FOUND','预约原单不存在');
  const {rows}=await pool.query(`SELECT id,title,body,created_at AS "createdAt" FROM user_notifications
   WHERE user_id=$1 AND target_kind='booking' AND target_id=$2 ORDER BY created_at,id LIMIT 50`,[booking.user_id,id]);
  return {items:rows.map(row=>({...row,title:redact(row.title),body:redact(row.body)}))};
 };
 repo.adminPlatformAudit=async(params,session)=>{
  const {page,q}=filters(params);
  if(!session.accountId&&!session.permissions.includes('system'))requirePermission(session,'system');
  const all=session.role==='superadmin',system=session.permissions.includes('system');
  const {rows}=await pool.query(`SELECT e.action,e.target_type AS "kind",e.target_id AS "targetId",a.display_name AS actor,e.created_at AS "createdAt"
   FROM admin_audit_events e LEFT JOIN admin_accounts a ON a.id=e.admin_account_id
   WHERE ($1::boolean OR e.admin_account_id=$2 AND e.action<>'admin_access' OR $6::boolean AND e.action='admin_access')
    AND ($3='' OR e.target_id::text=$3 OR e.action ILIKE $4)
   ORDER BY e.created_at DESC,e.id DESC LIMIT 21 OFFSET $5`,
   [all,session.accountId,q,literalSearchPattern(q),(page-1)*20,system]);
  return {page,items:rows.slice(0,20),hasMore:rows.length>20};
 };
}

module.exports={attach,typesFor};
