#!/usr/bin/env bash
set +x
set -euo pipefail
if [[ $EUID -ne 0 ]]; then
 printf '%s\n' 'Run with sudo so the diagnostic can read the managed environment and journal.' >&2
 exit 2
fi

systemctl show cunmeimei-api.service --no-pager --property=ActiveState,SubState,MainPID,ActiveEnterTimestamp
/opt/cunmeimei/node/bin/node - <<'NODE'
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {parseEnv}=require('node:util');
const {createHash}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const config='/etc/cunmeimei/api.env';
const current='/srv/cunmeimei/current';
const local='http://127.0.0.1:3101';
const publicOrigin='https://api.dgqfl.xyz';
const print=(area,details)=>console.log(JSON.stringify({area,...details}));
const safeCode=value=>typeof value==='string'&&/^[A-Z0-9_]{1,60}$/.test(value)?value:undefined;
const migrationName=value=>typeof value==='string'&&/^\d{3}_[a-z0-9_]+\.sql$/.test(value)?value:undefined;
const releaseId=value=>typeof value==='string'&&/^\d+\.\d+\.\d+-g[0-9a-f]{12}$/.test(value)?value:undefined;
const commitId=value=>typeof value==='string'&&/^[0-9a-f]{40}$/.test(value)?value:undefined;
const periodTag=value=>typeof value==='string'&&/^(terms|privacy)-[0-9.-]{1,32}$/.test(value)?value:undefined;
const version=value=>typeof value==='string'&&/^\d+\.\d+\.\d+$/.test(value)?value:undefined;

async function probe(url,fields){
 try{
  const response=await fetch(url,{signal:AbortSignal.timeout(7000),redirect:'error'});
  if(!response.headers.get('content-type')?.includes('application/json'))return {http:response.status};
  const data=await response.json();
  return {http:response.status,error:safeCode(data.error),...fields(data)};
 }catch(error){return {error:safeCode(error.cause?.code)||'REQUEST_FAILED'};}
}

async function database(env,installed){
 let pool;
 try{
  const dsn=new URL(env.DATABASE_URL);
  if(!['postgres:','postgresql:'].includes(dsn.protocol)||!['127.0.0.1','localhost','[::1]'].includes(dsn.hostname)||
      dsn.pathname!=='/cunmeimei')return {error:'MANAGED_DATABASE_REQUIRED'};
  const {Pool}=require(path.join(installed,'backend/node_modules/pg'));
  pool=new Pool({connectionString:dsn.toString(),max:1,connectionTimeoutMillis:3500,statement_timeout:3500});
  const {rows:[row]}=await pool.query(`
   SELECT current_setting('server_version_num') AS pg,
    (SELECT count(*)::int FROM schema_migrations) AS applied,
    (SELECT max(name) FROM schema_migrations) AS last
  `);
  const {checkMigrations}=require(path.join(installed,'backend/src/schema-migrations'));
  const integrity=await checkMigrations(pool);
  return {serverVersionNum:Number(row.pg),applied:row.applied,last:migrationName(row.last),
   matchesInstalled:integrity.ok,missing:integrity.missing.length,altered:integrity.altered.length,
   unexpected:integrity.unexpected.length};
 }catch(error){return {error:safeCode(error.code)||'DATABASE_READ_FAILED'};}
 finally{if(pool)await pool.end();}
}

function journal(){
 const result=spawnSync('journalctl',['-u','cunmeimei-api.service','--since','24 hours ago','-o','cat','--no-pager','-n','400'],
  {encoding:'utf8',timeout:6000,maxBuffer:2*1024*1024});
 if(result.status!==0)return {error:'JOURNAL_READ_FAILED'};
 const entries=[];
 for(const line of result.stdout.split('\n')){
  let event;
  try{event=JSON.parse(line);}catch{continue;}
  if(event?.event==='geocoder_failed'){
   entries.push({stage:['timeout','connection','http','response','provider'].includes(event.stage)?event.stage:undefined,
    http:Number.isSafeInteger(event.httpStatus)?event.httpStatus:undefined,
    providerStatus:Number.isSafeInteger(event.providerStatus)?event.providerStatus:undefined});
  }
 }
 return {recent:entries.slice(-5)};
}

async function tencent(env){
 const key=env.TENCENT_MAP_KEY?.trim(),signingKey=env.TENCENT_MAP_SIGNING_KEY?.trim();
 if(!key)return {error:'GEOCODER_NOT_CONFIGURED'};
 const url=new URL('https://apis.map.qq.com/ws/geocoder/v1/');
 const params={get_poi:'0',key,location:'32.0087,112.1225'};
 if(signingKey){
  const sorted=Object.keys(params).sort().map(name=>name+'='+params[name]).join('&');
  params.sig=createHash('md5').update(url.pathname+'?'+sorted+signingKey).digest('hex');
 }
 url.search=new URLSearchParams(params).toString();
 const result=await probe(url,data=>({
  providerStatus:Number.isSafeInteger(data.status)?data.status:undefined,
  adcode:data.status===0&&/^\d{6}$/.test(String(data.result?.ad_info?.adcode))?String(data.result.ad_info.adcode):undefined
 }));
 const direction={110:'CHECK_REQUEST_AUTHORIZATION',111:'CHECK_CONFIGURED_SIGNING_MODE',112:'CHECK_SERVER_EGRESS_IP'};
 return {...result,requestMode:signingKey?'signed':'unsigned',
  hint:direction[result.providerStatus]};
}

async function main(){
 const installed=fs.realpathSync(current);
 if(!installed.startsWith('/srv/cunmeimei/releases/'))throw Error('Unexpected deployment');
 const env=parseEnv(fs.readFileSync(config,'utf8'));
 const present=key=>!!env[key]?.trim(),flags=['PLATFORM_PUBLISH_APPROVED','PLATFORM_CONTACT_APPROVED',
  'SMS_AUTH_ENABLED','WECHAT_SUBSCRIBE_ENABLED','CHARITY_ENABLED','CHARITY_PUBLIC_DISCLOSURE','MEMORIAL_PUBLIC_ENABLED','ALLOW_DEV_LOGIN','PERSONAL_ADMIN_ACCOUNTS'];
 const manifest=JSON.parse(fs.readFileSync(path.join(installed,'RELEASE_MANIFEST.json'),'utf8'));
 print('installed',{release:releaseId(manifest.releaseId),commit:commitId(manifest.commit),
  expectedMigration:migrationName(manifest.migrations?.at(-1))});
 print('configuration',{flags:Object.fromEntries(flags.map(name=>[name,env[name]==='true'?'on':env[name]==='false'?'off':'unset'])),
  wechatConfigured:present('WECHAT_APPID')&&present('WECHAT_SECRET'),
  smsProviderConfigured:present('ALIBABA_CLOUD_ACCESS_KEY_ID')&&present('ALIBABA_CLOUD_ACCESS_KEY_SECRET')&&present('SMS_CODE_PEPPER'),
  wechatReviewTemplateConfigured:present('WECHAT_SUBSCRIBE_REVIEW_TEMPLATE_ID'),
  wechatBookingTemplateConfigured:present('WECHAT_SUBSCRIBE_BOOKING_TEMPLATE_ID'),
  charityOriginConfigured:present('CHARITY_FUNDRAISING_ORIGINS'),mapConfigured:present('TENCENT_MAP_KEY'),
  mapSigningConfigured:present('TENCENT_MAP_SIGNING_KEY'),privateStoragePathExists:fs.existsSync('/var/lib/cunmeimei/private')});
 const health=data=>({ok:data.ok===true,version:version(data.version),release:releaseId(data.releaseId),commit:commitId(data.commit)});
 const results=await Promise.all([
  ['database',database(env,installed)],
  ['loopback_health',probe(local+'/api/v1/health',health)],
  ['public_health',probe(publicOrigin+'/api/v1/health',health)],
  ['public_ready',probe(publicOrigin+'/api/v1/ready',data=>({ready:data.ready===true,migration:migrationName(data.migration)}))],
  ['public_login',probe(publicOrigin+'/api/v1/legal',data=>({wechatAvailable:data.wechatAvailable===true,
   smsAvailable:data.smsAvailable===true,terms:periodTag(data.termsVersion),privacy:periodTag(data.privacyVersion)}))],
  ['public_geography',probe(publicOrigin+'/api/v1/geo/reverse?latitude=32.0087&longitude=112.1225',
   data=>({cityCode:/^\d{6}$/.test(String(data.cityCode))?data.cityCode:undefined}))],
  ['tencent_geography',tencent(env)]
 ].map(async ([area,result])=>[area,await result]));
 for(const [area,details] of results)print(area,details);
 print('geocoder_journal',journal());
}
main().catch(()=>{print('diagnostic',{error:'CHECK_DEPLOYMENT_AND_CONFIG_FILES'});process.exitCode=1;});
NODE
