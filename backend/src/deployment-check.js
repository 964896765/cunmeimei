'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {validRegionName}=require('./taxonomy');
const {parseTrustedProxyIps}=require('./client-address');
function validateDeployment(env,root=path.resolve(__dirname,'../..'),{requireProduction=false}={}){
 const errors=[];
 try{parseTrustedProxyIps(env.TRUSTED_PROXY_IPS||'');}catch{errors.push('TRUSTED_PROXY_IPS_INVALID');}
 const add=(condition,code)=>{if(!condition)errors.push(code);};
 add(['development','test','production'].includes(env.NODE_ENV),'NODE_ENV_REQUIRED');
 if(requireProduction)add(env.NODE_ENV==='production','PRODUCTION_MODE_REQUIRED');
 if(env.DATA_DRIVER!==undefined)add(['postgres','memory'].includes(env.DATA_DRIVER),'DATA_DRIVER_INVALID');
 if(env.NODE_ENV!=='production'&&env.HOST)add(['127.0.0.1','::1','localhost'].includes(env.HOST),'DEV_LOOPBACK_REQUIRED');
 for(const key of ['ALLOW_DEV_LOGIN','PLATFORM_PUBLISH_APPROVED','PLATFORM_CONTACT_APPROVED','SMS_AUTH_ENABLED','PERSONAL_ADMIN_ACCOUNTS',
  'CHARITY_ENABLED','CHARITY_PUBLIC_DISCLOSURE','MEMORIAL_PUBLIC_ENABLED','WECHAT_SUBSCRIBE_ENABLED']){
  if(env[key]!==undefined)add(['true','false'].includes(env[key]),key+'_INVALID');
 }
 if(env.CHARITY_FUNDRAISING_ORIGINS){
  try{require('./charity-policy').fundraisingOrigins(env.CHARITY_FUNDRAISING_ORIGINS.split(',').map(value=>value.trim()).filter(Boolean));}
  catch{errors.push('CHARITY_FUNDRAISING_ORIGINS_INVALID');}
 }
 if(env.PERSONAL_ADMIN_ACCOUNTS==='true')add((env.DATA_DRIVER||'postgres')==='postgres','PERSONAL_ADMIN_POSTGRES_REQUIRED');
 try{require('./wechat-notices').configuration(env);}catch(error){errors.push(error.message);}
 try{require('./platform-alerts').configuration(env);}catch(error){errors.push(error.message);}
 if(env.TENCENT_MAP_SIGNING_KEY?.trim())add(!!env.TENCENT_MAP_KEY?.trim(),'TENCENT_MAP_KEY_REQUIRED_FOR_SIGNING');
 if(env.SMS_AUTH_ENABLED==='true'){
  const sms=require('./aliyun-sms'),settings=sms.smsConfiguration(env);
  add(env.NODE_ENV==='production','SMS_PRODUCTION_REQUIRED');
  try{require('./sms-limits').budgets(env);}catch{errors.push('SMS_GLOBAL_BUDGET_INVALID');}
  add((env.DATA_DRIVER||'postgres')==='postgres','SMS_POSTGRES_REQUIRED');
  add(!!env.WECHAT_APPID&&!!env.WECHAT_SECRET,'SMS_WECHAT_REQUIRED');
  add(Buffer.from(env.PHONE_ENCRYPTION_KEY||'','base64').length===32,'SMS_PHONE_STORAGE_REQUIRED');
  add(Buffer.from(env.SMS_CODE_PEPPER||'','base64').length===32&&env.SMS_CODE_PEPPER!==env.PHONE_ENCRYPTION_KEY,'SMS_SEPARATE_PEPPER_REQUIRED');
  add(sms.credentialsValid(env.ALIBABA_CLOUD_ACCESS_KEY_ID,env.ALIBABA_CLOUD_ACCESS_KEY_SECRET),'SMS_RAM_CREDENTIALS_REQUIRED');
  add(settings.endpoint===sms.endpoint,'SMS_ENDPOINT_INVALID');
  add(settings.signName===sms.signature,'SMS_SIGNATURE_INVALID');
  add(settings.templateCode===sms.template,'SMS_TEMPLATE_INVALID');
  add(require('./legal-documents').documents({operatorName:env.PLATFORM_OPERATOR_NAME||' ',contactEmail:env.PRIVACY_CONTACT_EMAIL||' '}).configured,'SMS_PRIVACY_CONTACT_REQUIRED');
 }
 for(const key of ['OPERATOR_ADMIN_PERMISSIONS','VERIFIER_ADMIN_PERMISSIONS']){
  const grants=(env[key]||'').split(',').filter(Boolean);
  add(grants.every(value=>require('./admin-permissions').optionalPermissions.includes(value)),key+'_INVALID');
 }
 if(env.NODE_ENV==='production'){
  add(env.DATA_DRIVER==='postgres','PROD_POSTGRES_REQUIRED');
  let databaseConfigured=false;
  try{const database=new URL(env.DATABASE_URL||'');databaseConfigured=['postgres:','postgresql:'].includes(database.protocol)&&!!database.hostname&&database.pathname.length>1&&!database.hash;}catch{}
  add(databaseConfigured,'DATABASE_URL_REQUIRED');
  add(env.ALLOW_DEV_LOGIN==='false','PROD_DEV_LOGIN_DISABLED');
  add(/^wx[0-9a-f]{16}$/i.test(env.WECHAT_APPID||''),'WECHAT_APPID_REQUIRED');
  const manifestFile=path.join(root,'RELEASE_MANIFEST.json');
  if(fs.existsSync(manifestFile)){
   try{
    const releaseAppId=JSON.parse(fs.readFileSync(manifestFile,'utf8')).wechat?.appid;
    add(!!releaseAppId&&releaseAppId===env.WECHAT_APPID,'WECHAT_RELEASE_APPID_MISMATCH');
   }catch{errors.push('RELEASE_MANIFEST_INVALID');}
  }
  add((env.WECHAT_SECRET||'').length>=16,'WECHAT_SECRET_REQUIRED');
  const legal=require('./legal-documents').documents({operatorName:env.PLATFORM_OPERATOR_NAME||' ',contactEmail:env.PRIVACY_CONTACT_EMAIL||' ',contactAddress:env.PLATFORM_CONTACT_ADDRESS||' ',contactPhone:env.PLATFORM_CONTACT_PHONE||' '});
  add(legal.configured,'LEGAL_OPERATOR_AND_PRIVACY_CONTACT_REQUIRED');
  add(legal.productionReady,'LEGAL_CONTACT_DETAILS_REQUIRED');
  let adminOriginValid=false;
  try{
   const origin=new URL(env.ADMIN_ORIGIN||'');
   adminOriginValid=origin.protocol==='https:'&&origin.origin===env.ADMIN_ORIGIN&&origin.hostname.includes('.')&&
    !require('node:net').isIP(origin.hostname)&&!/(?:^|\.)(localhost|local|internal|test|invalid)$/.test(origin.hostname);
  }catch{}
  add(adminOriginValid,'ADMIN_HTTPS_ORIGIN_REQUIRED');
  add(!env.ADMIN_PASSWORD&&!env.SUPER_ADMIN_PASSWORD&&!env.VERIFICATION_ADMIN_PASSWORD,'PROD_SHARED_ADMIN_PASSWORDS_DISABLED');
  add(['127.0.0.1','::1','localhost'].includes(env.HOST||'127.0.0.1'),'PROD_LOOPBACK_BIND_REQUIRED');
  add(/^[A-Za-z0-9+/]{43}=$/.test(env.PHONE_ENCRYPTION_KEY||'')&&Buffer.from(env.PHONE_ENCRYPTION_KEY||'','base64').length===32,'PHONE_ENCRYPTION_KEY_REQUIRED');
  const areas=(env.SERVICE_AREAS||'').split(',').map(x=>x.trim()).filter(Boolean);
  add(areas.length>0&&areas.every(validRegionName),'SERVICE_AREAS_REQUIRED');
  const storage=env.PRIVATE_UPLOAD_DIR||'';
  const normalized=storage?path.resolve(root,storage):'';
  add(!!storage&&path.isAbsolute(storage),'PRIVATE_STORAGE_ABSOLUTE_PATH_REQUIRED');
  add(!!storage&&normalized!==root&&!normalized.startsWith(root+path.sep),'PRIVATE_STORAGE_OUTSIDE_SOURCE_REQUIRED');
  if(storage&&fs.existsSync(normalized)){
   try{add(fs.statSync(normalized).isDirectory(),'PRIVATE_STORAGE_NOT_DIRECTORY');}
   catch{errors.push('PRIVATE_STORAGE_UNREADABLE');}
  }
 }
 return {ok:errors.length===0,errors};
}
module.exports={validateDeployment};
