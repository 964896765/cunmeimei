'use strict';
const {transaction}=require('./points-repository');
const {uuid}=require('./rules');

const tracked={
 snapshot:['operations_snapshot_capture','SNAPSHOT_FAILED'],
 backup:['backup_integrity','BACKUP_CHECK_FAILED'],
 verify_backup:['backup_integrity','BACKUP_CHECK_FAILED'],
 restore_drill:['operations_recovery','RESTORE_DRILL_FAILED']
};
const errorCodes=['OPERATION_FAILED','WORKER_INTERRUPTED','SNAPSHOT_FAILED','BACKUP_API_UNAVAILABLE',
 'BACKUP_FAILED','BACKUP_CHECK_FAILED','RESTORE_DRILL_FAILED'];
const validBackupRef=/^backup-[A-Za-z0-9-]{1,64}$/;

async function claim(pool){
 return transaction(pool,async client=>{
  // The independent worker holds the same deployment lock as maintenance commands.
  const {rows:interrupted}=await client.query("SELECT id FROM system_operation_requests WHERE status='running' FOR UPDATE");
  for(const item of interrupted)await closeRunning(client,item.id,false,'WORKER_INTERRUPTED',null);
  await client.query(`UPDATE system_operation_requests r SET status='failed',finished_at=clock_timestamp(),
   result_code=CASE WHEN created_at<=clock_timestamp()-interval '10 minutes' THEN 'REQUEST_EXPIRED' ELSE 'REQUESTER_REVOKED' END
   WHERE status='pending' AND (created_at<=clock_timestamp()-interval '10 minutes' OR NOT EXISTS
    (SELECT 1 FROM admin_accounts a WHERE a.id=r.requested_by AND a.active AND a.role='superadmin'))`);
  const {rows:[item]}=await client.query(`UPDATE system_operation_requests SET status='running',started_at=clock_timestamp()
   WHERE id=(SELECT r.id FROM system_operation_requests r JOIN admin_accounts a ON a.id=r.requested_by
    WHERE r.status='pending' AND a.active AND a.role='superadmin' ORDER BY r.created_at,r.id LIMIT 1
    FOR UPDATE OF r SKIP LOCKED FOR SHARE OF a)
   RETURNING id,action`);
  return item;
 });
}

async function updateAlert(client,job,code,healthy){
 const result=healthy?await client.query(`UPDATE operational_alerts SET status='resolved',updated_at=clock_timestamp()
   WHERE job_name=$1 AND status='pending' RETURNING id,occurrence`,[job]):
  await client.query(`INSERT INTO operational_alerts(job_name,code) VALUES($1,$2)
   ON CONFLICT(job_name) DO UPDATE SET status='pending',code=EXCLUDED.code,updated_at=clock_timestamp()
   RETURNING id,occurrence`,[job,code]);
 return result.rows[0];
}

async function closeRunning(client,id,succeeded,code,backupRef){
 const {rows:[item]}=await client.query(`UPDATE system_operation_requests
  SET status=$2,finished_at=clock_timestamp(),result_code=$3,backup_ref=$4
  WHERE id=$1 AND status='running' RETURNING action,requested_by`,[id,succeeded?'passed':'failed',code,backupRef]);
 if(!item)return false;
 const [job,genericCode]=tracked[item.action];
 const alert=await updateAlert(client,job,code==='OPERATION_FAILED'?genericCode:code,succeeded);
 if(alert)await client.query('UPDATE system_operation_requests SET alert_id=$2,alert_occurrence=$3 WHERE id=$1',
  [id,alert.id,alert.occurrence]);
 await client.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
  VALUES('system_operation_completed','system_operation',$1,$2,$3)`,[id,JSON.stringify({
   action:item.action,succeeded,code,backupRef,...(alert?{alertId:alert.id,alertOccurrence:alert.occurrence}:{})
  }),item.requested_by]);
 return true;
}

async function finish(pool,id,succeeded,{code=succeeded?'VERIFIED':'OPERATION_FAILED',backupRef=null}={}){
 if(!uuid(id)||typeof succeeded!=='boolean'||(succeeded?code!=='VERIFIED':!errorCodes.includes(code))||
  backupRef!==null&&(typeof backupRef!=='string'||!validBackupRef.test(backupRef)))
  throw Error('Invalid operation completion');
 return transaction(pool,c=>closeRunning(c,id,succeeded,code,backupRef));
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
