'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const dsn=process.env.PG_TEST_DATABASE_URL;

test('operations queue, ownership, private media, analytics and system permissions use PostgreSQL',
 {skip:!dsn&&'isolated PostgreSQL required'},async t=>{
  require('../src/test-database-guard').assertIsolatedDatabase(dsn);
  const {Pool}=require('pg');
  const schema='admin_center_'+randomBytes(6).toString('hex'),control=new Pool({connectionString:dsn});
  await control.query('CREATE SCHEMA '+schema);
  const options='-c search_path='+schema,pool=new Pool({connectionString:dsn,options});
  const repo=require('../src/pg-repository').createPgRepository(dsn,{options});
  const app=require('../src/server').createApp({repo,areas:['襄城区','樊城区'],personalAdminAccounts:true,production:true});
  t.after(async()=>{
   app.closeAllConnections();
   if(app.listening)await new Promise(resolve=>app.close(resolve));
   await Promise.all([repo.close(),pool.end()]);
   await control.query('DROP SCHEMA '+schema+' CASCADE');
   await control.end();
  });
  await require('../src/schema-migrations').applyMigrations(pool);
  await repo.seedRegions(['襄城区','樊城区']);
  const password=randomBytes(24).toString('hex');
  const root=await repo.adminDirectory.bootstrap({username:'qa-admin',displayName:'隔离管理员',password});
  for(const [name,role] of [['qa-operator','operator'],['qa-verifier','verifier']]){
   await repo.adminDirectory.create({username:name,displayName:name,role,password,grants:[]},root);
  }
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+app.address().port;
  async function request(path,auth={},body){
   const res=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{
    'Content-Type':'application/json',...(auth.cookie?{Cookie:auth.cookie,'X-CSRF-Token':auth.csrf}:{}),
   },body:body===undefined?undefined:JSON.stringify(body)});
   return {status:res.status,body:res.headers.get('content-type').includes('json')?await res.json():await res.arrayBuffer(),
    cookie:res.headers.get('set-cookie')?.split(';')[0]};
  }
  async function login(username){
   const res=await request('/admin/api/login',{}, {username,password});
   assert.equal(res.status,200);
   return {cookie:res.cookie,csrf:res.body.csrf};
  }
  const admin=await login('qa-admin'),operator=await login('qa-operator'),verifier=await login('qa-verifier');
  const user=await repo.upsertIdentity('wechat_miniapp','admin-queue-fixture');
  const merchantApplication=(await pool.query(`INSERT INTO merchant_applications(user_id,name,category,district,status)
   VALUES($1,'隔离门店','service','襄城区','approved') RETURNING id`,[user])).rows[0].id;
  const merchant=(await pool.query(`INSERT INTO verified_merchants(application_id,name,category,district)
   VALUES($1,'隔离门店','service','襄城区') RETURNING id`,[merchantApplication])).rows[0].id;
  await pool.query("INSERT INTO merchant_members(merchant_id,user_id,role) VALUES($1,$2,'owner')",[merchant,user]);
  const service=(await pool.query(`INSERT INTO service_catalog(merchant_id,title,district,status)
   VALUES($1,'隔离预约服务','襄城区','published') RETURNING id`,[merchant])).rows[0].id;
  const booking=(await pool.query(`INSERT INTO booking_requests(user_id,service_id,requested_at,status)
   VALUES($1,$2,now()+interval '1 day','completed') RETURNING id`,[user,service])).rows[0].id;
  const image=(await pool.query("INSERT INTO content_images(user_id,data,thumbnail,width,height) VALUES($1,'x','x',1,1) RETURNING id",[user])).rows[0].id;
  const post=(await pool.query(`INSERT INTO publications(user_id,type,title,description,district,created_at)
    VALUES($1,'used','隔离任务演练','仅隔离验收','襄城区',now()-interval '6 days') RETURNING id`,[user])).rows[0].id;
  assert.equal((await request('/admin/api/media/'+image,operator)).status,404);
  await pool.query('UPDATE publications SET image_ids=ARRAY[$2::uuid] WHERE id=$1',[post,image]);
  assert.equal((await request('/admin/api/media/'+image,operator)).status,200);
  assert.equal((await request('/admin/api/media/'+image,verifier)).status,404);
  const task='/admin/api/workbench/publication/'+post;
  assert.equal((await request(task,verifier)).status,403);
  assert.equal((await request('/admin/api/workbench?district=襄城区&focus=overdue',operator)).body.total,1);
  assert.equal((await request('/admin/api/workbench?q=%25',operator)).body.total,0);
  const pending=await request(task,operator);
  assert.equal(pending.body.context.publisher.id,user);
  assert.equal(pending.body.context.preview.title,'隔离任务演练');
  assert.equal(pending.body.context.preview.district,'襄城区');
  assert.deepEqual(pending.body.context.preview.imageIds,[image]);
  const records='/admin/api/platform/records/';
  const search='/admin/api/platform/search?q=';
  assert.equal((await request(search+post,verifier)).body.groups.length,0);
  assert.deepEqual((await request(search+post,operator)).body.groups.map(group=>group.kind),['information']);
  assert.equal((await request(records+'information',verifier)).status,403);
  assert.equal((await request(records+'merchants',operator)).status,403);
  assert.equal((await request(records+'merchants',verifier)).body.items[0].id,merchant);
  assert.equal((await request(records+'information?userId='+user+'&q='+post,operator)).body.items[0].id,post);
  assert.equal((await request(records+'community',operator)).body.items.length,0);
  assert.equal((await request(records+'bookings?userId='+user,operator)).body.items[0].id,booking);
  assert.equal((await request('/admin/api/platform/bookings/'+booking+'/history',verifier)).status,403);
  assert.match((await request('/admin/api/platform/bookings/'+booking+'/history',operator)).body.items[0].body,/完成/);
  for(const type of ['services','cases','qualifications','reports','memorials'])
   assert.equal((await request(records+type,admin)).status,200,type);
  assert.equal((await request('/admin/api/platform/messages',operator)).status,403);
  assert.equal((await request('/admin/api/platform/messages',admin)).status,200);
  const pause='/admin/api/platform/services/'+service+'/pause';
  assert.equal((await request(pause,verifier,{revision:0,reason:'实际核查后暂停服务公开展示'})).status,403);
  assert.equal((await request(pause,operator,{revision:1,reason:'实际核查后暂停服务公开展示'})).status,409);
  const pauses=await Promise.all([admin,operator].map(actor=>request(pause,actor,{revision:0,reason:'实际核查后暂停服务公开展示'})));
  assert.deepEqual(pauses.map(x=>x.status).sort(),[200,409]);
  assert.equal((await request(records+'services?q='+service,operator)).body.items[0].status,'draft');
  assert.equal((await pool.query("SELECT count(*)::int n FROM user_notifications WHERE target_kind='merchant-service' AND target_id=$1",[service])).rows[0].n,1);
  assert.equal((await request(records+'bookings?q='+booking,operator)).body.items[0].status,'completed');
  const sourceVersion=pending.body.sourceVersion;
  const claims=await Promise.all([admin,operator].map(actor=>request(task+'/assignment',actor,{action:'claim',sourceVersion})));
  assert.deepEqual(claims.map(x=>x.status).sort(),[200,409]);
  const winner=claims[0].status===200?admin:operator;
  assert.equal((await request(task+'/assignment',winner,{action:'claim',sourceVersion})).status,200);
  assert.equal((await request('/admin/api/workbench?owner=mine',winner)).body.total,1);
  const history=(await request('/admin/api/workbench/history?kind=publication&id='+post,operator)).body.items;
  assert.equal(history.filter(x=>x.action==='workbench_claim').length,1);
  assert.equal((await request(task+'/assignment',admin,{action:'release',sourceVersion})).status,200);
  assert.equal((await request('/admin/api/workbench?owner=unassigned',admin)).body.total,1);
  const accounts=(await request('/admin/api/accounts',admin)).body.items;
  const transfer=recipient=>({action:'transfer',sourceVersion,previousAssignee:null,assigneeId:accounts.find(x=>x.username===recipient).id});
  assert.equal((await request(task+'/assignment',admin,transfer('qa-verifier'))).status,403);
  assert.equal((await request(task+'/assignment',operator,transfer('qa-admin'))).status,403);
  assert.equal((await request(task+'/assignment',admin,transfer('qa-operator'))).status,200);
  assert.equal((await request('/admin/api/workbench?owner=mine',operator)).body.total,1);
  const inbox=(await request('/admin/api/notifications',operator)).body;
  assert.equal(inbox.unread,1);
  assert.equal(inbox.items[0].targetId,post);
  const read='/admin/api/notifications/'+inbox.items[0].id+'/read';
  assert.equal((await request(read,admin,{})).status,404);
  assert.equal((await request(read,{cookie:operator.cookie},{})).status,403);
  assert.equal((await request(read,operator,{})).status,200);
  assert.equal((await request(read,operator,{})).status,200);
  assert.equal((await request('/admin/api/notifications?unread=1',operator)).body.items.length,0);
  const recheck=task+'/recheck', reopen={action:'reopen',revision:0,reason:'隔离测试复核原审核时限和处置'};
  assert.equal((await request(recheck,operator,reopen)).status,409);
  assert.equal((await request(recheck,verifier,reopen)).status,403);
  await pool.query("UPDATE publications SET status='rejected' WHERE id=$1",[post]);
  const followups=await Promise.all([operator,admin].map(actor=>request(recheck,actor,reopen)));
  assert.deepEqual(followups.map(x=>x.status).sort(),[200,409]);
  assert.equal((await request('/admin/api/workbench/rechecks',operator)).body.items[0].targetId,post);
  assert.equal((await request('/admin/api/workbench/rechecks',verifier)).body.items.length,0);
  const close={action:'close',revision:1,reason:'隔离复核已确认原单的处置记录'};
  assert.equal((await request(recheck,operator,close)).body.item.status,'closed');
  assert.equal((await request(recheck,operator,close)).status,409);
  assert.equal((await pool.query('SELECT status FROM publications WHERE id=$1',[post])).rows[0].status,'rejected');
  assert.equal((await request('/admin/api/workbench/history?kind=publication&id='+post,operator)).body.items.filter(x=>x.action.startsWith('recheck_')).length,2);
  const userList=(await request('/admin/api/trust?section=users&limit=10&status=active&q='+user,operator)).body;
  assert.deepEqual(userList.users.map(x=>x.id),[user]);
  const userArchive=(await request('/admin/api/trust/users/'+user,operator)).body;
  assert.ok(userArchive.related.includes('bookings'));
  assert.ok(!userArchive.related.includes('qualifications'));
  const verifierArchive=(await request('/admin/api/trust/users/'+user,verifier)).body;
  assert.deepEqual(verifierArchive.related,['merchants','qualifications']);
  assert.equal(verifierArchive.item.publications,null);
  assert.equal(verifierArchive.item.bookings,null);
  const userDetail=userArchive.item;
  assert.equal(userDetail.publications,1);
  assert.ok(!JSON.stringify(userDetail).includes('admin-queue-fixture'));
  const catalog=(await request('/admin/api/trust/classification?page=1',operator)).body;
  assert.equal(catalog.items.length,25);
  assert.equal(catalog.total,418);
  const stats=await request('/admin/api/analytics?days=7&district=襄城区',operator);
  assert.equal(stats.status,200,JSON.stringify(stats.body));
  assert.equal(stats.body.daily.length,7);
  assert.equal(stats.body.users,null);
  assert.equal(stats.body.bookings,1);
  assert.equal(stats.body.sessions,null);
  assert.equal(stats.body.charity,null);
  const globalStats=(await request('/admin/api/analytics?days=7',admin)).body;
  assert.equal(globalStats.registeredUsers,1);
  assert.equal(globalStats.memorial.submitted,0);
  assert.equal(globalStats.charity.projects,0);
  assert.equal(stats.body.daily.reduce((total,day)=>total+day.publications,0),1);
  assert.equal((await request('/admin/api/analytics',verifier)).status,403);
  const csv=await request('/admin/api/analytics?days=7&format=csv',operator);
  assert.equal(csv.status,200);
  assert.equal(Buffer.from(csv.body).toString('utf8').trim().split('\n').length,8);
  assert.equal((await pool.query("SELECT count(*)::int n FROM admin_audit_events WHERE action='analytics_csv_export'")).rows[0].n,1);
  assert.equal((await request('/admin/api/system/status',operator)).status,403);
  const runtime=(await request('/admin/api/system/status',admin)).body;
  assert.equal(runtime.database,'ready');
  assert.equal(runtime.gates.publishing,false);
  assert.equal(runtime.gates.memorialPublic,false);
  assert.equal(runtime.integrations.sms,false);
  assert.ok(runtime.databaseMetrics.connections>=1);
  assert.ok(runtime.databaseMetrics.bytes>0);
  assert.ok(runtime.runtime.processMemoryMiB>0);
  assert.ok(runtime.traffic.items.some(row=>row.scope==='admin_api'&&row.requests>0));
  const settingsUrl='/admin/api/settings',initial=(await request(settingsUrl,admin)).body;
  assert.equal(initial.revision,1);
  assert.equal((await request(settingsUrl,operator)).status,403);
  assert.equal((await request(settingsUrl,{},{})).status,401);
  const settings={...initial.settings,homeNotice:'隔离验收公告',pausePublications:true,pauseIndustry:true,pauseBookings:true,
    pauseMerchantIntake:true,pauseMerchantServices:true,pauseCharityAid:true,pauseMemorialSubmissions:true,
    pausedProjects:['C08G01S01'],publicationDays:35,dailyPublicationLimit:5,reviewHighHours:12};
  const change={revision:1,settings,reason:'隔离验证平台提交与配置版本控制'};
  assert.equal((await request(settingsUrl,{cookie:admin.cookie},change)).status,403);
  assert.equal((await request(settingsUrl,admin,{...change,settings:{...settings,publicCharity:true}})).status,400);
  const updates=await Promise.all([1,2].map(()=>request(settingsUrl,admin,change)));
  assert.deepEqual(updates.map(x=>x.status).sort(),[200,409]);
  assert.deepEqual((await request('/api/v1/config')).body.platform,{homeNotice:'隔离验收公告',pausePublications:true,
    pauseIndustry:true,pauseBookings:true,pauseMerchantIntake:true,pauseMerchantServices:true,
    pauseMemorialSubmissions:true,pauseCharityAid:true,pausedProjects:['C08G01S01']});
  const gate=(await request('/api/v1/config')).body.features;
  assert.equal(gate.publishingApproved,false);
  assert.equal(gate.memorialPublic,false);
  const restricted=require('../../miniprogram/utils/publication-readiness').state('C08G01S01',undefined,{publicationPaused:true});
  assert.equal(restricted.canStart,false);
  const validNotice=require('../src/publication-notice').document();
  const submitted={type:'used',title:'隔离平台配置测试',description:'只使用隔离数据验证发布暂停是否生效',district:'襄城区',
   price:'',publicationConsent:{accepted:true,version:validNotice.version,hash:validNotice.hash}};
  await assert.rejects(()=>repo.createPublication(user,submitted),e=>e.code==='PLATFORM_INTAKE_PAUSED');
  await assert.rejects(()=>repo.createMerchant(user,{name:'隔离商家再申请',district:'襄城区',category:'service'}),e=>e.code==='PLATFORM_INTAKE_PAUSED');
  await assert.rejects(()=>repo.createMerchantService(user,merchant,submitted),e=>e.code==='PLATFORM_INTAKE_PAUSED');
  await assert.rejects(()=>repo.charityRequest(null,user,{kind:'aid',reason:'隔离验证入口维护'}),e=>e.code==='PLATFORM_INTAKE_PAUSED');
  assert.equal((await request(records+'bookings?q='+booking,operator)).body.items[0].status,'completed');
  await assert.rejects(()=>repo.createBooking(user,{serviceId:service,date:'2030-01-01',time:'09:00',
   requestedAt:'2030-01-01T01:00:00.000Z',remark:'',clientKey:'isolated_policy_paused_001'}),e=>e.code==='PLATFORM_INTAKE_PAUSED');
  await pool.query("UPDATE publications SET status='pending',created_at=now()-interval '4 days' WHERE id=$1",[post]);
  const withOverrides=(await request('/admin/api/workbench?kind=publication',operator)).body.items[0];
  assert.equal(withOverrides.overdue,false);
  await pool.query("INSERT INTO risk_cases(user_id,target_id,target_type,signals) VALUES($1,$2,'publication','[]')",[user,post]);
  const high=(await request('/admin/api/workbench?kind=publication',operator)).body.items[0];
  assert.equal(high.overdue,true);
  assert.equal(Math.round((Date.parse(high.dueAt)-Date.parse(high.createdAt))/3600000),12);
  const restored=await request(settingsUrl,admin,{revision:2,restoreRevision:1,reason:'隔离验证恢复初始策略及回滚审计'});
  assert.equal(restored.status,200,JSON.stringify(restored.body));
  assert.equal(restored.body.revision,3);
  assert.deepEqual(restored.body.settings,initial.settings);
  const settingsHistory=(await request(settingsUrl+'/history',admin)).body;
  assert.deepEqual(settingsHistory.items.map(row=>[row.revision,row.restoredFrom]),[[3,1],[2,null]]);
  assert.equal((await request('/api/v1/config')).body.platform.homeNotice,'');
  assert.equal((await pool.query("SELECT count(*)::int n FROM admin_audit_events WHERE target_type='platform_settings'")).rows[0].n,2);
  const duration=await request(settingsUrl,admin,{revision:3,settings:{...initial.settings,publicationDays:35},reason:'隔离核对新发布按配置计算有效期'});
  assert.equal(duration.status,200);
  const originalTrust=repo.trustOptions;
  repo.configureTrust({enabled:false});
  try{
   const result=await repo.createPublication(user,{...submitted,clientKey:'settings_expiry_fixture'});
   assert.equal(Math.round((+result.expires_at-(+result.created_at))/86400000),35);
   assert.equal((await repo.createPublication(user,{...submitted,clientKey:'settings_expiry_fixture'})).id,result.id);
  }finally{repo.configureTrust(originalTrust);}


 });
