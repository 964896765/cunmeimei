'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,randomBytes}=require('node:crypto');
const service=require('../src/wechat-notices');
const template='fixture_review_template_123456789';
const config=service.configuration({
 WECHAT_SUBSCRIBE_ENABLED:'true',WECHAT_APPID:'wx-test',WECHAT_SECRET:'isolated-fixture',
 WECHAT_SUBSCRIBE_REVIEW_TEMPLATE_ID:template,WECHAT_SUBSCRIBE_REVIEW_STATUS_FIELD:'phrase1',
 WECHAT_SUBSCRIBE_REVIEW_TIME_FIELD:'time2',
});
test('subscription setup is opt-in and provider uses only configured fields',async()=>{
 assert.equal(service.configuration({}),null);
 assert.throws(()=>service.configuration({WECHAT_SUBSCRIBE_ENABLED:'true'}),/PREREQUISITES/);
 assert.throws(()=>service.configuration({
  WECHAT_SUBSCRIBE_ENABLED:'true',WECHAT_APPID:'wx-test',WECHAT_SECRET:'isolated-fixture',
  WECHAT_SUBSCRIBE_REVIEW_TEMPLATE_ID:template,WECHAT_SUBSCRIBE_REVIEW_STATUS_FIELD:'other1',
 }),/REVIEW_TEMPLATE_INVALID/);
 const requests=[];
 const send=service.provider(config,async(url,options)=>{
  requests.push({url:new URL(url).pathname,payload:JSON.parse(options.body)});
  return {ok:true,json:async()=>requests.length===1?{access_token:'fixture',expires_in:7200}:{errcode:0}};
 });
 const id=randomUUID();
 assert.deepEqual(await send({id,topic:'review',openid:'fixture-identity',created_at:'2026-12-04T00:00:00Z',body:'private note'}),{state:'sent',code:0});
 assert.equal(requests[0].url,'/cgi-bin/stable_token');
 assert.equal(requests[1].payload.page,'pages/messages/index?noticeId='+id);
 assert.deepEqual(requests[1].payload.data,{phrase1:{value:'审核结果'},time2:{value:'2026-12-04 08:00'}});
 assert.ok(!JSON.stringify(requests[1]).includes('private note'));
 const confirmed={id,topic:'review',openid:'fixture-identity',created_at:'2026-12-04T00:00:00Z',body:'审核通过，已公开展示'};
 await send({...confirmed,previewAllowed:true});
 await send({...confirmed,previewAllowed:false});
 assert.equal(requests[2].payload.data.phrase1.value,'审核通过');
 assert.equal(requests[3].payload.data.phrase1.value,'审核结果');
 assert.equal(requests.filter(request=>request.url==='/cgi-bin/stable_token').length,1);
});

const dsn=process.env.PG_TEST_DATABASE_URL;
test('PostgreSQL subscription authorizes the same WeChat account, claims once, and preserves inbox receipts',
 {skip:!dsn&&'isolated PostgreSQL required'},async t=>{
 require('../src/test-database-guard').assertIsolatedDatabase(dsn);
 const {Pool}=require('pg'),schema='wx_notices_'+randomBytes(6).toString('hex');
 const control=new Pool({connectionString:dsn});
 await control.query('CREATE SCHEMA '+schema);
 const options='-c search_path='+schema,pool=new Pool({connectionString:dsn,options});
 const repo=require('../src/pg-repository').createPgRepository(dsn,{options});
 t.after(async()=>{await Promise.all([repo.close(),pool.end()]);try{await control.query('DROP SCHEMA '+schema+' CASCADE');}finally{await control.end();}});
 await require('../src/schema-migrations').applyMigrations(pool);
 const uid=await repo.upsertIdentity('wechat_miniapp','notice-owner'),other=await repo.upsertIdentity('wechat_miniapp','notice-other');
 const insert=async(userId=uid,body='审核通过，已公开展示')=>(await pool.query(
  "INSERT INTO user_notifications(user_id,title,body,target_kind,target_id) VALUES($1,'发布状态更新',$2,'publication-record',$3) RETURNING id",
  [userId,body,randomUUID()])).rows[0].id;
 const old=await insert(),foreign=await insert(other);
 await assert.rejects(repo.grantWechatNotice(uid,'review',template,'notice-other'),{code:'WECHAT_NOTICE_ACCOUNT_MISMATCH'});
 await repo.grantWechatNotice(uid,'review',template,'notice-owner');
 await insert(uid,'等待审核');
 const eligible=await insert();
 const alsoEligible=await insert();
 await repo.grantWechatNotice(uid,'review',template,'notice-owner');
 const claimed=(await Promise.all([repo.claimWechatNotices('review',template),repo.claimWechatNotices('review',template)])).flat();
 assert.deepEqual(claimed.map(item=>item.id),[eligible]);
 assert.equal(claimed[0].openid,'notice-owner');
 await repo.finishWechatNotice(eligible,{state:'sent',code:0});
 assert.deepEqual(await service.available(repo,uid,config),[{topic:'review',label:'审核结果',templateId:template,pending:false}]);
 for(const id of [old,eligible,alsoEligible])assert.equal((await repo.ownNotification(uid,id)).id,id);
 assert.ok(!await repo.ownNotification(uid,foreign));
 await repo.savePreferences(uid,{...require('../src/privacy-repository').defaults,notificationPreview:false});
 assert.equal((await repo.ownNotification(uid,eligible)).body,'内容摘要已隐藏，请进入对应业务查看。');
 await repo.grantWechatNotice(uid,'review',template,'notice-owner');
 await repo.revokeWechatNotice(uid,'review');
 await insert();
 assert.deepEqual(await repo.claimWechatNotices('review',template),[]);
 assert.equal((await pool.query("SELECT count(*)::int n FROM wechat_notice_deliveries WHERE state='sent'")).rows[0].n,1);
});
