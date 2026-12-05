'use strict';
const {ApiError,text,uuid}=require('./rules');
const {transaction}=require('./points-repository');
const {createHash}=require('node:crypto');
const topics={
 review:{label:'审核结果',kinds:['publication-record','industry'],messages:['审核通过，已公开展示','审核未通过，请查看原因'],title:'行业项目审核状态有更新'},
 booking:{label:'预约动态',kinds:['booking','merchant-booking-record'],messages:[],title:''},
};
const statuses=new Map([
 ['审核通过，已公开展示','审核通过'],['审核未通过，请查看原因','未通过'],['信息已结束展示','已结束'],
 ['预约已确认','已确认'],['服务已完成','已完成'],['预约已取消','已取消'],
 ['商家未接受本次预约','未接受'],['预约等待超时','已超时'],
]);
const invalid=()=>new ApiError(400,'WECHAT_NOTICE_INVALID','请核对微信订阅项目');

function configuration(env){
 if(env.WECHAT_SUBSCRIBE_ENABLED!=='true')return null;
 if(!env.WECHAT_APPID||!env.WECHAT_SECRET||(env.DATA_DRIVER||'postgres')!=='postgres')throw Error('WECHAT_SUBSCRIBE_PREREQUISITES');
 const state=env.WECHAT_SUBSCRIBE_STATE||'formal';
 if(!['formal','trial','developer'].includes(state))throw Error('WECHAT_SUBSCRIBE_STATE_INVALID');
 const configured={};
 for(const topic of Object.keys(topics)){
  const prefix='WECHAT_SUBSCRIBE_'+topic.toUpperCase(),template=env[prefix+'_TEMPLATE_ID'];
  const status=env[prefix+'_STATUS_FIELD'],time=env[prefix+'_TIME_FIELD'];
  if(!template&&!status&&!time)continue;
  if(!/^[A-Za-z0-9_-]{25,100}$/.test(template||'')||!/^(thing|phrase)\d{1,3}$/.test(status||'')||
     time&&!/^(time|date)\d{1,3}$/.test(time))throw Error(prefix+'_TEMPLATE_INVALID');
  configured[topic]={template,status,time};
 }
 const templates=Object.values(configured).map(item=>item.template);
 if(!templates.length||new Set(templates).size!==templates.length)throw Error('WECHAT_SUBSCRIBE_TEMPLATE_INVALID');
 return {topics:configured,state,appid:env.WECHAT_APPID,secret:env.WECHAT_SECRET};
}

function provider(config,fetcher=fetch){
 let cache=null,pending=null;
 async function call(url,input){
  const r=await fetcher(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),
   signal:AbortSignal.timeout(6500),redirect:'error'});
  if(!r.ok)throw Error('WECHAT_SUBSCRIBE_HTTP');
  return r.json();
 }
 async function token(force=false){
  if(cache?.until>Date.now())return cache.value;
  if(!pending)pending=call('https://api.weixin.qq.com/cgi-bin/stable_token',{
   grant_type:'client_credential',appid:config.appid,secret:config.secret,force_refresh:force,
  }).then(data=>{
   if(typeof data.access_token!=='string'||!data.access_token||!Number.isFinite(data.expires_in))throw Error('WECHAT_SUBSCRIBE_TOKEN');
   cache={value:data.access_token,until:Date.now()+Math.max(0,data.expires_in-120)*1000};
   return cache.value;
  }).finally(()=>{pending=null;});
  return pending;
 }
 const formatted=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 return async item=>{
  const cfg=config.topics[item.topic],when=formatted.format(new Date(item.created_at));
  const value=item.previewAllowed?statuses.get(item.body)||topics[item.topic].label:topics[item.topic].label;
  const data={[cfg.status]:{value}};
  if(cfg.time)data[cfg.time]={value:cfg.time.startsWith('date')?when.slice(0,10):when};
  const access=await token(item.forceTokenRefresh===true);
  const result=await call('https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token='+encodeURIComponent(access),{
   touser:item.openid,template_id:cfg.template,page:'pages/messages/index?noticeId='+item.id,
   miniprogram_state:config.state,lang:'zh_CN',data,
  });
  if([40001,40014,42001].includes(result.errcode)&&cache?.value===access)cache=null;
  const code=Number.isSafeInteger(result.errcode)?result.errcode:null;
  return {state:code===0?'sent':code===null?'unknown':'rejected',code};
 };
}

function attach(repo,pool){
 repo.wechatPolicy=async()=>(await pool.query('SELECT topic,enabled,revision FROM platform_wechat_policy ORDER BY topic')).rows;
 repo.wechatDeliveryHistory=async offset=>(await pool.query(`SELECT topic,state,provider_code AS "providerCode",retry_count AS "retryCount",
  claimed_at AS "claimedAt",finished_at AS "finishedAt" FROM wechat_notice_deliveries ORDER BY claimed_at DESC,notification_id LIMIT 21 OFFSET $1`,[offset])).rows;
 repo.changeWechatPolicy=(input,session,config)=>transaction(pool,async c=>{
  const {audit,plain,personal,changed}=require('./platform-governance');
  await personal(c,session);
  if(!Object.hasOwn(topics,input.topic)||typeof input.enabled!=='boolean'||input.enabled&&!config?.topics[input.topic])throw invalid();
  const reason=plain(input.reason,500,8);
  await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",['wechat-policy:'+input.topic]);
  const previous=(await c.query('SELECT topic,enabled,revision FROM platform_wechat_policy WHERE topic=$1',[input.topic])).rows[0];
  if((previous?.revision||0)!==input.revision)throw changed();
  const {rows:[item]}=await c.query(`INSERT INTO platform_wechat_policy(topic,enabled) VALUES($1,$2)
   ON CONFLICT(topic) DO UPDATE SET enabled=EXCLUDED.enabled,revision=platform_wechat_policy.revision+1 RETURNING *`,[input.topic,input.enabled]);
  if(!item.enabled)await c.query('DELETE FROM wechat_notice_grants WHERE topic=$1',[item.topic]);
  await audit(c,session,'platform_wechat_policy_changed','wechat_subscription',{...item,reason});
  return item;
 });
 repo.retryWechatNotice=async id=>(await pool.query("UPDATE wechat_notice_deliveries SET retry_count=1 WHERE notification_id=$1 AND state='sending' AND retry_count=0",[id])).rowCount===1;
 repo.wechatNoticeGrants=async uid=>(await pool.query(
  "SELECT topic,template_id FROM wechat_notice_grants WHERE user_id=$1 AND granted_at>now()-interval '30 days'",[uid])).rows;
 repo.grantWechatNotice=(uid,topic,template,openid)=>transaction(pool,async c=>{
  if(!(await topicEnabled(c,topic)))throw invalid();
  await require('./account-lifecycle').activeAccount(c,uid);
  const owned=await c.query("SELECT 1 FROM app_identities WHERE user_id=$1 AND provider='wechat_miniapp' AND provider_id=$2",[uid,openid]);
  if(!owned.rowCount)throw new ApiError(403,'WECHAT_NOTICE_ACCOUNT_MISMATCH','请使用当前账号关联的微信订阅');
  await c.query(`INSERT INTO wechat_notice_grants(user_id,topic,template_id,openid_digest) VALUES($1,$2,$3,$4)
   ON CONFLICT(user_id,topic) DO UPDATE SET template_id=EXCLUDED.template_id,openid_digest=EXCLUDED.openid_digest,granted_at=EXCLUDED.granted_at
   WHERE wechat_notice_grants.template_id<>EXCLUDED.template_id OR wechat_notice_grants.openid_digest<>EXCLUDED.openid_digest
    OR wechat_notice_grants.granted_at<=now()-interval '30 days'`,
  [uid,topic,template,createHash('sha256').update(openid).digest('hex')]);
 });
 repo.revokeWechatNotice=(uid,topic)=>pool.query('DELETE FROM wechat_notice_grants WHERE user_id=$1 AND topic=$2',[uid,topic]);
 repo.claimWechatNotices=(topic,template)=>transaction(pool,async c=>{
  if(!(await topicEnabled(c,topic)))return [];
  const {kinds,messages,title}=topics[topic];
  const {rows}=await c.query(`SELECT g.user_id,identity.provider_id AS openid,n.id,n.created_at,n.body,
   coalesce(preferences.notification_preview,true) AS "previewAllowed"
   FROM wechat_notice_grants g
   JOIN app_users u ON u.id=g.user_id AND u.status='active'
   LEFT JOIN user_preferences preferences ON preferences.user_id=u.id
   JOIN app_identities identity ON identity.user_id=u.id AND identity.provider='wechat_miniapp'
    AND encode(sha256(convert_to(identity.provider_id,'UTF8')),'hex')=g.openid_digest
   CROSS JOIN LATERAL (SELECT n.id,n.created_at,n.body FROM user_notifications n
    WHERE n.user_id=g.user_id AND n.target_kind=ANY($3) AND n.target_id IS NOT NULL
     AND n.created_at>g.granted_at AND n.created_at>now()-interval '1 day' AND n.read_at IS NULL
     AND (CASE WHEN $1='booking' THEN n.body<>'预约已提交，等待确认' ELSE
       n.target_kind='publication-record' AND n.body=ANY($4) OR n.target_kind='industry' AND n.title=$5 END)
     AND NOT EXISTS (SELECT 1 FROM wechat_notice_deliveries d WHERE d.notification_id=n.id)
    ORDER BY n.created_at,n.id LIMIT 1) n
   WHERE g.topic=$1 AND g.template_id=$2 AND g.granted_at>now()-interval '30 days'
   ORDER BY n.created_at,n.id LIMIT 6 FOR UPDATE OF g SKIP LOCKED`,[topic,template,kinds,messages,title]);
  const claimed=[];
  for(const item of rows){
   const recorded=await c.query('INSERT INTO wechat_notice_deliveries(notification_id,topic) VALUES($1,$2) ON CONFLICT DO NOTHING',[item.id,topic]);
   if(!recorded.rowCount)continue;
   await c.query('DELETE FROM wechat_notice_grants WHERE user_id=$1 AND topic=$2',[item.user_id,topic]);
   claimed.push({...item,topic});
  }
  return claimed;
 });
 repo.finishWechatNotice=(id,{state,code})=>pool.query(
  "UPDATE wechat_notice_deliveries SET state=$2,provider_code=$3,finished_at=clock_timestamp() WHERE notification_id=$1 AND state='sending'",[id,state,code]);
 repo.purgeWechatNotices=()=>transaction(pool,async c=>{
  await c.query("DELETE FROM wechat_notice_grants WHERE granted_at<=now()-interval '30 days'");
  await c.query("UPDATE wechat_notice_deliveries SET state='unknown',finished_at=now() WHERE state='sending' AND claimed_at<=now()-interval '10 minutes'");
  await c.query("DELETE FROM wechat_notice_deliveries WHERE claimed_at<=now()-interval '30 days'");
 });
}

async function topicEnabled(client,topic){
 await client.query('SELECT pg_advisory_xact_lock_shared(hashtext($1))',['wechat-policy:'+topic]);
 return (await client.query('SELECT enabled FROM platform_wechat_policy WHERE topic=$1',[topic])).rows[0]?.enabled!==false;
}
async function effective(repo,config){
 if(!config||!repo.wechatPolicy)return config;
 const disabled=new Set((await repo.wechatPolicy()).filter(x=>!x.enabled).map(x=>x.topic));
 return {...config,topics:Object.fromEntries(Object.entries(config.topics).filter(([topic])=>!disabled.has(topic)))};
}
async function available(repo,userId,config){
 if(!config||!repo.wechatNoticeGrants)return [];
 config=await effective(repo,config);
 const grants=await repo.wechatNoticeGrants(userId);
 return Object.entries(config.topics).map(([topic,item])=>({
  topic,label:topics[topic].label,templateId:item.template,
  pending:grants.some(grant=>grant.topic===topic&&grant.template_id===item.template),
 }));
}

function createDeliveryJob(repo,config,send=provider(config)){
 return async()=>{
  for(const [topic,{template}] of Object.entries((await effective(repo,config)).topics)){
   const items=await repo.claimWechatNotices(topic,template);
   await Promise.all(items.map(async item=>{
    let result;
    try{
     result=await send(item);
     if(result.state==='rejected'&&[40001,40014,42001].includes(result.code)&&
      (await effective(repo,config)).topics[topic]&&await repo.retryWechatNotice?.(item.id)){
      result=await send({...item,forceTokenRefresh:true});
     }
    }catch{result={state:'unknown',code:null};}
    await repo.finishWechatNotice(item.id,result);
   }));
  }
 };
}

async function routes({p,m,req,res,user,body,json,repo,config,authenticate,limit}){
 const base='/api/v1/me/notifications/';
 if(!p.startsWith(base))return false;
 const id=p.slice(base.length);
 if(m==='GET'&&uuid(id)){
  const item=await repo.ownNotification?.(await user(req),id);
  if(!item)throw new ApiError(404,'NOTICE_NOT_FOUND','这条通知已不存在');
  json(res,200,{item});return true;
 }
 if(id!=='wechat-subscription'||!['POST','DELETE'].includes(m))return false;
 const uid=await user(req),input=await body(req),topic=input?.topic;
 if(typeof topic!=='string'||!Object.hasOwn(topics,topic))throw invalid();
 if(m==='DELETE'&&repo.revokeWechatNotice){
  await repo.revokeWechatNotice(uid,topic);json(res,200,{ok:true});return true;
 }
 const cfg=(await effective(repo,config))?.topics[topic];
 if(!cfg||!repo.grantWechatNotice)throw new ApiError(503,'WECHAT_NOTICE_UNAVAILABLE','微信订阅暂未开放');
 if(input.accepted!==true||input.templateId!==cfg.template)throw invalid();
 limit(req,'wechat-subscription');
 const openid=await authenticate(text(input.wechatCode,512,4));
 await repo.grantWechatNotice(uid,topic,cfg.template,openid);
 json(res,200,{ok:true});return true;
}

module.exports={topics,attach,available,configuration,createDeliveryJob,provider,routes};
