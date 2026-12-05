'use strict';
const {createHmac}=require('node:crypto');
const {ApiError}=require('./rules');
const {transaction}=require('./points-repository');
const {audit,personal,plain,changed}=require('./platform-governance');

function configuration(env){
 const webhook=env.PLATFORM_ALERT_FEISHU_WEBHOOK;
 if(!webhook)return null;
 if(!/^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[a-f0-9-]{36}$/i.test(webhook))throw Error('PLATFORM_ALERT_WEBHOOK_INVALID');
 return {webhook,secret:env.PLATFORM_ALERT_FEISHU_SECRET||''};
}

function provider(config,fetcher=fetch){
 return async item=>{
  const content={text:['村美美 · '+(item.event==='opened'?'运行告警':'运行恢复'),item.severity==='critical'?'严重':'警告',item.job,item.code].join(' | ')};
  const payload={msg_type:'text',content};
  if(config.secret){
   payload.timestamp=String(Math.floor(Date.now()/1000));
   payload.sign=createHmac('sha256',payload.timestamp+'\n'+config.secret).digest('base64');
  }
  const response=await fetcher(config.webhook,{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify(payload),signal:AbortSignal.timeout(5000),redirect:'error'});
  if(!response.ok)return {state:'unknown',code:'HTTP_'+response.status};
  const data=await response.json(),code=data.code??data.StatusCode;
  if(!Number.isSafeInteger(code))return {state:'unknown',code:'UNRECOGNIZED_RESPONSE'};
  return {state:code===0?'sent':'rejected',code:String(code)};
 };
}

function attach(repo,pool){
 repo.alertPolicy=async()=>(await pool.query('SELECT enabled,minimum,revision FROM platform_alert_policy WHERE id=true')).rows[0];
 repo.alertDeliveryHistory=async offset=>(await pool.query(`SELECT job,code,severity,event,delivery,result,created_at AS "createdAt",
 finished_at AS "finishedAt" FROM platform_alert_deliveries ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET $1`,[offset])).rows;
 repo.changeAlertPolicy=(input,session,configured)=>transaction(pool,async c=>{
  await personal(c,session);
  const reason=plain(input.reason,500,8);
  if(typeof input.enabled!=='boolean'||!['warning','critical'].includes(input.minimum)||input.enabled&&!configured)
   throw new ApiError(400,'ALERT_CHANNEL_INVALID','请选择有效等级并先配置告警渠道');
  const {rows:[item]}=await c.query(`UPDATE platform_alert_policy SET enabled=$2,minimum=$3,revision=revision+1
   WHERE id=true AND revision=$1 RETURNING enabled,minimum,revision`,[input.revision,input.enabled,input.minimum]);
  if(!item)throw changed();
  if(!item.enabled)await c.query("UPDATE platform_alert_deliveries SET delivery='rejected',result='CHANNEL_DISABLED',finished_at=now() WHERE delivery='pending'");
  await audit(c,session,'platform_alert_policy_changed','platform_alert_policy',{...item,reason});
  return item;
 });
 repo.createAlertDeliveryJob=send=>async()=>{
  await pool.query("UPDATE platform_alert_deliveries SET delivery='unknown',result='SEND_INTERRUPTED',finished_at=now() WHERE delivery='sending' AND started_at<now()-interval '10 minutes'");
  await pool.query("UPDATE platform_alert_deliveries SET delivery='rejected',result='EVENT_EXPIRED',finished_at=now() WHERE delivery='pending' AND created_at<now()-interval '1 day'");
  const {rows}=await pool.query(`WITH claims AS (
   SELECT d.id FROM platform_alert_deliveries d JOIN platform_alert_policy p ON p.id AND p.enabled
   WHERE d.delivery='pending' ORDER BY d.created_at,d.id LIMIT 8 FOR UPDATE OF d SKIP LOCKED
   ) UPDATE platform_alert_deliveries d SET delivery='sending',started_at=now() FROM claims WHERE d.id=claims.id RETURNING d.*`);
  await Promise.all(rows.map(async row=>{
   let result;
   try{result=await send(row);}catch{result={state:'unknown',code:'TRANSPORT_ERROR'};}
   await pool.query("UPDATE platform_alert_deliveries SET delivery=$2,result=$3,finished_at=now() WHERE id=$1 AND delivery='sending'",[row.id,result.state,result.code]);
  }));
  return {attempted:rows.length};
 };
}
module.exports={configuration,provider,attach};
