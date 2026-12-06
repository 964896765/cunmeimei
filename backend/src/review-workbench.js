'use strict';
const {hasRole,permissionsFor,requirePermission,taskPermission}=require('./admin-permissions');
const {ApiError}=require('./rules');
const {redact}=require('./trust-policy');
const {literalSearchPattern}=require('./search-pattern');
const {taskContext}=require('./admin-review-context');
// Metadata only: private messages and qualification evidence require audited reads.
const tasks=`
 SELECT 'publication' kind,p.id,p.created_at, p.title title,p.user_id,
  CASE WHEN EXISTS(SELECT 1 FROM risk_cases r WHERE r.target_id=p.id AND r.status='pending') THEN 1 ELSE 3 END priority,
  jsonb_build_object('revision',p.revision,'district',p.district,'type',p.type,'summary',left(p.description,160),
   'signals',coalesce((SELECT jsonb_agg(DISTINCT s.value) FROM risk_cases r CROSS JOIN LATERAL jsonb_array_elements_text(r.signals) s WHERE r.target_id=p.id AND r.status='pending'),'[]'::jsonb)) metadata
 FROM publications p WHERE p.status='pending' AND NOT p.is_test AND NOT EXISTS(SELECT 1 FROM industry_entries e WHERE e.id=p.id)
 UNION ALL
 SELECT 'risk',id,created_at,'风险内容待复核',user_id,0,jsonb_build_object('targetType',target_type,'targetId',target_id,'signals',signals) FROM risk_cases WHERE status='pending'
 UNION ALL
 SELECT 'qualification',p.id,p.created_at,p.title,p.user_id,2,jsonb_build_object('revision',p.revision,'scope','publication:'||p.id,'district',p.district,'projectId',p.attributes->>'categoryId')
 FROM publications p WHERE p.status='pending' AND p.type='housing' AND NOT p.is_test AND NOT EXISTS(SELECT 1 FROM qualification_checks q WHERE q.user_id=p.user_id AND q.scope='publication:'||p.id AND q.status='verified' AND q.valid_until>now() AND q.publication_revision=p.revision)
 UNION ALL
 SELECT 'merchant',id,created_at,name,user_id,2,jsonb_build_object('status',status,'district',district,'version',updated_at) FROM merchant_applications WHERE status IN ('pending','in_review','needs_documents') AND NOT is_test
 UNION ALL
 SELECT 'report',r.id,r.created_at,coalesce(p.title,s.title,'举报待处理'),r.user_id,0,
  jsonb_build_object('targetType',r.target_type,'targetId',r.target_id,'reason',r.reason,'district',coalesce(p.district,s.district))
  FROM content_reports r LEFT JOIN publications p ON r.target_type='publication' AND p.id=r.target_id AND NOT p.is_test
  LEFT JOIN service_catalog s ON r.target_type='service' AND s.id=r.target_id AND NOT s.is_test WHERE r.status='pending'
 UNION ALL
 SELECT 'appeal',id,created_at,'处置申诉待复核',user_id,1,jsonb_build_object('revision',revision) FROM trust_appeals WHERE status='pending'
 UNION ALL
 SELECT 'privacy',id,created_at,'数据权利请求',user_id,1,jsonb_build_object('kind',kind,'revision',revision) FROM privacy_requests WHERE status IN ('pending','reviewing')
 UNION ALL
 SELECT 'contact',r.id,r.created_at,coalesce(p.title,'联系申请超过48小时未处理'),r.owner_id,2,
  jsonb_build_object('publicationId',r.publication_id,'district',p.district,'summary','联系申请超过48小时未处理')
  FROM contact_requests r LEFT JOIN publications p ON p.id=r.publication_id AND NOT p.is_test
  WHERE r.status='pending' AND r.ended_at IS NULL AND r.created_at<now()-interval '48 hours'
 UNION ALL
 SELECT 'service',id,created_at,title,NULL::uuid,3,jsonb_build_object('merchantId',merchant_id,'district',district,'summary',left(description,160)) FROM service_catalog WHERE status='pending_review' AND NOT is_test
 UNION ALL
 SELECT 'points',id,created_at,CASE WHEN status='reversal_pending' THEN '贡献积分待冲正' ELSE '贡献积分风险复核' END,user_id,1,jsonb_build_object('status',status,'rule',rule_code,'amount',amount,'signals',signals,'revision',revision) FROM points_reward_events WHERE status IN ('review','reversal_pending')
 UNION ALL
 SELECT 'rewardappeal',a.id,a.created_at,'贡献积分申诉',a.user_id,1,jsonb_build_object('rewardId',a.reward_id,'amount',e.amount,'status',a.source_status,'revision',a.revision,'rewardRevision',e.revision) FROM points_reward_appeals a JOIN points_reward_events e ON e.id=a.reward_id WHERE a.status='pending'
 UNION ALL
 SELECT 'homecontent',id,created_at,payload->>'title',NULL::uuid,2,jsonb_build_object('kind',kind,'revision',revision,'summary',left(payload->>'summary',160)) FROM home_content WHERE status='draft'
 UNION ALL
 SELECT 'homereport',r.id,r.created_at,c.payload->>'title',r.user_id,0,
  jsonb_build_object('contentId',r.content_id,'revision',r.revision) FROM home_content_reports r JOIN home_content c ON c.id=r.content_id WHERE r.status='pending'
 UNION ALL SELECT 'benefit',id,created_at,snapshot->>'title',user_id,2,jsonb_build_object('revision',revision,'expiresAt',expires_at) FROM benefit_orders WHERE status='pending'
 UNION ALL SELECT 'promotion',id,created_at,title,user_id,2,jsonb_build_object('revision',revision) FROM ad_campaigns WHERE status='pending'
 UNION ALL SELECT 'advertiser',id,created_at,name,user_id,2,jsonb_build_object('revision',revision) FROM advertisers WHERE status='pending'
 UNION ALL SELECT 'industry',id,created_at,payload->>'title',user_id,2,jsonb_build_object('revision',revision,'projectId',project_id,'district',payload->>'district','summary',left(payload->>'detail',160)) FROM industry_entries WHERE status='pending'
 UNION ALL SELECT 'industrycredential',id,created_at,'项目主体与专项资质待核验',user_id,2,jsonb_build_object('revision',revision,'projectId',project_id) FROM industry_credentials WHERE status='pending'
 UNION ALL SELECT 'industryreport',r.id,r.created_at,coalesce(r.source_snapshot->>'title',e.payload->>'title','行业项目举报待核查'),r.user_id,0,
  jsonb_build_object('revision',r.revision,'entryId',r.entry_id,'projectId',e.project_id,'district',coalesce(r.source_snapshot->>'district',e.payload->>'district'))
  FROM industry_reports r JOIN industry_entries e ON e.id=r.entry_id WHERE r.status='pending'
 UNION ALL SELECT 'businesscase',id,updated_at,snapshot->>'title',applicant_id,0,jsonb_build_object('revision',revision,'sourceKind',source_kind) FROM business_cases WHERE status='disputed'
 UNION ALL SELECT 'charityrequest',id,updated_at,CASE kind WHEN 'aid' THEN '援助办理' WHEN 'oversight' THEN '公益监督反馈' ELSE '公益提议' END,NULL::uuid,
  CASE WHEN status='delivery_issue' OR kind='oversight' THEN 0 ELSE 2 END,jsonb_build_object('status',status,'revision',revision,'kind',kind)
  FROM charity_requests WHERE status IN ('submitted','delivery_issue')
 UNION ALL SELECT 'charityparticipation',id,created_at,'公益参与凭证待核验',NULL::uuid,2,jsonb_build_object('status',status,'revision',revision,'kind',kind)
  FROM charity_participations WHERE status='submitted'
 UNION ALL SELECT 'memorialauth',a.id,a.created_at,'纪念馆家属授权待核验',NULL::uuid,1,jsonb_build_object('revision',a.revision,'hallId',a.hall_id)
  FROM memorial_authorizations a JOIN memorial_halls h ON h.authorization_id=a.id AND h.status<>'deleted' WHERE a.status='pending'
 UNION ALL SELECT 'memorialhall',id,updated_at,'纪念馆内容待核查',NULL::uuid,1,jsonb_build_object('revision',revision)
  FROM memorial_halls WHERE status='pending_review'
 UNION ALL SELECT 'memorialpublic',id,updated_at,'纪念馆公开申请待审核',NULL::uuid,1,jsonb_build_object('revision',revision)
  FROM memorial_halls WHERE status='published' AND public_review_state='pending'
 UNION ALL SELECT 'memorialreport',id,created_at,'纪念馆争议待处理',NULL::uuid,0,jsonb_build_object('revision',revision,'hallId',hall_id)
  FROM memorial_reports WHERE status='pending'
 UNION ALL SELECT 'memorialcomment',id,created_at,'纪念馆留言待审核',NULL::uuid,1,jsonb_build_object('revision',revision,'hallId',hall_id)
  FROM memorial_comments WHERE status='pending'
`;
const kinds=['publication','risk','qualification','merchant','report','appeal','privacy','contact','service','operations','points','rewardappeal','homecontent','homereport','benefit','promotion','advertiser','industry','industrycredential','industryreport','businesscase','charityrequest','charityparticipation','memorialauth','memorialhall','memorialpublic','memorialreport','memorialcomment'];
const reports=['report','homereport','industryreport','memorialreport'];
const versionOf=alias=>`coalesce(${alias}.metadata->>'revision',${alias}.metadata->>'version',extract(epoch FROM ${alias}.created_at)::text)`;
const deadline=`t.created_at+make_interval(hours=>CASE WHEN t.priority<=1 THEN $11::int WHEN t.priority=2 THEN $12::int ELSE $13::int END)`;
const invalidFilter=()=>new ApiError(400,'INVALID_QUEUE_FILTER','待办筛选或分页无效');
function queryOptions(params){
 const kind=params.get('kind')||'',page=Number(params.get('page')||1),size=Number(params.get('size')||20);
 if(kind&&!kinds.includes(kind)||!Number.isSafeInteger(page)||page<1||page>500||!Number.isSafeInteger(size)||size<1||size>50)throw invalidFilter();
 const result={kind,page,size};
 for(const [key,allowed] of Object.entries({focus:['high','overdue','reports'],owner:['mine','unassigned'],sort:['due','recent'],days:['1','7','30']})){
  const value=params.get(key);
  if(value){if(!allowed.includes(value))throw invalidFilter();result[key]=value;}
 }
 for(const [key,limit] of [['q',80],['district',40]]){
  const value=(params.get(key)||'').trim();
  if(value){if(value.length>limit||/[\u0000-\u001f]/.test(value))throw invalidFilter();result[key]=value;}
 }
 return result;
}
function attachWorkbench(repo,pool){
 repo.reviewHistory=async(kind,id,session)=>{
  if(!kinds.includes(kind)||!require('./rules').uuid(id))throw invalidFilter();
  requirePermission(session,taskPermission(kind));
  const directKinds={qualification:'publication',service:'service',merchant:'merchant',industry:'industry',
   privacy:'privacy_request',report:'report',industryreport:'industry',homecontent:'home_content',risk:'risk'};
  const events=(await pool.query(`SELECT e.action,e.created_at AS "createdAt",a.display_name AS actor
    FROM admin_audit_events e LEFT JOIN admin_accounts a ON a.id=e.admin_account_id
    WHERE e.target_type=ANY($1::text[]) AND e.target_id=$2 ORDER BY e.created_at DESC,e.id DESC LIMIT 50`,
   [[kind,directKinds[kind]||kind],id])).rows;
  // Read the same activity ledger as the specialty module, without copying private replies.
  if(['memorialhall','memorialpublic'].includes(kind))events.push(...(await pool.query(`
   SELECT e.action,e.created_at AS "createdAt",a.display_name AS actor
   FROM memorial_audit e LEFT JOIN admin_accounts a ON a.id::text=e.actor
   WHERE e.hall_id=$1 AND e.action NOT LIKE 'authorization_%'
   ORDER BY e.created_at DESC,e.id DESC LIMIT 50`,[id])).rows);
  if(['charityrequest','charityparticipation'].includes(kind))events.push(...(await pool.query(`
   SELECT e.operation AS action,e.created_at AS "createdAt",a.display_name AS actor
   FROM charity_audit e LEFT JOIN admin_accounts a ON a.id=e.admin_id
   WHERE e.record_id=$1 ORDER BY e.created_at DESC,e.id DESC LIMIT 50`,[id])).rows);
  return events.sort((a,b)=>b.createdAt-a.createdAt).slice(0,50);
 };
 repo.reviewTask=async(kind,id,role,permissions=permissionsFor(role),accountId=null)=>{
  requirePermission({permissions},taskPermission(kind));
  if(kind==='businesscase'&&!hasRole(role,'operator'))throw new ApiError(403,'OPERATOR_REQUIRED','双方私密业务争议仅运营处理角色可读取');
  if(!kinds.includes(kind))throw new ApiError(400,'INVALID_TASK','待办类型无效');
  const c=await pool.connect();try{
   await c.query('BEGIN');
   const task=(await c.query(`WITH tasks AS (${tasks})
    SELECT t.kind,t.id,t.title,t.user_id AS "userId",t.metadata,${versionOf('t')} AS "sourceVersion",
     a.assignee_id AS "assigneeId",aa.display_name AS assignee
    FROM tasks t LEFT JOIN admin_review_assignments a
      ON a.kind=t.kind AND a.target_id=t.id AND a.source_version=${versionOf('t')}
    LEFT JOIN admin_accounts aa ON aa.id=a.assignee_id AND aa.active
    WHERE t.kind=$1 AND t.id=$2`,[kind,id])).rows[0];
   if(!task)throw new ApiError(409,'TASK_CHANGED','任务已处理，请刷新待办');
   let detail={};
   if(kind==='businesscase'){if(!hasRole(role,'operator'))detail={description:'双方私密约定和争议仅运营处理角色按需读取。'};else detail=await repo.adminBusinessCase(id,{client:c,accountId});}
   if(['benefit','promotion','advertiser','industry','industrycredential','industryreport'].includes(kind)){
    const table={benefit:'benefit_orders',promotion:'ad_campaigns',advertiser:'advertisers',industry:'industry_entries',industrycredential:'industry_credentials',industryreport:'industry_reports'}[kind];
    const columns=kind==='industryreport'?'entry_id,revision,status':'*';
    detail=(await c.query('SELECT '+columns+' FROM '+table+' WHERE id=$1',[id])).rows[0];
    if(kind==='industryreport'){
     const row=(await c.query("SELECT status,revision,payload->>'title' title FROM industry_entries WHERE id=$1",[detail.entry_id])).rows[0];
     detail.entryRevision=row?.revision;detail.entryStatus=row?.status;detail.entryTitle=row?.title;
    }
    if(kind==='industrycredential')detail.reviewRule=require('../../miniprogram/utils/industry-workflows').workflow(detail.project_id)?.reviewRule;
    if(kind==='industry')detail.workflow=require('../../miniprogram/utils/industry-workflows').workflow(detail.project_id);
    if(['industrycredential','advertiser'].includes(kind)&&!hasRole(role,'verifier'))detail={revision:detail.revision,description:'主体和专项资料仅业务核验角色读取与核查。'};
   }
   if(kind==='homecontent'){const row=(await c.query('SELECT payload,status,revision FROM home_content WHERE id=$1',[id])).rows[0];detail={...row.payload,status:row.status,revision:row.revision};}
   if(kind==='homereport')detail=(await c.query("SELECT r.reason,r.revision,r.content_id AS \"contentId\",c.payload->>'title' title,c.revision AS \"contentRevision\",c.status AS \"contentStatus\" FROM home_content_reports r JOIN home_content c ON c.id=r.content_id WHERE r.id=$1",[id])).rows[0];
   if(['publication','qualification'].includes(kind))detail=(await c.query('SELECT title,description,revision,type,attributes,district,price,image_ids AS "imageIds" FROM publications WHERE id=$1',[id])).rows[0];
   if(kind==='service'){const {serviceReviewRevision}=require('./publication-records');detail=(await c.query(`SELECT title,description,district,price,image_ids AS "imageIds",${serviceReviewRevision('s')} AS "reviewRevision" FROM service_catalog s WHERE id=$1`,[id])).rows[0];const l=(await c.query('SELECT l.*,e.project_id,e.payload,public_service_source_ok(l.service_id) AS eligible FROM industry_service_links l JOIN industry_entries e ON e.id=l.entry_id WHERE l.service_id=$1',[id])).rows[0];if(l)detail.industryLink=l;}
   if(kind==='appeal')detail=(await c.query('SELECT reason,response,revision FROM trust_appeals WHERE id=$1',[id])).rows[0];
   if(kind==='memorialcomment')detail=await repo.memorialAdminComment(id);
   if(kind==='memorialreport')detail=(await c.query(`SELECT r.id,r.hall_id,r.kind,r.reason,r.status,r.revision,
     CASE WHEN h.status<>'deleted' THEN h.revision END AS "targetRevision",h.status AS "targetStatus"
     FROM memorial_reports r JOIN memorial_halls h ON h.id=r.hall_id WHERE r.id=$1`,[id])).rows[0];
   if(kind==='contact')detail={description:'发布者超过48小时未处理。平台不代替用户接受联系；如存在投诉，请通过举报或风险处置流程核查。'};
   if(kind==='operations')detail={description:'任务：'+task.metadata.job+'；异常代码：'+task.metadata.code+'。请核对服务和账本，任务恢复正常后自动结案；不要直接修改积分余额。'};
   if(kind==='points')detail=(await c.query("SELECT e.publication_id AS \"publicationId\",e.publication_revision AS \"publicationRevision\",e.amount,e.status,e.rule_code AS \"ruleCode\",e.rule_snapshot AS \"ruleSnapshot\",e.signals,e.reason,e.revision,e.settle_after AS \"settleAfter\",(SELECT a.id FROM points_reward_appeals a WHERE a.reward_id=e.id AND a.status='pending') AS \"openAppealId\" FROM points_reward_events e WHERE e.id=$1",[id])).rows[0];
   if(kind==='rewardappeal'){
    detail=(await c.query('SELECT a.reason,a.revision,a.source_status,a.source_reward_revision,e.id AS "rewardId",e.revision AS "rewardRevision",e.status AS "rewardStatus",e.publication_id AS "publicationId",e.amount,a.source_reward_revision<>e.revision AS "sourceChanged" FROM points_reward_appeals a JOIN points_reward_events e ON e.id=a.reward_id WHERE a.id=$1',[id])).rows[0];
    detail.reports=(await c.query("SELECT id,reason FROM content_reports WHERE target_type='publication' AND target_id=$1 AND status='removed' ORDER BY id",[detail.publicationId])).rows;
   }
   if(kind==='qualification')detail.qualificationRevision=(await c.query('SELECT revision FROM qualification_checks WHERE user_id=$1 AND scope=$2',[task.userId,task.metadata.scope])).rows[0]?.revision||0;
   if(kind==='merchant')detail=hasRole(role,'verifier')?(await c.query('SELECT status,registration_code AS "registrationCode",license_holder AS "licenseHolder",evidence_reference AS "evidenceReference",current_offline_evidence_id AS "offlineEvidenceId",license_file_id AS "licenseFileId" FROM merchant_applications WHERE id=$1',[id])).rows[0]:{description:'需要核验主体、经营资格和授权。请以业务资质核验角色读取私有材料。'};
   if(kind==='publication')detail.reviewRule=require('./publication-records').reviewRule((await c.query('SELECT type,attributes FROM publications WHERE id=$1',[id])).rows[0]);
   await c.query("INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES('workbench_task_read',$1,$2,$3,$4)",[kind,id,role,accountId]);
   const context=await taskContext(c,task,detail,permissions);
   await c.query('COMMIT');return {...task,title:redact(task.title),detail,context};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 };
 repo.reviewWorkbench=async({kind='',page=1,size=20,role='operator',permissions=permissionsFor(role),accountId=null,
  focus='',owner='',sort='',days=null,q='',district=''})=>{
  const allowedKinds=kinds.filter(value=>permissions.includes(taskPermission(value)));
  if(kind)requirePermission({permissions},taskPermission(kind));
  const c=await pool.connect();
  try{
   await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const base=`WITH tasks AS (${tasks}), filtered AS (
    SELECT t.kind,t.id,t.created_at AS "createdAt",t.title,t.priority,t.metadata,${deadline} AS "dueAt",
     ${deadline}<=now() AS overdue,aa.display_name AS assignee,aa.id AS "assigneeId",
     greatest(extract(epoch FROM now()-t.created_at)::bigint,0)::text AS "waitingSeconds"
    FROM tasks t LEFT JOIN admin_review_assignments a ON a.kind=t.kind AND a.target_id=t.id AND a.source_version=${versionOf('t')}
     LEFT JOIN admin_accounts aa ON aa.id=a.assignee_id AND aa.active
    WHERE t.kind=ANY($1::text[]) AND ($2='' OR t.kind=$2)
      AND ($3='' OR ($3='high' AND t.priority<=1) OR ($3='overdue' AND ${deadline}<=now()) OR ($3='reports' AND t.kind=ANY($9::text[])))
      AND ($4='' OR ($4='mine' AND aa.id=$5::uuid) OR ($4='unassigned' AND aa.id IS NULL))
      AND ($6::int IS NULL OR t.created_at>=now()-make_interval(days=>$6::int))
      AND ($7='' OR t.id::text=$7 OR t.title ILIKE $8)
      AND ($10='' OR t.metadata->>'district'=$10)
   )`;
   const {settings}=await require('./platform-settings').current(c);
   const params=[allowedKinds,kind,focus,owner,accountId,days,q,literalSearchPattern(q),reports,district,settings.reviewHighHours,settings.reviewMediumHours,settings.reviewLowHours];
   const counts=(await c.query(base+` SELECT kind,count(*)::int count,
    count(*) FILTER(WHERE priority<=1)::int high,count(*) FILTER(WHERE overdue)::int overdue,
    count(*) FILTER(WHERE kind=ANY($9::text[]))::int reports FROM filtered GROUP BY kind`,params)).rows;
   const order={due:'"dueAt",priority',recent:'"createdAt" DESC',default:'priority,"createdAt"'}[sort||'default'];
   const rows=(await c.query(base+` SELECT * FROM filtered ORDER BY ${order},kind,id LIMIT $14 OFFSET $15`,[...params,size,(page-1)*size])).rows;
   await c.query('COMMIT');
   const summary={};
   for(const key of ['count','high','overdue','reports'])summary[key]=counts.reduce((sum,row)=>sum+row[key],0);
   return {items:rows.map(x=>({...x,title:redact(x.title),metadata:{...x.metadata,summary:redact(x.metadata.summary)}})),counts:Object.fromEntries(counts.map(x=>[x.kind,x.count])),summary,total:summary.count,page,size,asOf:new Date().toISOString()};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 };
 repo.assignReviewTask=async(kind,id,{action,sourceVersion,assigneeId,previousAssignee},session)=>{
  requirePermission(session,taskPermission(kind));
  if(!session.accountId||!kinds.includes(kind))throw new ApiError(403,'ADMIN_FORBIDDEN','需要有权限的个人管理员账号');
  if(!['claim','release','transfer'].includes(action)||typeof sourceVersion!=='string'||!sourceVersion||sourceVersion.length>80)
   throw new ApiError(400,'INVALID_TASK_ASSIGNMENT','待办认领参数无效');
  if(action==='transfer'&&(session.role!=='superadmin'||!require('./rules').uuid(assigneeId)||!(previousAssignee===null||require('./rules').uuid(previousAssignee))))
   throw new ApiError(403,'ADMIN_FORBIDDEN','转交待办需要个人超级管理员及有效责任人');
  return require('./points-repository').transaction(pool,async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['admin-assignment:'+kind+':'+id]);
   const task=(await c.query(`WITH tasks AS (${tasks}) SELECT ${versionOf('t')} AS version FROM tasks t WHERE t.kind=$1 AND t.id=$2`,[kind,id])).rows[0];
   if(task?.version!==sourceVersion)throw new ApiError(409,'TASK_CHANGED','任务状态已变化，请刷新待办');
   if(action==='transfer'){
    const recipient=(await c.query('SELECT role,grants FROM admin_accounts WHERE id=$1 AND active FOR SHARE',[assigneeId])).rows[0];
    if(!recipient||!permissionsFor(recipient.role,recipient.grants).includes(taskPermission(kind)))
     throw new ApiError(403,'ADMIN_FORBIDDEN','目标账号未启用或无此事项的处理权限');
    const current=(await c.query(`SELECT a.assignee_id FROM admin_review_assignments a JOIN admin_accounts acc ON acc.id=a.assignee_id AND acc.active
      WHERE a.kind=$1 AND a.target_id=$2 AND a.source_version=$3`,[kind,id,sourceVersion])).rows[0]?.assignee_id||null;
    if(current===assigneeId)return {ok:true};
    if(current!==previousAssignee)throw new ApiError(409,'TASK_ALREADY_ASSIGNED','责任人已变化，请刷新待办');
    await c.query(`INSERT INTO admin_review_assignments(kind,target_id,source_version,assignee_id) VALUES($1,$2,$3,$4)
     ON CONFLICT(kind,target_id) DO UPDATE SET source_version=EXCLUDED.source_version,assignee_id=EXCLUDED.assignee_id,assigned_at=clock_timestamp()`,
     [kind,id,sourceVersion,assigneeId]);
    await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
     VALUES('workbench_transfer',$1,$2,$3,$4)`,[kind,id,JSON.stringify({from:current,to:assigneeId}),session.accountId]);
    await require('./admin-followups').sendAdminNotification(c,assigneeId,'review_transfer',kind,id);
    return {ok:true};
   }
   const args=[kind,id,sourceVersion,session.accountId];
   const result=action==='claim'?await c.query(`INSERT INTO admin_review_assignments(kind,target_id,source_version,assignee_id) VALUES($1,$2,$3,$4)
     ON CONFLICT(kind,target_id) DO UPDATE SET source_version=EXCLUDED.source_version,assignee_id=EXCLUDED.assignee_id,assigned_at=clock_timestamp()
     WHERE admin_review_assignments.source_version<>EXCLUDED.source_version OR NOT EXISTS(
      SELECT 1 FROM admin_accounts a WHERE a.id=admin_review_assignments.assignee_id AND a.active)
     RETURNING assignee_id`,args):await c.query(`DELETE FROM admin_review_assignments
     WHERE kind=$1 AND target_id=$2 AND source_version=$3 AND (assignee_id=$4 OR $5::boolean) RETURNING assignee_id`,[...args,session.role==='superadmin']);
   if(!result.rowCount){
    const existing=(await c.query('SELECT assignee_id FROM admin_review_assignments WHERE kind=$1 AND target_id=$2 AND source_version=$3',args.slice(0,3))).rows[0];
    if(action==='claim'&&existing?.assignee_id===session.accountId||action==='release'&&!existing)return {ok:true};
    throw new ApiError(409,'TASK_ALREADY_ASSIGNED','其他管理员正在办理，请刷新待办');
   }
   await c.query('INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES($1,$2,$3,$4,$5)',
    ['workbench_'+action,kind,id,sourceVersion,session.accountId]);
   return {ok:true};
  });
 };
 repo.emergencyRemove=async(id,reason,role,{revision,accountId=null}={})=>{
  const c=await pool.connect();try{
   await c.query('BEGIN');
   const industry=require('./industry'),entry=await industry.lockIndustryForRemoval(c,id);
   if(entry){
    if(!['published','pending'].includes(entry.status)||revision!==undefined&&entry.revision!==revision)
     throw new ApiError(409,'CONTENT_CHANGED','信息状态或版本已变化，请刷新后重试');
    await industry.removeReportedIndustry(c,entry);
   }else{
    const {rows:[publication]}=await c.query(`UPDATE publications SET status='closed',moderation_reason=$2,reviewed_at=now(),updated_at=now()
     WHERE id=$1 AND NOT is_test AND status IN ('published','pending') AND ($3::int IS NULL OR revision=$3) RETURNING user_id`,[id,reason,revision??null]);
    if(!publication)throw new ApiError(409,'CONTENT_CHANGED','信息状态或版本已变化，请刷新后重试');
    await c.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
     VALUES($1,'发布信息已下架','请查看原记录及处理原因。','publication-record',$2)`,[publication.user_id,id]);
   }
   await c.query("INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES('emergency_remove','publication',$1,$2,$3)",[id,role+': '+reason,accountId]);
   await c.query('COMMIT');return {ok:true};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 };
 return repo;
}
module.exports={attachWorkbench,queryOptions,kinds,tasks};
