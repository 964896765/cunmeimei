'use strict';

const {ApiError,text,uuid}=require('./rules');
const {requirePermission}=require('./admin-permissions');
const {literalSearchPattern}=require('./search-pattern');
const {redact}=require('./trust-policy');
const {transaction}=require('./points-repository');
const {serviceReviewRevision}=require('./publication-records');
const {requireCurrentMerchantSubject}=require('./operations-pg');
const {forumProjectIds,practicalInformationProjectIds}=require('../../miniprogram/utils/product-scope');
const communityProjects=[...forumProjectIds,...practicalInformationProjectIds];
const serviceModerationAction=alias=>`(SELECT e.action FROM admin_audit_events e
 WHERE e.target_type='service' AND e.target_id=${alias}.id
 AND e.action IN ('service_disabled','service_published','service_platform_paused','service_correction_allowed','report_removed')
 ORDER BY e.created_at DESC,e.id DESC LIMIT 1)`;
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
  jsonb_build_object('merchant',m.name,'merchantId',m.id,'applicationId',a.id,'entryId',e.id,
   'public',s.status='published' AND public_service_source_ok(s.id) AND EXISTS(SELECT 1 FROM service_regions r WHERE r.name=s.district AND r.enabled),
   'canAllowCorrection',coalesce(s.status='disabled' AND x.service_id IS NULL AND merchant_subject_current(m.id)
    AND ${serviceModerationAction('s')}='service_disabled',false)) metadata
  FROM service_catalog s LEFT JOIN verified_merchants m ON m.id=s.merchant_id AND NOT m.is_test
  LEFT JOIN merchant_applications a ON a.id=m.application_id LEFT JOIN industry_service_links x ON x.service_id=s.id
  LEFT JOIN industry_entries e ON e.id=x.entry_id WHERE NOT s.is_test`},
 bookings:{permission:'operations',sql:`SELECT b.id,b.user_id,s.title,b.status,s.district,'' project,0 revision,'booking' source,b.created_at,
  jsonb_build_object('requestedAt',b.requested_at,'serviceId',s.id,'cancellation',b.system_cancellation_reason,
    'cancellationNote',b.platform_cancellation_note,'merchant',m.name,
    'canCancel',b.status='pending_confirm' AND coalesce(b.hold_expires_at>clock_timestamp(),false)
      AND NOT EXISTS(SELECT 1 FROM business_cases c WHERE c.source_kind='booking' AND c.source_id=b.id),
    'caseId',(SELECT c.id FROM business_cases c WHERE c.source_kind='booking' AND c.source_id=b.id)) metadata
  FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id
  LEFT JOIN verified_merchants m ON m.id=s.merchant_id AND NOT m.is_test WHERE NOT s.is_test`},
 cases:{permission:'operations',sql:`SELECT b.id,b.applicant_id user_id,b.snapshot->>'title' title,b.status,
  coalesce(p.district,s.district,'') district,COALESCE(b.project_id,'') project,b.revision,'businesscase' source,b.created_at,
  jsonb_build_object('ownerId',b.owner_id,'sourceKind',b.source_kind,'merchant',m.name,'bookingStatus',r.status) metadata
  FROM business_cases b LEFT JOIN publications p ON p.id=b.publication_id
  LEFT JOIN booking_requests r ON r.id=b.booking_id LEFT JOIN service_catalog s ON s.id=r.service_id
  LEFT JOIN verified_merchants m ON m.id=s.merchant_id WHERE NOT coalesce(p.is_test,s.is_test,false)`},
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
 require('./admin-message-receipts').attach(repo,pool);
 repo.adminRecordOverview=kind=>{
  const sql=kinds[kind].sql.replace('$8::text[]','$1::text[]');
  return require('./admin-workspace-overview').aggregate(pool,
   "SELECT $2::text AS kind,status,created_at FROM ("+sql+") AS records",[communityProjects,kind]);
 };
 repo.adminPlatformRecords=async(kind,params,session)=>{
  if(!Object.hasOwn(kinds,kind))throw new ApiError(404,'UNKNOWN_MANAGEMENT_RECORD','管理记录类型不存在');
  const scope=kinds[kind];requirePermission(session,scope.permission);
  const {page,q,status,district,project,uid}=filters(params);
  const result=await pool.query(`WITH records AS (${scope.sql})
   SELECT id,user_id AS "userId",title,status,district,project,revision,source,created_at AS "createdAt",metadata
   FROM records WHERE ($1='' OR status=$1) AND ($2='' OR id::text=$2 OR title ILIKE $3 OR metadata->>'merchant' ILIKE $3)
    AND ($4='' OR district=$4) AND ($5='' OR project=$5)
    AND ($6::uuid IS NULL OR user_id=$6 OR source='businesscase' AND metadata->>'ownerId'=$6::text)
    AND cardinality($8::text[])>0
   ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET $7`,
   [status,q,literalSearchPattern(q),district,project,uid||null,(page-1)*20,communityProjects]);
  return {items:result.rows.slice(0,20).map(row=>({...row,title:redact(row.title),metadata:{
   ...row.metadata,...(row.metadata.merchant?{merchant:redact(row.metadata.merchant)}:{})
  }})),page,hasMore:result.rows.length>20};
 };
 repo.changePlatformService=(id,mode,{revision,reason},session)=>transaction(pool,async c=>{
  const correction=mode==='allow-correction';
  const from=correction?'disabled':'published';
  const event=correction?'service_correction_allowed':'service_platform_paused';
  const title=correction?'服务可整改后重新提交':'服务已暂停展示';
  const stale=()=>new ApiError(409,'SERVICE_CHANGED','服务状态或版本已变化，请刷新后重试');
  if(!session.accountId||!(await c.query(`SELECT 1 FROM admin_accounts WHERE id=$1 AND revision=$2
   AND active AND role IN ('operator','superadmin') FOR SHARE`,[session.accountId,session.accountRevision])).rowCount)
   throw new ApiError(403,'ADMIN_FORBIDDEN','需要有运营权限的个人管理员');
  const {rows:[record]}=await c.query(`SELECT s.merchant_id FROM service_catalog s JOIN verified_merchants m ON m.id=s.merchant_id
    WHERE s.id=$1 AND s.status=$2 AND NOT s.is_test AND NOT m.is_test`,[id,from]);
  if(!record)throw stale();
  if(correction) {
   const linked=await c.query('SELECT 1 FROM industry_service_links WHERE service_id=$1',[id]);
   if(linked.rowCount)throw new ApiError(409,'SERVICE_SOURCE_EDIT_REQUIRED','请在关联行业原单上办理整改');
   await requireCurrentMerchantSubject(c,record.merchant_id);
  }
  const locked=await c.query("SELECT 1 FROM service_catalog WHERE id=$1 AND merchant_id=$2 AND status=$3 AND NOT is_test FOR UPDATE",
   [id,record.merchant_id,from]);
  if(!locked.rowCount)throw stale();
  const {rows:[current]}=await c.query(`SELECT ${serviceReviewRevision('s')} revision,
    ${serviceModerationAction('s')} AS "lastAction",
    EXISTS(SELECT 1 FROM industry_service_links l WHERE l.service_id=s.id) linked FROM service_catalog s WHERE id=$1`,[id]);
  if(current.linked)throw new ApiError(409,'SERVICE_SOURCE_EDIT_REQUIRED','请在关联行业原单上办理状态变更');
  if(current.revision!==revision)throw stale();
  if(correction&&current.lastAction!=='service_disabled')
   throw new ApiError(409,'SERVICE_CORRECTION_UNAVAILABLE','仅可为内容审核退回的服务开启整改，其他停用按对应处置流程办理');
  await c.query("UPDATE service_catalog SET status='draft' WHERE id=$1",[id]);
  await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
   VALUES($1,'service',$2,$3,$4)`,[event,id,reason,session.accountId]);
  await c.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
   SELECT m.user_id,$4,$3,'merchant-service',$1 FROM merchant_members m JOIN app_users u ON u.id=m.user_id
    WHERE m.merchant_id=$2 AND m.role='owner' AND m.status='active' AND u.status='active'`,[id,record.merchant_id,reason,title]);
  return {ok:true,status:'draft'};
 });
 repo.adminServiceReceipts=async(id,opts)=>{
  if(!(await pool.query('SELECT 1 FROM service_catalog WHERE id=$1 AND NOT is_test',[id])).rowCount)
   throw new ApiError(404,'SERVICE_NOT_FOUND','服务原单不存在');
  const [{rows},{rows:events}]=await Promise.all([
   pool.query(`SELECT id,title,body,created_at AS "createdAt",read_at AS "readAt",created_at::text AS "_cursorTime"
    FROM user_notifications WHERE target_kind='merchant-service' AND target_id=$1
    AND ($2::timestamptz IS NULL OR (created_at,id)<($2,$3::uuid))
    ORDER BY created_at DESC,id DESC LIMIT $4`,[id,opts.before?.t||null,opts.before?.id||null,opts.size+1]),
   pool.query(`SELECT e.action,e.notes,a.display_name AS actor,e.created_at AS "createdAt"
    FROM admin_audit_events e LEFT JOIN admin_accounts a ON a.id=e.admin_account_id
    WHERE e.target_type='service' AND e.target_id=$1 AND e.action IN
    ('service_platform_paused','service_correction_allowed','service_published','service_disabled','report_removed')
    ORDER BY e.created_at DESC,e.id DESC LIMIT 20`,[id])
  ]);
  const actions=events.map(({notes,...item})=>{
   if(['service_disabled','service_published'].includes(item.action)){
    try{notes=JSON.parse(notes)?.response||'';}catch{}
   }
   if(item.action==='report_removed')notes='已核查举报并下架服务，详情见举报管理。';
   return {...item,notes:redact(notes)};
  });
  return {...require('./cursor-page').pack(rows.map(item=>({...item,title:redact(item.title),body:redact(item.body)})),opts),actions};
 };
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
 repo.cancelPlatformBooking=(id,input,session)=>transaction(pool,async c=>{
  requirePermission(session,'operations');
  if(!session.accountId||!(await c.query(`SELECT id FROM admin_accounts WHERE id=$1 AND revision=$2
    AND active AND role IN ('operator','superadmin') FOR SHARE`,[session.accountId,session.accountRevision])).rowCount)
   throw new ApiError(403,'ADMIN_FORBIDDEN','需要有运营权限的个人管理员');
  if(input?.confirmed!==true)throw new ApiError(400,'BOOKING_CANCEL_CONFIRMATION_REQUIRED','请核实预约情况并确认取消');
  const reason=require('./platform-governance').plain(input.reason,300,8);
  const {rows:[item]}=await c.query(`UPDATE booking_requests b SET status='cancelled',updated_at=clock_timestamp(),
   system_cancellation_reason='platform_canceled',platform_cancellation_note=$2
   FROM service_catalog s WHERE b.id=$1 AND s.id=b.service_id AND NOT s.is_test
    AND b.status='pending_confirm' AND b.hold_expires_at>clock_timestamp()
    AND NOT EXISTS(SELECT 1 FROM business_cases bc WHERE bc.source_kind='booking' AND bc.source_id=b.id)
   RETURNING b.user_id,s.merchant_id`,[id,reason]);
  if(!item)throw new ApiError(409,'BOOKING_STATE_CHANGED','预约已变化，仅可取消有效期内且未进入双方办理的待确认预约');
  await c.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
   SELECT $2::uuid,'平台核查后取消预约',$4::text,'booking',$1::uuid
   UNION ALL
   SELECT m.user_id,'平台核查后取消预约',$4::text,'merchant-booking-record',$1::uuid
   FROM merchant_members m JOIN app_users u ON u.id=m.user_id AND u.status='active'
   JOIN verified_merchants v ON v.id=m.merchant_id AND v.status='active'
   WHERE m.merchant_id=$3 AND m.status='active' AND m.role='owner' AND m.user_id<>$2`,[id,item.user_id,item.merchant_id,reason]);
  await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
   VALUES('booking_platform_canceled','booking',$1,$2,$3)`,[id,reason,session.accountId]);
  return {ok:true};
 });
 repo.adminBookingHistory=async(id,page)=>{
  const booking=(await pool.query(`SELECT b.id,b.user_id FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id
   WHERE b.id=$1 AND NOT s.is_test`,[id])).rows[0];
  if(!booking)throw new ApiError(404,'BOOKING_NOT_FOUND','预约原单不存在');
  const [{rows},{rows:audit}]=await Promise.all([
   pool.query(`SELECT id,title,body,created_at AS "createdAt",read_at AS "readAt",
    CASE WHEN target_kind='booking' THEN 'customer' ELSE 'merchant' END AS audience
    FROM user_notifications WHERE target_id=$2 AND ((target_kind='booking' AND user_id=$1) OR target_kind='merchant-booking-record')
    ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET $3`,[booking.user_id,id,(page-1)*20]),
   pool.query(`SELECT e.action,e.notes,a.display_name AS actor,e.created_at AS "createdAt"
    FROM admin_audit_events e LEFT JOIN admin_accounts a ON a.id=e.admin_account_id
    WHERE e.target_type='booking' AND e.target_id=$1
    AND e.action IN ('booking_platform_canceled','business_case_booking_sync','booking_source_unavailable')
    ORDER BY e.created_at DESC,e.id DESC LIMIT 20`,[id])
  ]);
  return {items:rows.slice(0,20).map(row=>({...row,title:redact(row.title),body:redact(row.body)})),
   actions:audit.map(row=>({...row,notes:redact(row.notes)})),hasMore:rows.length>20};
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
