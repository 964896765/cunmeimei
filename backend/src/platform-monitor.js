'use strict';

const os=require('node:os');
const fs=require('node:fs/promises');
const {performance}=require('node:perf_hooks');
const {setTimeout:delay}=require('node:timers/promises');

const windows=15;
const warningAge=36*60*60*1000,certificateWarning=14*24*60*60*1000;
const validState=value=>['pass','fail'].includes(value)?value:null;

function requestMonitor(now=Date.now){
 const minutes=new Map(),failures=[],started=now();
 function trim(minute){
  for(const key of minutes.keys())if(key<=minute-windows)minutes.delete(key);
 }
 function record(event){
  if(!['public_api','admin_api'].includes(event.surface))return;
  const minute=Math.floor(now()/60000);
  trim(minute);
  const rows=minutes.get(minute)||new Map();
  const key=event.scope||event.surface;
  const row=rows.get(key)||{requests:0,successful:0,errors:0,aborted:0,slow:0,ms:0,loginFailed:0,denied:0,throttled:0,clientErrors:0};
  row.requests++;
  if(event.status>=400||event.outcome==='aborted'){
   failures.push({scope:key,requestId:event.requestId||null,status:event.status,method:event.method||null,
    durationMs:event.durationMs,outcome:event.outcome,at:now()});
   if(failures.length>30)failures.shift();
  }
  if(event.status===401&&key==='admin_login')row.loginFailed++;
  if(event.status===403&&event.surface==='admin_api')row.denied++;
  if(event.status===429)row.throttled++;
  if(event.status>=400&&event.status<500)row.clientErrors++;
  if(event.status>=200&&event.status<400&&event.outcome==='finished')row.successful++;
  if(event.status>=500)row.errors++;
  if(event.outcome==='aborted')row.aborted++;
  if(event.durationMs>=1000)row.slow++;
  row.ms+=event.durationMs;
  rows.set(key,row);minutes.set(minute,rows);
 }
 function summary(){
  trim(Math.floor(now()/60000));
  const totals=new Map();
  for(const minute of minutes.values())for(const [key,row] of minute){
   const aggregate=totals.get(key)||{requests:0,successful:0,errors:0,aborted:0,slow:0,ms:0,loginFailed:0,denied:0,throttled:0,clientErrors:0};
   for(const k of Object.keys(aggregate))aggregate[k]+=row[k];
   totals.set(key,aggregate);
  }
  const items=[...totals].map(([scope,{ms,...row}])=>({scope,...row,averageMs:Math.round(ms/row.requests)}));
  const security=Object.fromEntries(['loginFailed','denied','throttled'].map(key=>[key,items.reduce((sum,row)=>sum+row[key],0)]));
  return {minutes:windows,observedMs:Math.min(windows*60000,now()-started),items,security,failures:failures.filter(event=>event.at>(Math.floor(now()/60000)-windows)*60000).slice().reverse()};

 }
 return {record,summary};
}

function cpuSample(){
 return os.cpus().reduce(({total,idle},{times})=>({
  total:total+Object.values(times).reduce((sum,n)=>sum+n,0),idle:idle+times.idle
 }),{total:0,idle:0});
}
async function networkCounters(){
 if(process.platform!=='linux')return null;
 try{
  const raw=await fs.readFile('/proc/net/dev','utf8');
  const names=new Set(Object.entries(os.networkInterfaces()).filter(([,addresses])=>addresses.some(address=>!address.internal)).map(([name])=>name));
  const items=raw.split('\n').filter(line=>line.includes(':')).map(line=>{
   const [name,values]=line.trim().split(':');
   return {name,bytes:values.trim().split(/\s+/).map(Number)};
  }).filter(x=>names.has(x.name)&&Number.isFinite(x.bytes[0])&&Number.isFinite(x.bytes[8]));
  if(!items.length)return null;
  return {in:items.reduce((sum,x)=>sum+x.bytes[0],0),out:items.reduce((sum,x)=>sum+x.bytes[8],0)};
 }catch{return null;}
}
async function workerAvailable(file){
 try{const status=await fs.lstat(file);return status.isFile()&&Date.now()-status.mtimeMs<150000;}
 catch{return false;}
}
async function runtimeStatus(directory){
 const start=cpuSample(),begin=performance.now();
 const [disk,storage,write,networkStart]=await Promise.allSettled([
  fs.statfs(directory),fs.access(directory,require('node:fs').constants.R_OK|require('node:fs').constants.X_OK),
  fs.access(directory,require('node:fs').constants.W_OK),networkCounters()
 ]);
 const remaining=125-(performance.now()-begin);
 if(remaining>0)await delay(remaining);
 const end=cpuSample(),ticks=end.total-start.total,networkEnd=await networkCounters(),elapsed=(performance.now()-begin)/1000;
 const initial=networkStart.value;
 const network=initial&&networkEnd&&networkEnd.in>=initial.in&&networkEnd.out>=initial.out?{
  receivedPerSecond:Math.round((networkEnd.in-initial.in)/elapsed),sentPerSecond:Math.round((networkEnd.out-initial.out)/elapsed)
 }:null;
 const total=os.totalmem(),free=os.freemem(),capacity=disk.value;
 return {
  cpuPercent:ticks>0?Math.round(100*(1-(end.idle-start.idle)/ticks)):null,
  memoryPercent:total>0?Math.round(100*(1-free/total)):null,
  processMemoryMiB:Math.round(process.memoryUsage().rss/1048576),
  uptimeSeconds:Math.floor(process.uptime()),
  network,
  storage:{readAccess:storage.status==='fulfilled',writeAccess:write.status==='fulfilled',
   filesystemPercent:capacity?.blocks?Math.round(100*(1-capacity.bavail/capacity.blocks)):null,
   availableMiB:capacity?Math.round(capacity.bavail*capacity.bsize/1048576):null}
 };
}
async function operationsSnapshot(file){
 let data;
 try{
  const info=await fs.lstat(file);
  if(!info.isFile()||info.size>4096)return null;
  data=JSON.parse(await fs.readFile(file,'utf8'));
 }catch{return null;}
 const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)&&Number.isFinite(Date.parse(value))?value:null;
 const checkedAt=date(data.checkedAt);
 if(!checkedAt)return null;
 return {checkedAt,stale:Date.now()-Date.parse(checkedAt)>warningAge,
  backupAt:data.backupState==='verified'?date(data.backupAt):null,restoredAt:date(data.restoredAt),
  apiCertificateUntil:date(data.apiCertificateUntil),adminCertificateUntil:date(data.adminCertificateUntil),
  nginx:validState(data.nginx),apiProxy:validState(data.apiProxy),adminProxy:validState(data.adminProxy)};
}
function assertSnapshotHealth(snapshot,adminExpected=false){
 const fail=(code,message)=>{throw new (require('./rules').ApiError)(503,code,message);};
 if(!snapshot||snapshot.stale)fail('OPS_SNAPSHOT_STALE','请生成新的运维快照');
 if(snapshot.nginx!=='pass'||snapshot.apiProxy!=='pass')fail('OPS_PROXY_CHECK_FAILED','Nginx 配置或 API 代理尚无通过的检查记录');
 if(adminExpected&&snapshot.adminProxy!=='pass')fail('OPS_ADMIN_PROXY_FAILED','管理站 HTTPS 检查失败');
 if(!snapshot.backupAt||Date.now()-Date.parse(snapshot.backupAt)>warningAge)fail('OPS_BACKUP_UNVERIFIED','最近生产备份未完成完整性核验');
 if(!snapshot.apiCertificateUntil||adminExpected&&!snapshot.adminCertificateUntil||[snapshot.apiCertificateUntil,snapshot.adminCertificateUntil].some(
  date=>date&&Date.parse(date)-Date.now()<certificateWarning))fail('OPS_CERTIFICATE_DUE','SSL 证书缺失或临近到期');
 return {};
}
const rateCode=scope=>'API_ERROR_RATE_HIGH_'+scope.toUpperCase();
function assertRequestHealth(traffic,previousCode){
 const rows=traffic.items.filter(row=>row.scope!=='admin_login');
 const enough=row=>row.requests-row.aborted>=20;
 const failed=rows.find(row=>enough(row)&&row.errors>=5&&row.errors/(row.requests-row.aborted)>=0.1);
 if(failed)throw new (require('./rules').ApiError)(503,rateCode(failed.scope),'近15分钟 API 错误率达到告警阈值');
 const observedRequests=rows.reduce((sum,row)=>sum+row.requests,0);
 if(previousCode&&!rows.some(row=>rateCode(row.scope)===previousCode&&enough(row)&&row.successful>=10&&row.errors/(row.requests-row.aborted)<0.1))
  return {observedRequests,deferResolution:true};
 return {observedRequests};
}
function checkSecurity(traffic,previous){
 const {loginFailed,denied,throttled}=traffic.security;
 if(loginFailed>=10||denied>=20||throttled>=30)
  throw new (require('./rules').ApiError)(503,'SECURITY_ACTIVITY_HIGH','近15分钟后台登录失败、授权拒绝或限流达到告警阈值');
 if(previous&&traffic.observedMs<windows*60000)return {deferResolution:true};
 return {};
}
async function checkStorage(dir){
 const {storage}=await runtimeStatus(dir),{ApiError}=require('./rules');
 if(!storage.readAccess||!storage.writeAccess||storage.filesystemPercent===null)
  throw new ApiError(503,'PRIVATE_STORAGE_ACCESS','私有存储无法正常读写或采集');
 if(storage.filesystemPercent>=80)throw new ApiError(503,'STORAGE_SPACE_HIGH','应用数据盘已达到80%告警阈值');
 return {};
}
function attach(repo,pool){
 repo.recordResourceSample=async runtime=>{
  const {rowCount}=await pool.query(`WITH expired AS (
   DELETE FROM platform_resource_samples WHERE bucket<now()-interval '7 days'
  )
  INSERT INTO platform_resource_samples(bucket,sampled_at,cpu_percent,memory_percent,disk_percent)
   VALUES(date_bin(interval '5 minutes',now(),TIMESTAMPTZ '2000-01-01 00:00:00Z'),now(),$1,$2,$3)
   ON CONFLICT(bucket) DO NOTHING`,
   [runtime.cpuPercent??null,runtime.memoryPercent??null,runtime.storage?.filesystemPercent??null]);
  return {sampled:rowCount===1};
 };
 repo.resourceHistory=async hours=>{
  const {rows}=await pool.query(`SELECT bucket,sampled_at AS "sampledAt",cpu_percent AS "cpuPercent",
   memory_percent AS "memoryPercent",disk_percent AS "diskPercent"
   FROM platform_resource_samples WHERE bucket>=now()-make_interval(hours=>$1::int)
   ORDER BY bucket`,[hours]);
  return {hours,intervalMinutes:5,items:rows};
 };

 repo.pendingOperationalCode=async name=>(
  (await pool.query("SELECT code FROM operational_alerts WHERE job_name=$1 AND status='pending'",[name])).rows[0]?.code
 );
 repo.databaseMonitor=async()=>{
  const start=performance.now();
  const {rows:[row]}=await pool.query(`SELECT pg_database_size(current_database())::float8 AS bytes,numbackends AS connections,
   current_setting('max_connections')::int AS "maxConnections",deadlocks::float8,xact_rollback::float8 AS rollbacks,
   xact_commit::float8 AS commits,stats_reset AS "statsReset",
   (SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
    AND state='active' AND query_start<clock_timestamp()-interval '1 second') AS "slowActive"
   FROM pg_stat_database WHERE datname=current_database()`);
  return {durationMs:Math.round(performance.now()-start),...row};
 };
 repo.businessMonitor=async()=>{
  const [review,orders]=await Promise.all([
   repo.reviewWorkbench({role:'superadmin',size:1}),
   pool.query(`SELECT
    (SELECT count(*)::int FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id WHERE NOT s.is_test AND b.status='pending_confirm' AND b.hold_expires_at<=now()) AS "overdueBookings",
    (SELECT count(*)::int FROM business_cases WHERE status='disputed') AS disputes`)
  ]);
  return {pendingReview:review.summary.count,overdueReview:review.summary.overdue,...orders.rows[0]};
 };
}

module.exports={requestMonitor,runtimeStatus,operationsSnapshot,assertRequestHealth,assertSnapshotHealth,workerAvailable,checkSecurity,checkStorage,attach};
