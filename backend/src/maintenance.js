'use strict';
const {ApiError}=require('./rules');
function attachMaintenance(repo,pool){
 const jobs={
  contribution_rewards:()=>repo.processContributionRewards(),
  expired_benefits:()=>repo.expireBenefits(),
  expired_industry:()=>repo.expireIndustry(),
  expired_bookings:()=>repo.expireUnconfirmedBookings(),
  unavailable_industry_bookings:()=>repo.endUnavailableIndustryBookings(),
  expired_points_holds:()=>repo.releaseExpiredPointsHolds(),
  expired_ads:()=>repo.expireAdCampaigns(),
  ...(repo.purgeSms?{expired_sms:()=>repo.purgeSms()}:{}),
  ...(repo.purgeWechatNotices?{expired_wechat_notices:()=>repo.purgeWechatNotices()}:{}),
  ...(repo.purgeVisits?{expired_visits:()=>repo.purgeVisits()}:{}),
  points_reconciliation:async()=>{const mismatches=await repo.reconcilePoints();if(mismatches.length)throw new ApiError(503,'POINTS_RECONCILIATION_FAILED','积分账本核对异常');return {mismatches:0};}
 };
 const configuredJobs=()=>({...jobs,
   ...(repo.checkPlatformRequestHealth?{api_request_health:repo.checkPlatformRequestHealth}:{}),
   ...(repo.checkPlatformSnapshot?{operations_snapshot_health:repo.checkPlatformSnapshot}:{}),
   ...(repo.checkPlatformSecurity?{security_activity:repo.checkPlatformSecurity}:{}),
   ...(repo.checkPlatformStorage?{storage_capacity:repo.checkPlatformStorage}:{}),
   ...(repo.samplePlatformResources?{resource_samples:repo.samplePlatformResources}:{}),
   ...(repo.checkPlatformBusiness?{business_sla:repo.checkPlatformBusiness}:{}),
   ...(repo.deliverWechatNotices?{wechat_subscription:repo.deliverWechatNotices}:{})});
 async function run(entries,retry){
  const results={};
  for(const [name,execute] of entries){
   const c=await pool.connect();let locked=false;
   try{
    locked=(await c.query('SELECT pg_try_advisory_lock(hashtext($1)) locked',['maintenance:'+name])).rows[0].locked;
    if(!locked){results[name]={skipped:true};continue;}
    if(retry){
     const {systemOperator}=require('./system-operations'),governance=require('./platform-governance');
     await require('./points-repository').transaction(pool,async client=>{
      await systemOperator(client,retry.session);
      const task=(await client.query('SELECT failures FROM maintenance_jobs WHERE name=$1',[name])).rows[0];
      if(!task?.failures)throw new ApiError(409,'MAINTENANCE_ALREADY_HEALTHY','此任务当前没有可重试的失败记录');
      await governance.audit(client,retry.session,'system_task_retry','system_operation',{job:name,reason:retry.reason});
     });
    }
    await c.query('INSERT INTO maintenance_jobs(name,started_at) VALUES($1,now()) ON CONFLICT(name) DO UPDATE SET started_at=now(),finished_at=NULL',[name]);
    try{
     const detail=await execute();
     if(detail?.deferResolution){
      await c.query('UPDATE maintenance_jobs SET finished_at=now() WHERE name=$1',[name]);
      results[name]={skipped:true,reason:'awaiting_recovery_samples'};
      continue;
     }
     await c.query("UPDATE maintenance_jobs SET finished_at=now(),last_success_at=now(),failures=0,last_error_code='' WHERE name=$1",[name]);
     await c.query("UPDATE operational_alerts SET status='resolved',updated_at=now() WHERE job_name=$1 AND status='pending'",[name]);
     results[name]={ok:true,...detail};
    }catch(e){
     const code=e instanceof ApiError?e.code:'MAINTENANCE_FAILED';
     await c.query('UPDATE maintenance_jobs SET finished_at=now(),failures=failures+1,last_error_code=$2 WHERE name=$1',[name,code]);
     await c.query("INSERT INTO operational_alerts(job_name,code) VALUES($1,$2) ON CONFLICT(job_name) DO UPDATE SET code=$2,status='pending',updated_at=now()",[name,code]);
     results[name]={ok:false,code};
    }
   }finally{try{if(locked)await c.query('SELECT pg_advisory_unlock(hashtext($1))',['maintenance:'+name]);}finally{c.release();}}
  }
  return results;
 }
 repo.runMaintenance=()=>run(Object.entries(configuredJobs()));
 repo.retryMaintenance=async(input,session)=>{
  const selected=configuredJobs();
  if(typeof input.job!=='string'||!Object.hasOwn(selected,input.job))
   throw new ApiError(400,'MAINTENANCE_JOB_INVALID','请选择系统管理中列出的维护任务');
  const reason=require('./platform-governance').plain(input.reason,500,8);
  const result=await run([[input.job,selected[input.job]]],{session,reason});
  return result[input.job];
 };
 repo.operationsHealth=async()=>{
  const [jobs,alerts,recovered]=await Promise.all([
   pool.query('SELECT name,started_at,finished_at,last_success_at,failures,last_error_code FROM maintenance_jobs ORDER BY name'),
   pool.query("SELECT id,job_name,code,created_at,updated_at FROM operational_alerts WHERE status='pending' ORDER BY created_at LIMIT 50"),
   pool.query("SELECT job_name,code,updated_at FROM operational_alerts WHERE status='resolved' ORDER BY updated_at DESC LIMIT 20")
  ]);
  return {jobs:jobs.rows,alerts:alerts.rows,recovered:recovered.rows};
 };
 return repo;
}
function startMaintenance(repo,{intervalMs=60000,onError=()=>console.error('[maintenance] Database operation failed; retrying on next tick.')}={}){
 let stopped=false,running=null;
 const tick=()=>{if(stopped||running)return running;running=Promise.resolve().then(()=>repo.runMaintenance()).catch(onError).finally(()=>{running=null;});return running;};
 const timer=setInterval(tick,intervalMs);timer.unref?.();tick();
 return async()=>{stopped=true;clearInterval(timer);if(running)await running;};
}
module.exports={attachMaintenance,startMaintenance};
