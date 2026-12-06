'use strict';
const {requirePermission,taskPermission}=require('./admin-permissions');
const {ApiError,text,uuid}=require('./rules');
const {redact}=require('./trust-policy');
const {transaction}=require('./points-repository');

// Only persisted decisions are eligible. A follow-up never alters the original decision.
const sources={
 publication:['publications','published','rejected','closed'],
 qualification:['publications','published','rejected','closed'],
 risk:['risk_cases','resolved'],
 merchant:['merchant_applications','approved','rejected'],
 report:['content_reports','dismissed','removed'],
 appeal:['trust_appeals','accepted','rejected'],
 privacy:['privacy_requests','responded','rejected'],
 contact:['contact_requests','accepted','rejected','withdrawn'],
 service:['service_catalog','published','disabled'],
 operations:['operational_alerts','resolved'],
 points:['points_reward_events','settled','cancelled','rejected','reversed'],
 rewardappeal:['points_reward_appeals','accepted','rejected','withdrawn','superseded'],
 homecontent:['home_content','published','disabled'],
 homereport:['home_content_reports','resolved','rejected'],
 benefit:['benefit_orders','fulfilled','cancelled','rejected','expired'],
 promotion:['ad_campaigns','approved','scheduled','paused','rejected','ended'],
 advertiser:['advertisers','verified','revoked'],
 industry:['industry_entries','published','rejected','closed'],
 industrycredential:['industry_credentials','verified','rejected','revoked'],
 industryreport:['industry_reports','resolved','rejected'],
 businesscase:['business_cases','resolved'],
 charityrequest:['charity_requests','answered','closed'],
 charityparticipation:['charity_participations','verified','rejected'],
 memorialauth:['memorial_authorizations','verified','rejected','revoked'],
 memorialhall:['memorial_halls','published','hidden','rejected'],
 memorialpublic:['memorial_halls','approved','rejected'],
 memorialreport:['memorial_reports','resolved','rejected'],
 memorialcomment:['memorial_comments','approved','rejected','removed']
};
const changed=()=>new ApiError(409,'RECHECK_CHANGED','原单或复核工单已变化，请刷新后重试');
const person=session=>{
 if(!session.accountId)throw new ApiError(403,'ADMIN_ACCOUNT_REQUIRED','请使用个人管理员账号');
};
const checkSource=(session,kind,id)=>{
 person(session);
 if(!Object.hasOwn(sources,kind)||!uuid(id))throw new ApiError(400,'INVALID_RECHECK','事项类型或编号无效');
 requirePermission(session,taskPermission(kind));
};
const fields='kind,target_id AS "targetId",status,revision,reason,result,updated_at AS "updatedAt"';
const allowedKinds=session=>Object.keys(sources).filter(kind=>session.permissions.includes(taskPermission(kind)));
const inboxKinds=session=>['announcement',...allowedKinds(session),...(session.permissions.includes('system')?['systemalert']:[])];
async function sendAdminNotification(client,accountId,event,kind,id){
 await client.query('INSERT INTO admin_notifications(account_id,event,kind,target_id) VALUES($1,$2,$3,$4)',[accountId,event,kind,id]);
}
async function eligible(client,kind,id,lock=false){
 const [table,...statuses]=sources[kind];
 const state=kind==='memorialpublic'?'public_review_state':'status';
 const filters={
  publication:' AND NOT is_test AND NOT EXISTS(SELECT 1 FROM industry_entries WHERE id=$1)',
  qualification:" AND type='housing' AND NOT is_test",
  merchant:' AND NOT is_test',service:' AND NOT is_test',
  memorialpublic:" AND status='published'"
 };
 const query='SELECT '+state+' AS state FROM '+table+' WHERE id=$1'+(filters[kind]||'')+(lock?' FOR SHARE':'');
 const row=(await client.query(query,[id])).rows[0];
 return statuses.includes(row?.state);
}
function attachAdminFollowups(repo,pool){
 repo.reviewRecheck=async(kind,id,session)=>{
  checkSource(session,kind,id);
  const item=(await pool.query('SELECT '+fields+' FROM admin_review_rechecks WHERE kind=$1 AND target_id=$2',[kind,id])).rows[0];
  return {item:item||null,eligible:await eligible(pool,kind,id)};
 };
 repo.reviewRecheckQueue=async(status,offset,session)=>{
  person(session);
  if(!['open','closed'].includes(status))throw new ApiError(400,'INVALID_RECHECK','复核状态无效');
  const {rows}=await pool.query('SELECT '+fields+' FROM admin_review_rechecks WHERE status=$1 AND kind=ANY($2) ORDER BY updated_at DESC,kind,target_id LIMIT 21 OFFSET $3',
   [status,allowedKinds(session),offset]);
  return {items:rows.slice(0,20),hasMore:rows.length>20};
 };
 repo.reviewChangeRecheck=(kind,id,input,session)=>{
  checkSource(session,kind,id);
  const {action,revision}=input;
  if(!['reopen','close'].includes(action)||!Number.isSafeInteger(revision)||revision<0)
   throw new ApiError(400,'INVALID_RECHECK','复核操作或版本无效');
  const reason=text(input.reason,1000,8);
  if(redact(reason)!==reason)throw new ApiError(400,'PRIVATE_RECHECK','请移除个人证件和联系方式');
  return transaction(pool,async client=>{
   await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['admin-recheck:'+kind+':'+id]);
   const current=(await client.query('SELECT '+fields+' FROM admin_review_rechecks WHERE kind=$1 AND target_id=$2 FOR UPDATE',[kind,id])).rows[0];
   if((current?.revision||0)!==revision|| (action==='reopen' ? current?.status==='open' : current?.status!=='open'))throw changed();
   if(action==='reopen'&&!await eligible(client,kind,id,true))throw changed();
   const {rows}=action==='reopen'?await client.query(`INSERT INTO admin_review_rechecks(kind,target_id,status,revision,reason,updated_by)
    VALUES($1,$2,'open',1,$3,$4) ON CONFLICT(kind,target_id) DO UPDATE SET status='open',revision=admin_review_rechecks.revision+1,
    reason=excluded.reason,result='',updated_by=excluded.updated_by,updated_at=clock_timestamp() RETURNING `+fields,[kind,id,reason,session.accountId])
    :await client.query(`UPDATE admin_review_rechecks SET status='closed',revision=revision+1,result=$3,updated_by=$4,updated_at=clock_timestamp()
      WHERE kind=$1 AND target_id=$2 RETURNING `+fields,[kind,id,reason,session.accountId]);
   await client.query('INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES($1,$2,$3,$4,$5)',
    ['recheck_'+action,kind,id,reason,session.accountId]);
   if(action==='reopen')await sendAdminNotification(client,session.accountId,'review_reopened',kind,id);
   return {item:rows[0]};
  });
 };
 repo.adminNotifications=async(session,offset,unreadOnly)=>{
  person(session);
  const kinds=inboxKinds(session),params=[session.accountId,kinds];
  const [list,count]=await Promise.all([
   pool.query(`SELECT n.id,n.event,n.kind,n.target_id AS "targetId",n.created_at AS "createdAt",n.read_at AS "readAt",o.job_name AS job,a.title,a.body
    FROM admin_notifications n LEFT JOIN operational_alerts o ON n.kind='systemalert' AND o.id=n.target_id
    LEFT JOIN platform_announcements a ON n.kind='announcement' AND a.id=n.target_id AND a.published_at IS NOT NULL
    WHERE n.account_id=$1 AND n.kind=ANY($2) AND (NOT $3::boolean OR n.read_at IS NULL)
    ORDER BY n.created_at DESC,n.id DESC LIMIT 21 OFFSET $4`,[...params,unreadOnly,offset]),
   pool.query('SELECT count(*)::int AS count FROM admin_notifications WHERE account_id=$1 AND kind=ANY($2) AND read_at IS NULL',params)
  ]);
  return {items:list.rows.slice(0,20),unread:count.rows[0].count,hasMore:list.rows.length>20};
 };
 repo.readAdminNotification=async(id,session)=>{
  person(session);
  if(!uuid(id))throw new ApiError(404,'ADMIN_NOTIFICATION_MISSING','通知不存在');
  const result=await pool.query('UPDATE admin_notifications SET read_at=coalesce(read_at,clock_timestamp()) WHERE id=$1 AND account_id=$2 AND kind=ANY($3)',[id,session.accountId,inboxKinds(session)]);
  if(!result.rowCount)throw new ApiError(404,'ADMIN_NOTIFICATION_MISSING','通知不存在');
  return {ok:true};
 };
}
module.exports={attachAdminFollowups,sendAdminNotification};
