'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const dsn=process.env.PG_TEST_DATABASE_URL;

test('mini-program telemetry is opt-in, discards raw location, and covers registered routes',async()=>{
 const config=require('../../miniprogram/app.json'),{pages}=require('../../miniprogram/utils/visit-pages');
 const expected=[...config.pages,...config.subPackages.flatMap(x=>x.pages.map(p=>x.root+'/'+p))];
 assert.deepEqual(pages,expected);
 const storage=new Map(),received=[];
 const api={online:()=>true,recordVisit:async value=>received.push(value)};
 const wx={getRandomValues:event=>event.success({randomValues:Uint8Array.from(randomBytes(event.length)).buffer}),
  getStorageSync:key=>storage.get(key),setStorageSync:(key,value)=>storage.set(key,value),removeStorageSync:key=>storage.delete(key)};
 const fs=require('node:fs'),vm=require('node:vm'),box={wx,module:{exports:{}},
  require:module=>module==='./api'?api:{current:()=>({districtCode:'420602',latitude:32.01,longitude:112.12})}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../../miniprogram/utils/visit-tracking'),'utf8'),box);
 const sdk=box.module.exports;
 await sdk.record('pages/home/index');
 assert.equal(received.length,0);
 await sdk.setEnabled(true);
 await sdk.record('pages/home/index');
 await sdk.record('pages/discover/index');
 assert.equal(received.length,2);
 assert.equal(received[0].visitor,received[1].visitor);
 assert.notEqual(received[0].id,received[1].id);
 assert.deepEqual(Object.keys(received[0]),['id','visitor','page','region']);
 assert.equal(received[0].region,'420602');
 await sdk.setEnabled(false);
 await sdk.record('pages/home/index');
 assert.equal(received.length,2);
 assert.equal(storage.size,0);
});


test('platform governance connects authorized admin actions to live mini-program contracts and delivery records',
 {skip:!dsn&&'isolated PostgreSQL required'},async t=>{
 require('../src/test-database-guard').assertIsolatedDatabase(dsn);
 const {Pool}=require('pg'),schema='governance_'+randomBytes(6).toString('hex');
 const control=new Pool({connectionString:dsn});
 await control.query('CREATE SCHEMA '+schema);
 const options='-c search_path='+schema,pool=new Pool({connectionString:dsn,options});
 const repo=require('../src/pg-repository').createPgRepository(dsn,{options});
 const wechat=require('../src/wechat-notices'),alerts=require('../src/platform-alerts');
 const config={topics:{review:{template:'isolated-template-id-aaaaaaaaaaa',status:'phrase1'}},state:'trial'};
 const channel=alerts.configuration({PLATFORM_ALERT_FEISHU_WEBHOOK:'https://open.feishu.cn/open-apis/bot/v2/hook/'+randomUUID()});
 const app=require('../src/server').createApp({repo,areas:['襄城区'],personalAdminAccounts:true,externalAlerts:channel,
  wechatSubscriptions:config,legalConfig:{contactEmail:'privacy@example.test'}});
 t.after(async()=>{
  if(app.listening){app.closeAllConnections();await new Promise(resolve=>app.close(resolve));}
  await Promise.all([repo.close(),pool.end()]);
  await control.query('DROP SCHEMA '+schema+' CASCADE');
  await control.end();
 });
 await require('../src/schema-migrations').applyMigrations(pool);
 const password=randomBytes(24).toString('hex');
 const manager=await repo.adminDirectory.bootstrap({username:'qa-admin',displayName:'隔离管理员',password});
 await repo.adminDirectory.create({username:'qa-operator',displayName:'隔离操作员',role:'operator',password,grants:[]},manager);
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 async function request(path,auth={},input){
  const response=await fetch('http://127.0.0.1:'+app.address().port+path,
   {method:input===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...auth},body:JSON.stringify(input)});
  return {status:response.status,body:response.headers.get('content-type')?.includes('json')?await response.json():await response.arrayBuffer(),
   cookie:response.headers.get('set-cookie')?.split(';')[0]};
 }
 async function login(username){
  const result=await request('/admin/api/login',{}, {username,password});
  assert.equal(result.status,200);
  return {Cookie:result.cookie,'X-CSRF-Token':result.body.csrf};
 }
 const admin=await login('qa-admin'),operator=await login('qa-operator'),path='/admin/api/governance/';
 const reason='本地隔离验收核对变更及记录';
 const uid=await repo.upsertIdentity('wechat_miniapp','governance-account');
 await t.test('brand validates image, audit actor and revisions',async()=>{
  assert.equal((await request('/admin/brand-butterfly.png')).body.byteLength>0,true);
  const brand=await request('/api/v1/brand');
  assert.equal(brand.body.name,'青方睐村美美');
  const input={name:'隔离联调品牌',subtitle:'综合管理平台',revision:brand.body.revision};
  assert.equal((await request(path+'brand',operator,input)).status,403);
  assert.equal((await request(path+'brand',{Cookie:admin.Cookie},input)).status,403);
  assert.equal((await request(path+'brand',admin,{...input,logo:'data:image/png;base64,AAAA'})).status,400);
  const logo=(await require('sharp')({create:{width:8,height:8,channels:3,background:'#853d53'}}).png().toBuffer()).toString('base64');
  assert.equal((await request(path+'brand',admin,{...input,logo:'data:image/png;base64,'+logo})).status,200);
  assert.equal((await request(path+'brand',admin,input)).status,409);
  assert.equal((await request('/api/v1/brand')).body.name,input.name);
  assert.equal((await request('/api/v1/brand/logo')).body.byteLength>70,true);
 });
 await t.test('agreement publication is versioned and old consent is rejected',async()=>{
  const before=(await request('/api/v1/legal')).body;
  const input={kind:'terms',expectedVersion:before.termsVersion,content:before.terms+'\n\n本次仅在隔离环境验证协议发布。',reason,confirmed:true};
  const attempts=await Promise.all([request(path+'agreements',admin,input),request(path+'agreements',admin,input)]);
  assert.deepEqual(attempts.map(x=>x.status).sort(),[200,409]);
  const after=(await request('/api/v1/legal')).body;
  assert.notEqual(after.termsVersion,before.termsVersion);
  assert.equal(after.terms,input.content.trim());
  const sessionHash=randomBytes(32).toString('hex'),expiresAt=new Date(Date.now()+86400000).toISOString();
  await assert.rejects(repo.newSession(uid,sessionHash,expiresAt,{...before}),{code:'LEGAL_CONSENT_REQUIRED'});
  await repo.newSession(uid,sessionHash,expiresAt,after);
  const log=(await request(path+'agreements?kind=terms',admin)).body;
  assert.equal(log.items[0].version,after.termsVersion);
  assert.equal(log.confirmations[0].count,1);
  const notice=(await request('/api/v1/publication-notice')).body;
  assert.equal((await request(path+'agreements',admin,{...input,kind:'publication',expectedVersion:notice.version})).status,200);
  const active=(await request('/api/v1/publication-notice')).body;
  assert.notEqual(active.hash,notice.hash);
  const originalMemorial=(await request('/api/v1/memorial/policy')).body;
  await request(path+'agreements',admin,{...input,kind:'memorial',expectedVersion:originalMemorial.version})
   .then(result=>assert.equal(result.status,200));
  const memorial=(await request('/api/v1/memorial/policy')).body;
  assert.notEqual(memorial.version,originalMemorial.version);
  assert.equal((await request('/api/v1/legal')).body.hash,after.hash);
  const policy=require('../src/memorial-policy');
  assert.throws(()=>policy.consent({accepted:true,version:originalMemorial.version,publicRequested:false},memorial),
   {code:'MEMORIAL_CONSENT_REQUIRED'});
  assert.equal(policy.consent({accepted:true,version:memorial.version,publicRequested:false},memorial).version,memorial.version);
 });
 await t.test('material rules support classification search and enforce valid qualification',async()=>{
  const catalog=(await request(path+'materials?q='+encodeURIComponent('手机'),admin)).body;
  assert.ok(catalog.items.length);
  const projectId=catalog.items[0].id;
  const policy={projectId,revision:0,conditions:'本人或已取得相关授权',materials:'向平台提供线下材料工单',requireEvidence:true,reason};
  assert.equal((await request(path+'materials',admin,policy)).status,200);
  assert.equal((await request(path+'materials',admin,policy)).status,409);
  assert.equal((await request('/api/v1/material-rule?project='+projectId)).body.item.materials,policy.materials);
  const {materialEvidence}=require('../src/platform-governance');
  const {transaction}=require('../src/points-repository');
  await assert.rejects(transaction(pool,c=>materialEvidence(c,projectId,uid,false)),{code:'PROJECT_MATERIAL_REQUIRED'});
  await pool.query("INSERT INTO qualification_checks(user_id,scope,reference,status,valid_until) VALUES($1,$2,'QA-VALID','verified',now()+interval '1 day')",
   [uid,projectId]);
  assert.equal((await transaction(pool,c=>materialEvidence(c,projectId,uid,false))).requireEvidence,true);
 });
 await t.test('visits are bounded to known routes, deduplicated and aggregated',async()=>{
  const visitor=randomBytes(16).toString('hex'),id=randomUUID();
  const visit={visitor,id,page:'pages/home/index',region:'420600'};
  assert.equal((await request('/api/v1/visits',{}, {...visit,page:'pages/unknown/index'})).status,400);
  assert.equal((await request('/api/v1/visits',{},visit)).status,202);
  assert.equal((await request('/api/v1/visits',{},visit)).status,202);
  await repo.recordVisit({...visit,id:randomUUID()},uid);
  const stats=(await request(path+'visits?days=7&region=420600',operator)).body;
  assert.deepEqual(stats.totals,{pv:2,uv:1,active:1});
  const item=(await pool.query('SELECT visitor,account FROM platform_visit_events WHERE id=$1',[id])).rows[0];
  assert.notEqual(item.visitor,visitor);
  assert.equal(item.account,null);
 });
 await t.test('subscription enforces authorization and only retries definitive token rejection',async()=>{
  const route=path+'wechat',topic='review',template=config.topics.review.template;
  assert.equal((await request(route,admin)).body.topics[0].templateId,template);
  assert.equal((await request(route,admin,{topic:'booking',enabled:true,revision:0,reason})).status,400);
  await repo.grantWechatNotice(uid,topic,template,'governance-account');
  assert.equal((await request(route,admin,{topic,enabled:false,revision:0,reason})).status,200);
  assert.deepEqual(await wechat.available(repo,uid,config),[]);
  assert.deepEqual(await repo.wechatNoticeGrants(uid),[]);
  assert.equal((await request(route,admin,{topic,enabled:true,revision:1,reason})).status,200);
  await repo.grantWechatNotice(uid,topic,template,'governance-account');
  await pool.query("UPDATE wechat_notice_grants SET granted_at=now()-interval '1 minute' WHERE user_id=$1",[uid]);
  await pool.query("INSERT INTO user_notifications(user_id,title,body,target_kind,target_id) VALUES($1,'审核进度','审核通过，已公开展示','publication-record',$2)",[uid,randomUUID()]);
  let sends=0;
  const job=wechat.createDeliveryJob(repo,config,async item=>{
   sends++;
   return item.forceTokenRefresh?{state:'sent',code:0}:{state:'rejected',code:42001};
  });
  await job();
  assert.equal(sends,2);
  const history=(await request(route,admin)).body.items[0];
  assert.equal(history.retryCount,1);
  assert.equal(history.state,'sent');
  assert.equal('openid' in history,false);
  await job();
  assert.equal(sends,2);
 });
 await t.test('external alerts deduplicate and record recovery without contacting real services',async()=>{
  const route=path+'alerts';
  assert.equal((await request(route,operator)).status,403);
  assert.equal((await request(route,admin,{enabled:true,minimum:'critical',revision:1,reason})).status,200);
  await pool.query("INSERT INTO operational_alerts(job_name,code) VALUES('expired_ads','MAINTENANCE_FAILED'),('api_request_health','API_REQUEST_HEALTH')");
  await pool.query("UPDATE operational_alerts SET updated_at=now() WHERE job_name='api_request_health'");
  const calls=[];
  const send=alerts.provider(channel,async(url,options)=>{
   assert.equal(url,channel.webhook);
   const body=JSON.parse(options.body);
   calls.push(body.content.text);
   return {ok:true,json:async()=>({code:0})};
  });
  const job=repo.createAlertDeliveryJob(send);
  await Promise.all([job(),job()]);
  assert.equal(calls.length,1);
  await pool.query("UPDATE operational_alerts SET status='resolved' WHERE job_name='api_request_health'");
  await job();
  assert.equal(calls.length,2);
  assert.match(calls[1],/恢复/);
  const delivery=(await request(route,admin)).body;
  assert.deepEqual(delivery.items.map(x=>[x.event,x.delivery]),[['recovered','sent'],['opened','sent']]);
  assert.equal(JSON.stringify(delivery).includes(channel.webhook),false);
 });
});
