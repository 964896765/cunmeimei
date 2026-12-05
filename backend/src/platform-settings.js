'use strict';
const {ApiError,text}=require('./rules');
const {redact,signals}=require('./trust-policy');
const {transaction}=require('./points-repository');
const catalog=require('../../miniprogram/utils/classification-contract');

const defaults=Object.freeze({
 homeNotice:'',pausePublications:false,pauseIndustry:false,pauseBookings:false,pauseMerchantIntake:false,
 pauseMerchantServices:false,pauseMemorialSubmissions:false,pauseCharityAid:false,pausedProjects:[],
 publicationDays:60,dailyPublicationLimit:10,industryDailyLimit:10,
 reviewHighHours:24,reviewMediumHours:72,reviewLowHours:120
});
const limits={publicationDays:[7,60],dailyPublicationLimit:[1,10],industryDailyLimit:[1,10],
 reviewHighHours:[1,24],reviewMediumHours:[1,72],reviewLowHours:[1,120]};
const invalid=()=>new ApiError(400,'INVALID_PLATFORM_SETTINGS','配置项目、范围或类型无效');
function validate(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==Object.keys(defaults).length
  ||Object.keys(value).some(key=>!Object.hasOwn(defaults,key)))throw invalid();
 const homeNotice=text(value.homeNotice,160);
 if(redact(homeNotice)!==homeNotice||signals(homeNotice).length||/<|>/.test(homeNotice))throw invalid();
 for(const [key,initial] of Object.entries(defaults))if(typeof initial==='boolean'&&typeof value[key]!=='boolean')throw invalid();
 if(!Array.isArray(value.pausedProjects)||value.pausedProjects.length>418||new Set(value.pausedProjects).size!==value.pausedProjects.length||
  value.pausedProjects.some(id=>typeof id!=='string'||!/^C\d{2}G\d{2}S\d{2}$/.test(id)||!catalog.find(id)?.groupId))throw invalid();
 for(const [key,[min,max]] of Object.entries(limits))if(!Number.isSafeInteger(value[key])||value[key]<min||value[key]>max)throw invalid();
 if(value.reviewHighHours>value.reviewMediumHours||value.reviewMediumHours>value.reviewLowHours)throw invalid();
 return {...value,homeNotice,pausedProjects:[...value.pausedProjects].sort()};
}
async function current(query,lock=''){
 const {rows:[row]}=await query.query('SELECT revision,settings,updated_at AS "updatedAt" FROM platform_settings WHERE id=true'+lock);
 if(!row)throw new ApiError(503,'PLATFORM_SETTINGS_UNAVAILABLE','平台配置暂不可读取');
 return {...row,settings:{...defaults,...row.settings}};
}
async function submissionSettings(c,key,projectId){
 const {settings}=await current(c,' FOR SHARE');
 if(settings[key]||projectId&&settings.pausedProjects.includes(projectId))
  throw new ApiError(503,'PLATFORM_INTAKE_PAUSED','该业务的新提交暂时暂停，已有记录仍可查询和办理');
 return settings;
}
const publicSettings=({homeNotice,pausePublications,pauseIndustry,pauseBookings,pauseMerchantIntake,pauseMerchantServices,
 pauseMemorialSubmissions,pauseCharityAid,pausedProjects})=>({homeNotice,pausePublications,pauseIndustry,pauseBookings,
 pauseMerchantIntake,pauseMerchantServices,pauseMemorialSubmissions,pauseCharityAid,pausedProjects});
function attach(repo,pool){
 repo.platformSettings=()=>current(pool);
 repo.platformSettingsHistory=async page=>{
  const {rows}=await pool.query(`SELECT h.revision,h.settings,h.reason,h.restored_from AS "restoredFrom",
   h.created_at AS "createdAt",a.display_name AS actor FROM platform_settings_history h
   JOIN admin_accounts a ON a.id=h.account_id ORDER BY h.revision DESC LIMIT 21 OFFSET $1`,[(page-1)*20]);
  return {items:rows.slice(0,20).map(row=>({...row,actor:redact(row.actor)})),hasMore:rows.length>20};
 };
 repo.changePlatformSettings=(input,session)=>transaction(pool,async c=>{
  if(session.role!=='superadmin'||!session.accountId)throw new ApiError(403,'ADMIN_FORBIDDEN','需要个人超级管理员');
  const {revision,restoreRevision}=input;
  if(!Number.isSafeInteger(revision)||revision<1||restoreRevision!==undefined&&(!Number.isSafeInteger(restoreRevision)||restoreRevision<1||restoreRevision>=revision))throw invalid();
  const reason=require('./trust-policy').note(input.reason);
  const {rowCount}=await c.query("SELECT id FROM admin_accounts WHERE id=$1 AND role='superadmin' AND active AND revision=$2 FOR SHARE",[session.accountId,session.accountRevision]);
  if(!rowCount)throw new ApiError(403,'ADMIN_FORBIDDEN','管理员授权已变化');
  const active=await current(c,' FOR UPDATE');
  if(active.revision!==revision)throw new ApiError(409,'PLATFORM_SETTINGS_CHANGED','配置版本已变化，请读取最新版本');
  let value=input.settings;
  if(restoreRevision===1)value=defaults;
  else if(restoreRevision){
   value=(await c.query('SELECT settings FROM platform_settings_history WHERE revision=$1',[restoreRevision])).rows[0]?.settings;
   if(!value)throw new ApiError(404,'PLATFORM_SETTINGS_VERSION_MISSING','历史配置不存在');
  }
  const settings=validate(value);
  if(require('node:util').isDeepStrictEqual(settings,active.settings))return active;
  const next=(await c.query('UPDATE platform_settings SET settings=$1,revision=revision+1,updated_at=clock_timestamp() WHERE id=true RETURNING revision,updated_at AS "updatedAt"',[settings])).rows[0];
  await c.query('INSERT INTO platform_settings_history(revision,settings,account_id,reason,restored_from) VALUES($1,$2,$3,$4,$5)',[next.revision,settings,session.accountId,reason,restoreRevision??null]);
  await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
   VALUES($2,'platform_settings',$1,$3,$1)`,[session.accountId,restoreRevision?'platform_settings_restored':'platform_settings_changed',JSON.stringify({revision:next.revision})]);
  return {...next,settings};
 });
}
module.exports={defaults,limits,validate,current,submissionSettings,publicSettings,attach};
