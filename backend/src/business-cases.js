'use strict';
const {hasRole}=require('./admin-permissions');
const {ApiError,text,uuid}=require('./rules'),{transaction}=require('./points-repository'),{digest,key}=require('./commerce'),{journey}=require('../../miniprogram/utils/project-journeys');
const terminal=new Set(['completed','cancelled','resolved']);
const fail=(code,message,status=409)=>{throw new ApiError(status,code,message);};
function note(value){const body=text(value||'',800,8);if(/\b\d{17}[\dXx]\b/.test(body)||require('./trust-policy').signals(body).includes('contact_in_content'))fail('CASE_PRIVATE_DATA','处理说明请勿填写手机号、证件号或银行卡',400);return body;}
function schedule(value){if(typeof value!=='string'||!/(?:Z|[+-]\d{2}:\d{2})$/.test(value))fail('CASE_TIME_INVALID','约定时间须包含时区',400);const n=Date.parse(value),d=new Date(n);if(!Number.isFinite(n)||d.getUTCSeconds()||d.getUTCMilliseconds()||![0,30].includes(d.getUTCMinutes())||n<Date.now()+10*60000||n>Date.now()+180*86400000)fail('CASE_TIME_INVALID','请选择10分钟后、180天内的整点或半点',400);return d.toISOString();}
async function accounts(c,ids){for(const id of [...new Set(ids)].sort()){if(!(await c.query("SELECT 1 FROM app_users WHERE id=$1 AND status='active' FOR NO KEY UPDATE",[id])).rows.length)fail('ACCOUNT_INACTIVE','相关账号已关闭或受限',403);}}
const notify=(c,uid,id,title)=>c.query("INSERT INTO user_notifications(user_id,title,body,target_kind,target_id) VALUES($1,$3,'请查看本人业务进度，核对后再操作。','businesscase',$2)",[uid,id,title]);
async function notifyBoth(c,row,title){for(const uid of [row.owner_id,row.applicant_id])await notify(c,uid,row.id,title);}
async function event(c,row,uid,action,v,body,detail={},accountId=null){
 key(v.clientKey);
 return (await c.query(`INSERT INTO business_case_events(case_id,actor_id,actor_scope,action,client_key,request_hash,body,detail,admin_account_id)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
  [row.id,uid,uid?'user:'+uid:'operator',action,v.clientKey,digest([row.id,action,v]),body,detail,accountId])).rows[0];
}
async function replay(c,uid,id,action,v,accountId=null){
 key(v.clientKey);
 const old=(await c.query('SELECT * FROM business_case_events WHERE actor_scope=$1 AND client_key=$2',[uid?'user:'+uid:'operator',v.clientKey])).rows[0];
 if(!old)return false;
 if(old.case_id!==id||old.request_hash!==digest([id,action,v])||old.admin_account_id&&old.admin_account_id!==accountId)
  fail('REQUEST_KEY_REUSED','操作编号已用于其他处理');
 return true;
}
const outcomesFor=bookingStatus=>bookingStatus==='confirmed'?['completed','cancelled']:
 ['completed','cancelled'].includes(bookingStatus)?[bookingStatus]:[];
async function finishBooking(c,row,outcome,accountId=null){
 if(row.source_kind!=='booking')return;
 const booking=(await c.query('SELECT status FROM booking_requests WHERE id=$1 FOR UPDATE',[row.booking_id])).rows[0];
 if(!outcomesFor(booking?.status).includes(outcome))
  fail('CASE_BOOKING_CHANGED','原预约状态与本次结论不一致，请核对原单并重新读取业务进度');
 if(booking.status===outcome)return;
 await c.query('UPDATE booking_requests SET status=$2,updated_at=now() WHERE id=$1',[row.booking_id,outcome]);
 await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
  VALUES('business_case_booking_sync','booking',$1,$2,$3)`,
  [row.booking_id,'双方业务记录 '+row.id+' 已确认：'+outcome,accountId]);
}
async function finishContact(c,row,outcome){if(row.source_kind!=='contact')return;await c.query('UPDATE contact_requests SET ended_at=coalesce(ended_at,now()),updated_at=now() WHERE id=$1',[row.source_id]);await c.query("UPDATE industry_responses SET status='ended',response=$2,revision=revision+1 WHERE id=$1 AND status='accepted'",[row.source_id,outcome==='completed'?'双方业务进度已确认完成，原始申请与处理记录保留':'双方已确认取消，原始申请与处理记录保留']);}
async function source(c,kind,id,uid){
 if(kind==='contact'){
  const r=(await c.query("SELECT c.*,p.type AS publication_type,p.title,p.description,p.price,p.attributes,p.revision AS publication_revision,p.status AS publication_status,p.expires_at,e.project_id AS industry_project_id,e.status AS industry_status,e.payload AS industry_payload FROM contact_requests c JOIN publications p ON p.id=c.publication_id LEFT JOIN industry_entries e ON e.id=p.id WHERE c.id=$1 AND (c.owner_id=$2 OR c.requester_id=$2)",[id,uid])).rows[0];
  if(!r)fail('NOT_FOUND','本人已同意的联系不存在',404);if(r.status!=='accepted'||r.ended_at)fail('CASE_CONTACT_REQUIRED','请先完成双方同意的联系申请');
  if(r.publication_status!=='published'||r.expires_at&&new Date(r.expires_at)<=new Date())fail('CASE_SOURCE_UNAVAILABLE','原信息已停止展示，不能新建业务记录');
  const candidate=r.industry_project_id||r.attributes?.categoryId,j=journey(candidate)||(!r.industry_project_id?{name:'居民信息',kind:({used:'exchange',housing:'housing'}[r.publication_type]||'service')}:null),projectId=j?.projectId||null;if(!j||j.informationOnly)fail('CASE_NOT_APPLICABLE','该项目按信息维护流程处理，不建立双方业务记录',400);
  if(r.industry_project_id&&!(await c.query('SELECT 1 FROM industry_public_eligibility WHERE id=$1',[r.publication_id])).rows.length)fail('CASE_SOURCE_UNAVAILABLE','原业务或资质已失效');
  if((await c.query('SELECT 1 FROM user_blocks WHERE (user_id=$1 AND blocked_user_id=$2) OR (user_id=$2 AND blocked_user_id=$1)',[r.owner_id,r.requester_id])).rows.length)fail('CONTACT_BLOCKED','双方存在屏蔽记录，不能新建业务约定',403);
  return {owner_id:r.owner_id,applicant_id:r.requester_id,publication_id:r.publication_id,booking_id:null,project_id:projectId,kind:j.kind,scheduled_at:j.kind==='event'?r.industry_payload?.fields.startsAt:null,snapshot:{title:r.title,detail:r.description,price:r.price,projectId,projectName:j.name,kind:j.kind,publicationRevision:r.publication_revision,fields:r.industry_payload?.fields||r.attributes||{},request:r.message,acceptedResponse:r.response,notice:'保留原始内容与双方约定，不默认公开，不代表现金支付、资质担保或平台验收。'}};
 }
 if(kind==='booking'){
  const r=(await c.query("SELECT b.*,s.title,s.description,s.price,s.merchant_id,l.entry_id AS source_industry_id,l.source_revision,e.project_id,(SELECT mm.user_id FROM merchant_members mm JOIN verified_merchants vm ON vm.id=mm.merchant_id AND vm.status='active' WHERE mm.merchant_id=s.merchant_id AND mm.role='owner' AND mm.status='active' ORDER BY mm.id LIMIT 1) owner_id FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id LEFT JOIN industry_service_links l ON l.service_id=s.id LEFT JOIN industry_entries e ON e.id=l.entry_id WHERE b.id=$1",[id])).rows[0];
  if(!r||r.user_id!==uid&&r.owner_id!==uid)fail('NOT_FOUND','本人预约不存在',404);if(!r.owner_id)fail('CASE_MANAGED_SERVICE_REQUIRED','该预约由原预约工作台处理，尚无可确认的商家负责人');if(r.user_id===r.owner_id)fail('CASE_NOT_APPLICABLE','本人预约自己的服务，请在原预约记录处理',400);if(!['confirmed','completed'].includes(r.status))fail('CASE_BOOKING_REQUIRED','预约尚未确认');
  return {owner_id:r.owner_id,applicant_id:r.user_id,publication_id:null,booking_id:r.id,project_id:r.project_id||null,kind:'service',initial_status:r.status==='completed'?'completed':'scheduled',scheduled_at:r.requested_at,snapshot:{title:r.title,detail:r.description,price:r.price,projectId:r.project_id||null,projectName:journey(r.project_id)?.name||'原服务预约',sourceIndustryId:r.source_industry_id||null,sourceRevision:r.source_revision||null,serviceId:r.service_id,bookingId:r.id,bookingStatus:r.status,requestedAt:r.requested_at,notice:'本记录连接原服务预约；预约状态、时间与容量仍以原预约模块为准。'}};
 }
 fail('CASE_SOURCE_INVALID','请选择已同意的联系或本人已确认预约',400);
}
function attachBusinessCases(repo,pool){
 repo.businessCaseForSource=async(uid,kind,id)=>{if(!['contact','booking'].includes(kind)||!uuid(id))fail('CASE_SOURCE_INVALID','原记录参数无效',400);const row=(await pool.query('SELECT * FROM business_cases WHERE source_kind=$1 AND source_id=$2 AND (owner_id=$3 OR applicant_id=$3)',[kind,id,uid])).rows[0];if(row)return row;await source(pool,kind,id,uid);return null;};
 repo.createBusinessCase=(uid,v)=>transaction(pool,async c=>{
  if(!uuid(v.sourceId)||!['contact','booking'].includes(v.sourceKind)||v.agreed!==true)fail('CASE_CONSENT_REQUIRED','请核对原记录并同意建立双方业务进度',400);key(v.clientKey);
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['businesscase-key:'+uid+':'+v.clientKey]);
  const used=(await c.query('SELECT * FROM business_case_events WHERE actor_scope=$1 AND client_key=$2',['user:'+uid,v.clientKey])).rows[0];if(used&&(used.action!=='created'||used.detail.sourceKind!==v.sourceKind||used.detail.sourceId!==v.sourceId))fail('REQUEST_KEY_REUSED','操作编号已用于不同业务或处理内容');
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['businesscase:'+v.sourceKind+':'+v.sourceId]);
  const old=(await c.query('SELECT * FROM business_cases WHERE source_kind=$1 AND source_id=$2',[v.sourceKind,v.sourceId])).rows[0];if(old){if(![old.owner_id,old.applicant_id].includes(uid))fail('NOT_FOUND','本人业务记录不存在',404);return old;}
  const s=await source(c,v.sourceKind,v.sourceId,uid);await accounts(c,[s.owner_id,s.applicant_id]);
  const row=(await c.query('INSERT INTO business_cases(source_kind,source_id,publication_id,booking_id,project_id,kind,owner_id,applicant_id,snapshot,status,scheduled_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',[v.sourceKind,v.sourceId,s.publication_id,s.booking_id,s.project_id,s.kind,s.owner_id,s.applicant_id,s.snapshot,s.initial_status||(s.scheduled_at?'scheduled':'open'),s.scheduled_at||null])).rows[0];
  await event(c,row,uid,'created',v,'已核对原始记录，建立双方私密业务进度',{sourceKind:v.sourceKind,sourceId:v.sourceId});await notifyBoth(c,row,'双方业务进度已建立');return row;
 });
 repo.businessCases=async(uid,offset=0,filter='all')=>{if(!['all','active','closed','disputed'].includes(filter))fail('CASE_FILTER_INVALID','业务进度筛选无效',400);return (await pool.query(`SELECT b.*,b.owner_id=$1 AS is_owner FROM business_cases b WHERE (b.owner_id=$1 OR b.applicant_id=$1) AND ($3='all' OR $3='active' AND b.status NOT IN ('completed','cancelled','resolved') OR $3='closed' AND b.status IN ('completed','cancelled','resolved') OR $3='disputed' AND b.status='disputed') ORDER BY b.updated_at DESC,b.id DESC LIMIT 21 OFFSET $2`,[uid,offset,filter])).rows;};
 repo.ownBusinessCase=async(uid,id)=>{const row=(await pool.query(`SELECT b.*,b.owner_id=$2 AS is_owner,r.status AS "bookingStatus"
  FROM business_cases b LEFT JOIN booking_requests r ON r.id=b.booking_id
  WHERE b.id=$1 AND (b.owner_id=$2 OR b.applicant_id=$2)`,[id,uid])).rows[0];if(!row)return null;const events=(await pool.query('SELECT id,actor_id=$2 AS mine,action,body,detail,created_at FROM business_case_events WHERE case_id=$1 ORDER BY created_at,id',[id,uid])).rows;return {...row,events};};
 repo.actBusinessCase=(uid,id,v)=>transaction(pool,async c=>{
  const row=(await c.query('SELECT * FROM business_cases WHERE id=$1 AND (owner_id=$2 OR applicant_id=$2) FOR UPDATE',[id,uid])).rows[0];if(!row)fail('NOT_FOUND','本人业务记录不存在',404);await accounts(c,[uid]);const action=v.action;
  if(await replay(c,uid,id,action,v))return {...row,replayed:true};if(!Number.isSafeInteger(v.revision)||v.revision!==row.revision)fail('CASE_CHANGED','业务状态已变化，请重新读取后核对');
  if(['note','propose_schedule','accept_schedule','request_completion'].includes(action)&&(await c.query('SELECT 1 FROM user_blocks WHERE (user_id=$1 AND blocked_user_id=$2) OR (user_id=$2 AND blocked_user_id=$1)',[row.owner_id,row.applicant_id])).rows.length)fail('CONTACT_BLOCKED','双方存在屏蔽记录，请使用取消或争议处理',403);
  const body=note(v.body),next={status:row.status,scheduled_at:row.scheduled_at,proposed_at:row.proposed_at,proposed_by:row.proposed_by,requested_by:row.requested_by,previous_status:row.previous_status};let detail={};
  if(action==='note'){if(terminal.has(row.status))fail('CASE_FINISHED','业务已结束，仅可提交反馈或争议');}
  else if(action==='feedback'){if(!terminal.has(row.status))fail('CASE_NOT_FINISHED','结束后再提交反馈');if((await c.query("SELECT 1 FROM business_case_events WHERE case_id=$1 AND actor_id=$2 AND action='feedback'",[id,uid])).rows.length)fail('CASE_FEEDBACK_EXISTS','已提交本次反馈');}
  else if(action==='propose_schedule'){
   if(row.source_kind==='booking'||row.kind==='event')fail('CASE_USE_BOOKING','预约或活动时间以原记录为准，不能另行修改');if(!['open','scheduled'].includes(row.status))fail('CASE_ACTION_INVALID','当前不能修改约定时间');
   const original=await source(c,row.source_kind,row.source_id,uid);if(original.snapshot.publicationRevision!==row.snapshot.publicationRevision)fail('CASE_SOURCE_CHANGED','原信息已变化，保留原记录并重新核对原业务');
   next.proposed_at=schedule(v.scheduledAt);next.proposed_by=uid;detail={scheduledAt:next.proposed_at};
  }else if(['accept_schedule','reject_schedule','withdraw_schedule'].includes(action)){
   if(!['open','scheduled'].includes(row.status)||!row.proposed_at||action==='withdraw_schedule'&&row.proposed_by!==uid||action!=='withdraw_schedule'&&row.proposed_by===uid)fail('CASE_OTHER_PARTY_REQUIRED','时间提议须由对应另一方处理');
   if(action==='accept_schedule'){
    const original=await source(c,row.source_kind,row.source_id,uid);if(original.snapshot.publicationRevision!==row.snapshot.publicationRevision)fail('CASE_SOURCE_CHANGED','原信息已变化，请核对原始记录');
    const at=schedule(new Date(row.proposed_at).toISOString());await accounts(c,[row.owner_id,row.applicant_id]);for(const actor of [row.owner_id,row.applicant_id].sort())await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['case-calendar:'+actor+':'+at]);
    const clash=(await c.query("SELECT 1 FROM business_cases WHERE id<>$1 AND scheduled_at=$2 AND status NOT IN ('completed','cancelled','resolved') AND (owner_id=ANY($3::uuid[]) OR applicant_id=ANY($3::uuid[])) LIMIT 1",[id,at,[row.owner_id,row.applicant_id]])).rows.length;if(clash)fail('CASE_TIME_TAKEN','双方在该时间已有业务约定，请选择其他时间');
    const bookingClash=(await c.query("SELECT 1 FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id WHERE (b.status='confirmed' OR b.status='pending_confirm' AND b.hold_expires_at>now()) AND b.requested_at<$1::timestamptz+interval '30 minutes' AND b.requested_at+interval '1 hour'>$1::timestamptz AND (b.user_id=ANY($2::uuid[]) OR EXISTS(SELECT 1 FROM merchant_members mm WHERE mm.merchant_id=s.merchant_id AND mm.user_id=ANY($2::uuid[]) AND mm.status='active' AND mm.role='owner')) LIMIT 1",[at,[row.owner_id,row.applicant_id]])).rows.length;if(bookingClash)fail('CASE_TIME_TAKEN','该时间与双方已有预约冲突，请选择其他时间');
    next.status='scheduled';next.scheduled_at=at;detail={scheduledAt:at};
   }next.proposed_at=null;next.proposed_by=null;
  }else if(action==='request_completion'){
   if(!['open','scheduled'].includes(row.status)||row.proposed_at)fail('CASE_ACTION_INVALID','请先处理时间提议或当前待确认事项');if(row.kind==='event'&&Date.parse(row.snapshot.fields?.endsAt)>Date.now())fail('CASE_EVENT_NOT_ENDED','活动结束后再确认参与完成');next.previous_status=row.status;next.status='completion_pending';next.requested_by=uid;
  }else if(['confirm_completion','reject_completion'].includes(action)){
   if(row.status!=='completion_pending'||row.requested_by===uid)fail('CASE_OTHER_PARTY_REQUIRED','完成结果须由另一方确认');next.status=action==='confirm_completion'?'completed':row.previous_status;next.requested_by=null;next.previous_status=null;
  }else if(action==='request_cancel'){
   if(!['open','scheduled','completion_pending'].includes(row.status))fail('CASE_ACTION_INVALID','当前不能发起取消');next.previous_status=row.status==='completion_pending'?row.previous_status:row.status;next.status='cancel_pending';next.requested_by=uid;next.proposed_at=null;next.proposed_by=null;
  }else if(['confirm_cancel','reject_cancel'].includes(action)){
   if(row.status!=='cancel_pending'||row.requested_by===uid)fail('CASE_OTHER_PARTY_REQUIRED','取消请求须由另一方处理');next.status=action==='confirm_cancel'?'cancelled':row.previous_status;next.requested_by=null;next.previous_status=null;
  }else if(action==='dispute'){
   if(['cancelled','resolved','disputed'].includes(row.status))fail('CASE_ACTION_INVALID','当前不能重复提交争议');next.previous_status=row.status;next.status='disputed';next.requested_by=uid;next.proposed_at=null;next.proposed_by=null;
  }else fail('CASE_ACTION_INVALID','业务操作无效',400);
  if((await c.query("SELECT count(*)::int n FROM business_case_events WHERE actor_id=$1 AND created_at>now()-interval '1 day'",[uid])).rows[0].n>=100)fail('CASE_RATE_LIMIT','今日处理较多，请稍后再试',429);
  if(['completed','cancelled'].includes(next.status)&&next.status!==row.status){await finishBooking(c,row,next.status);await finishContact(c,row,next.status);}
  const changed=(await c.query('UPDATE business_cases SET status=$2,scheduled_at=$3,proposed_at=$4,proposed_by=$5,requested_by=$6,previous_status=$7,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *',[id,next.status,next.scheduled_at,next.proposed_at,next.proposed_by,next.requested_by,next.previous_status])).rows[0];await event(c,row,uid,action,v,body,detail);await notifyBoth(c,row,'双方业务进度有更新');return changed;
 });
 repo.businessCaseDisputes=async(offset=0)=>(await pool.query("SELECT * FROM business_cases WHERE status='disputed' ORDER BY updated_at,id LIMIT 21 OFFSET $1",[offset])).rows;
 repo.adminBusinessCase=async(id,{client=pool,accountId=null}={})=>{
  const {rows:[row]}=await client.query(`SELECT b.*,booking.status AS "bookingStatus",booking.requested_at AS "bookingRequestedAt"
   FROM business_cases b LEFT JOIN booking_requests booking ON booking.id=b.booking_id WHERE b.id=$1`,[id]);
  if(!row)return null;
  const {rows:events}=await client.query(`SELECT e.id,e.action,e.body,e.detail,e.created_at,
   CASE WHEN e.actor_id=b.owner_id THEN 'owner' WHEN e.actor_id=b.applicant_id THEN 'applicant' ELSE 'platform' END AS "actorSide",
   a.display_name AS "adminName"
   FROM business_case_events e JOIN business_cases b ON b.id=e.case_id
   LEFT JOIN admin_accounts a ON a.id=e.admin_account_id
   WHERE e.case_id=$1 ORDER BY e.created_at,e.id`,[id]);
  const {rows:receipts}=await client.query(`SELECT n.id,n.title,n.created_at AS "createdAt",n.read_at AS "readAt",
    CASE WHEN n.user_id=$2 THEN 'owner' ELSE 'applicant' END AS "recipientSide"
   FROM user_notifications n WHERE n.target_id=$1 AND n.target_kind='businesscase' AND n.user_id IN ($2,$3)
    AND n.title='业务争议已有处理结果' ORDER BY n.created_at DESC,n.id DESC LIMIT 20`,
   [id,row.owner_id,row.applicant_id]);
  await client.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
   VALUES('business_case_read','businesscase',$1,'读取双方业务原单与事件',$2)`,[id,accountId]);
  const allowedOutcomes=row.status!=='disputed'?[]:row.source_kind==='booking'?outcomesFor(row.bookingStatus):['completed','cancelled'];
  return {...row,events,receipts,allowedOutcomes};
 };
 repo.resolveBusinessCase=(id,v,actor,{accountId=null,accountRevision=null}={})=>transaction(pool,async c=>{
  if(!hasRole(actor,'operator'))fail('OPERATOR_REQUIRED','需要运营处理角色',403);
  if(accountId&&!(await c.query(`SELECT 1 FROM admin_accounts
   WHERE id=$1 AND revision=$2 AND active AND role IN ('operator','superadmin') FOR SHARE`,[accountId,accountRevision])).rowCount)
   fail('ADMIN_FORBIDDEN','管理员授权已变化，请重新登录',403);
  const {rows:[row]}=await c.query('SELECT * FROM business_cases WHERE id=$1 FOR UPDATE',[id]);
  if(!row)fail('NOT_FOUND','争议记录不存在',404);
  if(await replay(c,null,id,'resolve_dispute',v,accountId))return {...row,replayed:true};
  if(v.confirmed!==true||!['completed','cancelled'].includes(v.outcome)||row.status!=='disputed'||row.revision!==v.revision)
   fail('CASE_REVIEW_INVALID','请核对双方原始记录、证据和当前版本');
  const body=note(v.body);
  await finishBooking(c,row,v.outcome,accountId);
  await finishContact(c,row,v.outcome);
  const {rows:[changed]}=await c.query(`UPDATE business_cases SET status='resolved',resolution_outcome=$2,resolution=$3,
   requested_by=NULL,proposed_at=NULL,proposed_by=NULL,revision=revision+1,updated_at=now()
   WHERE id=$1 RETURNING *`,[id,v.outcome,body]);
  await event(c,row,null,'resolve_dispute',v,body,{outcome:v.outcome},accountId);
  await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
   VALUES('business_case_resolved','businesscase',$1,$2,$3)`,[id,body,accountId]);
  await notifyBoth(c,row,'业务争议已有处理结果');
  return changed;
 });
 async function decorateSources(rows,kind,uid){if(!Array.isArray(rows)||!rows.length)return rows;const cases=(await pool.query('SELECT id,source_id FROM business_cases WHERE source_kind=$1 AND source_id=ANY($2::uuid[])',[kind,rows.map(x=>x.id)])).rows,ids=new Map(cases.map(x=>[x.source_id,x.id]));let eligible=new Set();if(kind==='booking'){const allowed=(await pool.query("SELECT b.id FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id JOIN merchant_members mm ON mm.merchant_id=s.merchant_id AND mm.role='owner' AND mm.status='active' JOIN verified_merchants m ON m.id=s.merchant_id AND m.status='active' WHERE b.id=ANY($1::uuid[]) AND b.status IN ('confirmed','completed') AND b.user_id<>mm.user_id AND (b.user_id=$2 OR mm.user_id=$2)",[rows.map(x=>x.id),uid])).rows;eligible=new Set(allowed.map(x=>x.id));}return rows.map(x=>({...x,businessCaseId:ids.get(x.id)||'',businessEligible:eligible.has(x.id)}));}
 for(const name of ['contactRequests','industryResponses']){const original=repo[name];if(original)repo[name]=async(...args)=>decorateSources(await original(...args),'contact',args[0]);}
 for(const name of ['myBookings','myMerchantBookings']){const original=repo[name];if(original)repo[name]=async(...args)=>decorateSources(await original(...args),'booking',args[0]);}
 return repo;
}
module.exports={attachBusinessCases,schedule,note};
