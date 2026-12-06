'use strict';
const {ApiError,uuid}=require('./rules');
const {transaction}=require('./points-repository');
const {audit,changed,personal,plain}=require('./platform-governance');
const {literalSearchPattern}=require('./search-pattern');

const fields=`id,job_name AS job,code,status,severity,revision,occurrence,opened_at AS "openedAt",updated_at AS "updatedAt",
 acknowledged_at AS "acknowledgedAt",assigned_to AS "assignedTo",processing_at AS "processingAt",
 recovered_at AS "recoveredAt",reviewed_at AS "reviewedAt",archived_at AS "archivedAt"`;
const requestFields=`r.id,r.action,r.status,r.created_at AS "createdAt",r.started_at AS "startedAt",
 r.finished_at AS "finishedAt",r.result_code AS "resultCode",r.backup_ref AS "backupRef"`;
const actions=['snapshot','backup','verify_backup','restore_drill'];
const missing=()=>new ApiError(404,'SYSTEM_ALERT_MISSING','告警记录不存在');

async function systemOperator(client,session){
 const account=(await client.query('SELECT role,grants FROM admin_accounts WHERE id=$1 AND revision=$2 AND active FOR SHARE',
  [session.accountId,session.accountRevision])).rows[0];
 if(!session.permissions.includes('system')||!account||account.role!=='superadmin'&&!account.grants.includes('system'))
  throw new ApiError(403,'ADMIN_FORBIDDEN','此操作需要获授权的个人系统管理员');
}

function attach(repo,pool){
 repo.systemAlertSummary=async()=>(await pool.query(`SELECT count(*) FILTER (WHERE status='pending')::int open,
  count(*) FILTER (WHERE status='pending' AND severity='critical')::int critical,
  count(*) FILTER (WHERE status='pending' AND acknowledged_at IS NULL)::int unacknowledged,
  count(*) FILTER (WHERE recovered_at>=now()-interval '24 hours')::int recovered FROM operational_alerts`)).rows[0];
 repo.systemAlerts=async({status,severity,offset})=>{
  if(!['pending','resolved','archived','all'].includes(status)||!['','warning','critical'].includes(severity))
   throw new ApiError(400,'SYSTEM_ALERT_FILTER','告警筛选项不正确');
  const {rows}=await pool.query('SELECT '+fields+` FROM operational_alerts
   WHERE ($1='all' OR $1='archived' AND archived_at IS NOT NULL OR status=$1 AND archived_at IS NULL)
   AND ($2='' OR severity=$2) ORDER BY (status='pending') DESC,updated_at DESC,id LIMIT 21 OFFSET $3`,[status,severity,offset]);
  return {items:rows.slice(0,20),hasMore:rows.length>20};
 };
 repo.systemAlert=async(id,offset,occurrence=null)=>{
  if(!uuid(id))throw missing();
  if(occurrence!==null&&(!Number.isInteger(occurrence)||occurrence<1||occurrence>2147483647))
   throw new ApiError(400,'SYSTEM_ALERT_FILTER','请选择有效的告警轮次');
  const item=(await pool.query('SELECT '+fields+' FROM operational_alerts WHERE id=$1',[id])).rows[0];
  if(!item||occurrence!==null&&occurrence>item.occurrence)throw missing();
  const {rows}=await pool.query(`SELECT e.revision,e.occurrence,e.event,e.code,e.note,a.display_name AS actor,e.recorded_at AS "recordedAt"
   FROM operational_alert_events e LEFT JOIN admin_accounts a ON a.id=e.actor_id
   WHERE e.alert_id=$1 AND ($3::int IS NULL OR e.occurrence=$3)
   ORDER BY e.revision DESC LIMIT 21 OFFSET $2`,[id,offset,occurrence]);
  return {item,selectedOccurrence:occurrence,events:rows.slice(0,20),hasMore:rows.length>20};
 };
 repo.changeSystemAlert=(id,input,session)=>transaction(pool,async c=>{
  await systemOperator(c,session);
  const {action,revision}=input;
  const columns={acknowledge:'acknowledged_at',claim:'assigned_to',process:'processing_at',review:'reviewed_at',archive:'archived_at'};
  const guards={acknowledge:"status='pending' AND acknowledged_at IS NULL",
   claim:"status='pending' AND acknowledged_at IS NOT NULL AND assigned_to IS NULL",
   process:"status='pending' AND assigned_to IS NOT NULL AND (assigned_to=$3 OR $5::boolean) AND processing_at IS NULL",
   review:"status='resolved' AND reviewed_at IS NULL",archive:"status='resolved' AND reviewed_at IS NOT NULL AND archived_at IS NULL"};
  if(!uuid(id)||!Object.hasOwn(columns,action)||!Number.isSafeInteger(revision)||revision<1)
   throw new ApiError(400,'SYSTEM_ALERT_ACTION','所选告警动作或版本无效');
  const reason=plain(input.reason,500,8);
  const {rows:[item]}=await c.query(`UPDATE operational_alerts SET ${columns[action]}=${action==='claim'?'$3':'clock_timestamp()'},
   action_actor=$3,action_note=$4,updated_at=clock_timestamp()
   WHERE id=$1 AND revision=$2 AND ${guards[action]} RETURNING ${fields}`,[id,revision,session.accountId,reason,...(action==='process'?[session.role==='superadmin']:[])]);
  if(!item)throw changed();
  await audit(c,session,'system_alert_'+action,'operational_alert',reason,id);
  return {item};
 });
 repo.systemOperationRequests=async({offset,status='',action='',q=''})=>{
  if(status&&!['pending','running','passed','failed','canceled'].includes(status)||action&&!actions.includes(action))
   throw new ApiError(400,'SYSTEM_OPERATION_FILTER','请选择有效的维护任务状态和类型');
  const {rows}=await pool.query(`SELECT ${requestFields},a.display_name AS requester
   FROM system_operation_requests r JOIN admin_accounts a ON a.id=r.requested_by
   WHERE ($1='' OR r.status=$1) AND ($2='' OR r.action=$2)
    AND ($3='' OR r.id::text=$3 OR a.display_name ILIKE $4 OR r.backup_ref ILIKE $4)
   ORDER BY r.created_at DESC,r.id LIMIT 21 OFFSET $5`,[status,action,q,literalSearchPattern(q),offset]);
  return {items:rows.slice(0,20),hasMore:rows.length>20};
 };
 repo.systemOperationRequest=async id=>{
  const {rows:[item]}=await pool.query(`SELECT ${requestFields},r.reason,a.display_name AS requester,
    b.display_name AS "canceledBy",r.cancel_reason AS "cancelReason",
    r.alert_id AS "alertId",r.alert_occurrence AS "alertOccurrence"
   FROM system_operation_requests r JOIN admin_accounts a ON a.id=r.requested_by
   LEFT JOIN admin_accounts b ON b.id=r.canceled_by WHERE r.id=$1`,[id]);
  if(!item)throw new ApiError(404,'SYSTEM_OPERATION_MISSING','维护任务不存在');
  return item;
 };
 repo.cancelSystemOperation=(id,input,session)=>transaction(pool,async c=>{
  await personal(c,session);
  const reason=plain(input?.reason,500,8);
  const {rows:[item]}=await c.query(`UPDATE system_operation_requests AS r SET status='canceled',
   canceled_by=$2,cancel_reason=$3,finished_at=clock_timestamp(),result_code='REQUEST_CANCELED'
   WHERE id=$1 AND status='pending' RETURNING ${requestFields}`,[id,session.accountId,reason]);
  if(!item)throw new ApiError(409,'SYSTEM_OPERATION_CHANGED','维护任务已被领取、取消或结束，请刷新后查看');
  await audit(c,session,'system_operation_canceled','system_operation',{action:item.action,reason},id);
  return {item};
 });
 repo.requestSystemOperation=(input,session)=>transaction(pool,async c=>{
  await personal(c,session);
  if(!actions.includes(input.action)||input.confirmed!==true)
   throw new ApiError(400,'SYSTEM_OPERATION_ACTION','请核对维护项目并确认');
  const reason=plain(input.reason,500,8);
  await c.query("SELECT pg_advisory_xact_lock(hashtext('system-operation-request'))");
  if((await c.query(`SELECT id FROM system_operation_requests WHERE status IN ('pending','running')
   OR action=$1 AND $1 IN ('backup','restore_drill') AND status<>'canceled'
    AND created_at>clock_timestamp()-interval '10 minutes' LIMIT 1`,[input.action])).rowCount)
   throw new ApiError(409,'SYSTEM_OPERATION_BUSY','已有维护任务，或近期已执行相同任务，请稍后再试');
  const {rows:[item]}=await c.query('INSERT INTO system_operation_requests AS r(action,requested_by,reason) VALUES($1,$2,$3) RETURNING '+requestFields,
   [input.action,session.accountId,reason]);
  await audit(c,session,'system_operation_requested','system_operation',{action:input.action,reason},item.id);
  return {item};
 });
}
module.exports={attach,systemOperator,actions};
