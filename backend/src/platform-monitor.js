'use strict';

const os=require('node:os');
const fs=require('node:fs/promises');
const {performance}=require('node:perf_hooks');
const {setTimeout:delay}=require('node:timers/promises');

const windows=15;
const warningAge=36*60*60*1000,certificateWarning=14*24*60*60*1000;
const validState=value=>['pass','fail'].includes(value)?value:null;

function requestMonitor(now=Date.now){
 const minutes=new Map();
 function trim(minute){
  for(const key of minutes.keys())if(key<=minute-windows)minutes.delete(key);
 }
 function record(event){
  if(!['public_api','admin_api'].includes(event.surface))return;
  const minute=Math.floor(now()/60000);
  trim(minute);
  const rows=minutes.get(minute)||new Map();
  const key=event.scope||event.surface;
  const row=rows.get(key)||{requests:0,successful:0,errors:0,aborted:0,slow:0,ms:0};
  row.requests++;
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
   const aggregate=totals.get(key)||{requests:0,successful:0,errors:0,aborted:0,slow:0,ms:0};
   for(const k of Object.keys(aggregate))aggregate[k]+=row[k];
   totals.set(key,aggregate);
  }
  return {minutes:windows,items:[...totals].map(([scope,{ms,...row}])=>({scope,...row,averageMs:Math.round(ms/row.requests)}))};
 }
 return {record,summary};
}

function cpuSample(){
 return os.cpus().reduce(({total,idle},{times})=>({
  total:total+Object.values(times).reduce((sum,n)=>sum+n,0),idle:idle+times.idle
 }),{total:0,idle:0});
}
async function runtimeStatus(directory){
 const start=cpuSample(),begin=performance.now();
 const [disk,storage]=await Promise.allSettled([
  fs.statfs(directory),fs.access(directory,require('node:fs').constants.R_OK|require('node:fs').constants.X_OK)
 ]);
 const remaining=125-(performance.now()-begin);
 if(remaining>0)await delay(remaining);
 const end=cpuSample(),ticks=end.total-start.total;
 const total=os.totalmem(),free=os.freemem(),capacity=disk.value;
 return {
  cpuPercent:ticks>0?Math.round(100*(1-(end.idle-start.idle)/ticks)):null,
  memoryPercent:total>0?Math.round(100*(1-free/total)):null,
  processMemoryMiB:Math.round(process.memoryUsage().rss/1048576),
  uptimeSeconds:Math.floor(process.uptime()),
  storage:{readAccess:storage.status==='fulfilled',availableMiB:capacity?Math.round(capacity.bavail*capacity.bsize/1048576):null}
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
function assertSnapshotHealth(snapshot){
 const fail=(code,message)=>{throw new (require('./rules').ApiError)(503,code,message);};
 if(!snapshot||snapshot.stale)fail('OPS_SNAPSHOT_STALE','请生成新的运维快照');
 if(snapshot.nginx==='fail'||snapshot.apiProxy==='fail')fail('OPS_PROXY_CHECK_FAILED','Nginx 配置或 API 代理检查失败');
 if(!snapshot.backupAt)fail('OPS_BACKUP_UNVERIFIED','最近生产备份未完成完整性核验');
 if(!snapshot.apiCertificateUntil||[snapshot.apiCertificateUntil,snapshot.adminCertificateUntil].some(
  date=>date&&Date.parse(date)-Date.now()<certificateWarning))fail('OPS_CERTIFICATE_DUE','SSL 证书缺失或临近到期');
 return {};
}
const rateCode=scope=>'API_ERROR_RATE_HIGH_'+scope.toUpperCase();
function assertRequestHealth(traffic,previousCode){
 const rows=traffic.items.filter(row=>row.scope!=='admin_api');
 const enough=row=>row.requests-row.aborted>=20;
 const failed=rows.find(row=>enough(row)&&row.errors>=5&&row.errors/(row.requests-row.aborted)>=0.1);
 if(failed)throw new (require('./rules').ApiError)(503,rateCode(failed.scope),'近15分钟 API 错误率达到告警阈值');
 const observedRequests=rows.reduce((sum,row)=>sum+row.requests,0);
 if(previousCode&&!rows.some(row=>rateCode(row.scope)===previousCode&&enough(row)&&row.successful>=10&&row.errors/(row.requests-row.aborted)<0.1))
  return {observedRequests,deferResolution:true};
 return {observedRequests};
}
function attach(repo,pool){
 repo.pendingRequestHealthCode=async()=>(
  (await pool.query("SELECT code FROM operational_alerts WHERE job_name='api_request_health' AND status='pending'")).rows[0]?.code
 );
 repo.databaseMonitor=async()=>{
  const start=performance.now();
  const {rows:[row]}=await pool.query(`SELECT pg_database_size(current_database())::float8 AS bytes,
   (SELECT numbackends FROM pg_stat_database WHERE datname=current_database()) AS connections,
   (SELECT deadlocks::float8 FROM pg_stat_database WHERE datname=current_database()) AS deadlocks`);
  return {durationMs:Math.round(performance.now()-start),...row};
 };
}
module.exports={requestMonitor,runtimeStatus,operationsSnapshot,assertRequestHealth,assertSnapshotHealth,attach};
