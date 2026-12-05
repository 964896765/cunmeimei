'use strict';
const {transaction}=require('./points-repository');
const {uuid}=require('./rules');

async function claim(pool){
 return transaction(pool,async client=>{
  // The independent worker holds the same deployment lock as maintenance commands.
  await client.query(`UPDATE system_operation_requests SET status='failed',finished_at=clock_timestamp(),result_code='WORKER_INTERRUPTED'
   WHERE status='running'`);
  await client.query(`UPDATE system_operation_requests r SET status='failed',finished_at=clock_timestamp(),
   result_code=CASE WHEN created_at<=clock_timestamp()-interval '10 minutes' THEN 'REQUEST_EXPIRED' ELSE 'REQUESTER_REVOKED' END
   WHERE status='pending' AND (created_at<=clock_timestamp()-interval '10 minutes' OR NOT EXISTS
    (SELECT 1 FROM admin_accounts a WHERE a.id=r.requested_by AND a.active AND a.role='superadmin'))`);
  const {rows:[item]}=await client.query(`UPDATE system_operation_requests SET status='running',started_at=clock_timestamp()
   WHERE id=(SELECT id FROM system_operation_requests WHERE status='pending' ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
   RETURNING id,action`);
  return item;
 });
}

async function updateAlert(client,job,code,healthy){
 if(healthy){
  await client.query("UPDATE operational_alerts SET status='resolved',updated_at=clock_timestamp() WHERE job_name=$1 AND status='pending'",[job]);
 }else{
  await client.query(`INSERT INTO operational_alerts(job_name,code) VALUES($1,$2)
   ON CONFLICT(job_name) DO UPDATE SET status='pending',code=EXCLUDED.code,updated_at=clock_timestamp()`,[job,code]);
 }
}

async function finish(pool,id,succeeded){
 if(!uuid(id)||typeof succeeded!=='boolean')throw Error('Invalid operation completion');
 return transaction(pool,async c=>{
  const {rows:[item]}=await c.query(`UPDATE system_operation_requests SET status=$2,finished_at=clock_timestamp(),result_code=$3
   WHERE id=$1 AND status='running' RETURNING action,requested_by`,[id,succeeded?'passed':'failed',succeeded?'VERIFIED':'OPERATION_FAILED']);
  if(!item)return false;
  if(item.action==='backup'||item.action==='verify_backup')await updateAlert(c,'backup_integrity','BACKUP_CHECK_FAILED',succeeded);
  if(item.action==='restore_drill')await updateAlert(c,'operations_recovery','RESTORE_DRILL_FAILED',succeeded);
  await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
   VALUES('system_operation_completed','system_operation',$1,$2,$3)`,[id,JSON.stringify({action:item.action,succeeded}),item.requested_by]);
  return true;
 });
}

async function observe(pool,status,previouslyUnavailable){
 if(!['ready','unavailable'].includes(status)||typeof previouslyUnavailable!=='boolean')throw Error('Invalid availability observation');
 await transaction(pool,async c=>{
  if(status==='unavailable'||previouslyUnavailable){
   await updateAlert(c,'backend_process','BACKEND_PROBE_FAILED',false);
  }
  if(status==='ready')await updateAlert(c,'backend_process','BACKEND_PROBE_FAILED',true);
 });
}
module.exports={claim,finish,observe};
