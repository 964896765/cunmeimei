'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const dsn=process.env.PG_TEST_DATABASE_URL;

test('review dialogs complete form and cancellation actions even before the native close event',async()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 function element(tag){
  return {tag,children:[],events:{},append(...children){this.children.push(...children);},
   addEventListener(type,handler){this.events[type]=handler;},setAttribute(){},focus(){},
   showModal(){this.open=true;},close(value){this.open=false;this.returnValue=value;},
   remove(){this.removed=true;}};
 }
 const active=element('body'),context=vm.createContext({csrf:'current',document:{body:active,createElement:element}});
 vm.runInContext(fs.readFileSync(require.resolve('../admin/review-dialog.js'),'utf8'),context);
 const reason=vm.runInContext("adminPrompt('填写原因')",context);
 await Promise.resolve();
 const first=active.children[0],form=first.children[0];
 form.children.find(node=>node.tag==='textarea').value='已核对原单';
 form.events.submit({preventDefault(){}});
 assert.equal(await reason,'已核对原单');
 assert.equal(first.removed,true);
 const confirmation=vm.runInContext("adminConfirm('确认处理')",context);
 await new Promise(resolve=>setImmediate(resolve));
 const second=active.children[1];
 first.events.close();
 second.events.cancel({preventDefault(){}});
 assert.equal(await confirmation,false);
 assert.equal(second.removed,true);
});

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
    ...(auth.token?{Authorization:'Bearer '+auth.token}:{}),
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
  const phoneFilter='/admin/api/trust?section=users&limit=10&phone=';
  assert.deepEqual((await request(phoneFilter+'unverified',operator)).body.users.map(x=>x.id),[user]);
  assert.deepEqual((await request(phoneFilter+'verified',operator)).body.users,[]);
  assert.equal((await request(phoneFilter+'unknown',operator)).status,400);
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
  assert.deepEqual(stats.body.regional,[{district:'襄城区',total:4}]);
  assert.equal(Object.values(stats.body.catalogBreakdown).reduce((sum,count)=>sum+count,0),418);
  const quarter=await request('/admin/api/analytics?days=90&district=樊城区',operator);
  assert.equal(quarter.status,200);
  assert.equal(quarter.body.daily.length,90);
  assert.deepEqual(quarter.body.regional,[]);
  const overview='/admin/api/workspace/';
  for(const domain of ['users','merchants','content','community','services','charity','memorial','business','governance']){
   const response=await request(overview+domain,admin);
   assert.equal(response.status,200,domain+': '+JSON.stringify(response.body));
   assert.equal(Object.keys(response.body.daily).length,30);
  }
  const merchantOverview=await request(overview+'merchants',verifier);
  assert.equal(merchantOverview.status,200);
  assert.ok(merchantOverview.body.counts.some(item=>item.kind==='intake'&&item.status==='approved'&&item.total===1));
  const scope=await request(overview+'users',verifier);
  assert.ok(scope.body.counts.every(x=>!['risk','closure'].includes(x.kind)));
  assert.equal((await request(overview+'charity',operator)).status,403);
  assert.equal((await request(overview+'content',verifier)).status,403);
  const mapOverview=await request('/admin/api/map-locations/overview',operator);
  assert.equal(mapOverview.status,200,JSON.stringify(mapOverview.body));
  assert.equal(mapOverview.body.visible,0);
  assert.ok(mapOverview.body.awaiting>=1);
  assert.equal((await request('/admin/api/map-locations/overview',verifier)).status,403);
  await pool.query(`INSERT INTO public_map_locations(item_id,kind,city_code,latitude,longitude,precision,approved,verification_note)
   VALUES($1,'merchant','420600',32.04,112.14,'public_business',true,'隔离样本')`,[merchant]);
  const publicMap=(await request('/admin/api/map-locations/overview',operator)).body;
  assert.equal(publicMap.visible,1);
  assert.deepEqual(publicMap.points.map(point=>point.id),[merchant]);
  const mapDirectory='/admin/api/map-locations';
  const pointDetail=(await request(mapDirectory+'/'+merchant,operator)).body;
  assert.equal(pointDetail.city.code,'420600');
  assert.ok(pointDetail.city.districts.some(x=>x.name==='襄城区'));
  const named=new URLSearchParams({q:'隔离门店',kind:'merchant',district:'襄城区'});
  const mapRecords=status=>request(mapDirectory+'?'+named+'&status='+status,operator);
  assert.deepEqual((await mapRecords('published')).body.items.map(x=>x.id),[merchant]);
  assert.equal((await mapRecords('awaiting')).body.items.length,0);
  await pool.query('UPDATE public_map_locations SET approved=false WHERE item_id=$1',[merchant]);
  assert.deepEqual((await request('/admin/api/map-locations/overview',operator)).body.points,[]);
  assert.deepEqual((await mapRecords('withdrawn')).body.items.map(x=>x.id),[merchant]);
  await pool.query("UPDATE verified_merchants SET status='suspended' WHERE id=$1",[merchant]);
  assert.equal((await mapRecords('withdrawn')).body.items.length,0);
  const detached=(await mapRecords('detached')).body.items[0];
  assert.equal(detached.id,merchant);
  assert.equal(detached.title,'隔离门店');
  const detachedDetail=(await request(mapDirectory+'/'+merchant,operator)).body;
  assert.equal(detachedDetail.target,null);
  assert.equal(detachedDetail.source.title,'隔离门店');
  assert.equal((await mapRecords('unsupported')).status,400);
  await pool.query("UPDATE verified_merchants SET status='active' WHERE id=$1",[merchant]);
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
  const historyPath='/admin/api/system/history';
  assert.equal((await request(historyPath,operator)).status,403);
  assert.equal((await request(historyPath+'?hours=999',admin)).status,400);
  assert.equal((await request(historyPath,admin)).body.items.length,0);
  await pool.query("INSERT INTO platform_resource_samples(bucket,sampled_at,cpu_percent) VALUES(now()-interval '8 days',now()-interval '8 days',11)");
  const sample=await repo.recordResourceSample({cpuPercent:20,memoryPercent:60,storage:{filesystemPercent:null}});
  assert.equal(sample.sampled,true);
  const samples=await request(historyPath+'?hours=168',admin);
  assert.deepEqual(samples.body.items.map(({cpuPercent,memoryPercent,diskPercent})=>[cpuPercent,memoryPercent,diskPercent]),[[20,60,null]]);
  assert.equal((await pool.query('SELECT count(*)::int n FROM platform_resource_samples')).rows[0].n,1);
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


  await t.test('operations cancel only open requests and notify both booking participants exactly once',async()=>{
   await pool.query("UPDATE service_catalog SET status='published' WHERE id=$1",[service]);
   const customer=await repo.upsertIdentity('wechat_miniapp','admin-cancel-customer');
   const createBooking=async (status,holdMinutes)=>{
    const {rows:[row]}=await pool.query(`INSERT INTO booking_requests(user_id,service_id,requested_at,status,hold_expires_at)
     VALUES($1,$2,now()+interval '2 days'+($4::int*interval '1 hour'),$3,now()+$4::int*interval '1 minute') RETURNING id`,
     [customer,service,status,holdMinutes]);
    return row.id;
   };
   const [id,expired,confirmed]=await Promise.all([
    createBooking('pending_confirm',30),createBooking('pending_confirm',-2),createBooking('confirmed',20)
   ]);
   const root='/admin/api/platform/bookings/',target=root+id;
   const reason='已核对门店临时停业，取消尚未确认的预约。',input={reason,confirmed:true};
   assert.equal((await request(target+'/cancel',operator,{reason})).status,400);
   assert.equal((await request(target+'/cancel',verifier,input)).status,403);
   assert.equal((await request(target+'/cancel',{cookie:operator.cookie},input)).status,403);
   assert.equal((await request(root+expired+'/cancel',operator,input)).status,409);
   assert.equal((await request(root+confirmed+'/cancel',operator,input)).status,409);
   const byMerchant=(await request(records+'bookings?q='+encodeURIComponent('隔离门店')+'&status=pending_confirm',operator)).body.items;
   assert.equal(byMerchant.find(item=>item.id===id).metadata.canCancel,true);
   assert.equal(byMerchant.find(item=>item.id===expired).metadata.canCancel,false);
   const races=await Promise.all([request(target+'/cancel',operator,input),request(target+'/cancel',admin,input)]);
   assert.deepEqual(races.map(r=>r.status).sort(),[200,409]);
   const owners=[(await repo.myBookings(customer,null,id))[0],(await repo.myMerchantBookings(user,merchant,null,id))[0]];
   for(const result of owners){
    assert.equal(result.status,'cancelled');
    assert.equal(result.cancellationReason,'platform_canceled');
    assert.equal(result.cancellationNote,reason);
   }
   assert.equal((await repo.myBookings(user,null,id)).length,0);
   assert.equal(await repo.myMerchantBookings(customer,merchant,null,id),null);
   const history=(await request(target+'/history',operator)).body;
   const receipts=history.items.filter(item=>item.title==='平台核查后取消预约');
   assert.deepEqual(receipts.map(x=>x.audience).sort(),['customer','merchant']);
   assert.ok(receipts.every(x=>x.body===reason&&x.readAt===null));
   assert.equal(history.actions[0].action,'booking_platform_canceled');
   assert.equal(history.actions[0].notes,reason);
   assert.equal(history.actions.length,1);
   await repo.readNotification(customer,receipts.find(x=>x.audience==='customer').id);
   const read=(await request(target+'/history',operator)).body.items.filter(item=>item.title==='平台核查后取消预约');
   assert.equal(read.filter(item=>item.readAt).length,1);
   const {rows:[available]}=await pool.query("SELECT NOT EXISTS(SELECT 1 FROM booking_requests b JOIN booking_requests original ON original.id=$1 WHERE b.service_id=original.service_id AND b.requested_at=original.requested_at AND b.status IN ('pending_confirm','confirmed')) AS free",[id]);
   assert.equal(available.free,true);
  });


  await t.test('account governance tracks the reviewer, scoped appeal, current restriction and a single owner notice',async()=>{
   const {createHash}=require('node:crypto');
   async function loginFixture(key){
    const uid=await repo.upsertIdentity('wechat_miniapp',key);
    const token=randomBytes(32).toString('base64url');
    await repo.newSession(uid,createHash('sha256').update(token).digest('hex'),new Date(Date.now()+3600000).toISOString());
    return {uid,token};
   }
   const member=await loginFixture('governance-member'),other=await loginFixture('governance-other');
   const archive='/admin/api/trust/users/'+member.uid,otherArchive='/admin/api/trust/users/'+other.uid;
   const governance=archive+'/governance',own='/api/v1/me/trust/appeals';
   assert.equal((await request(governance)).status,401);
   assert.equal((await request(governance,verifier)).status,403);
   const input={level:'severe',confirmed:true,restrictPublish:true,restrictContact:true,
    until:new Date(Date.now()+86400000).toISOString(),reason:'已人工核实账号使用异常，需要暂时限制发布和联系。'};
   async function restrict(){
    const revision=(await request(archive,operator)).body.item.revision||0;
    assert.equal((await request(archive+'/risk',operator,{...input,revision})).status,200);
    const result=await request(governance+'?limit=1',operator);
    assert.equal(result.status,200);
    assert.equal(result.body.items[0].actor,'qa-operator');
    assert.equal(result.body.items[0].reason,input.reason);
    return result.body;
   }
   const first=(await restrict()).items[0],next=await restrict();
   assert.notEqual(next.items[0].id,first.id);
   const riskPath='/api/v1/me/trust/actions/'+first.id;
   assert.equal((await request(riskPath,other)).status,404);
   const actionDetail=(await request(riskPath,member)).body.item;
   assert.equal(actionDetail.active,false);
   assert.equal(actionDetail.currentRestriction.publish,true);
   assert.equal(actionDetail.effect.restrictPublish,true);
   const riskNotice=(await request('/api/v1/me/notifications',member)).body.items.find(x=>x.targetKind==='trust-action'&&x.targetId===first.id);
   assert.ok(riskNotice);
   const delivered=(await request('/admin/api/platform/messages/receipts?q='+first.id,admin)).body.items;
   assert.deepEqual(delivered.find(item=>item.id===riskNotice.id).record,{type:'trust-action',id:first.id,userId:member.uid});
   assert.deepEqual((await request(governance+'?limit=1&cursor='+next.nextCursor,operator)).body.items.map(x=>x.id),[first.id]);
   await pool.query('UPDATE trust_actions SET reason=$2 WHERE id=$1',[first.id,'历史处置记录包含回访号码 13900000001']);
   const submitted=await request(own,member,{actionId:first.id,reason:'申请复核旧处置，已补充情况说明。'});
   assert.equal(submitted.status,201);
   const id=submitted.body.appeal.id,detail='?view=appeals&appealId='+id;
   const review='/admin/api/trust/appeals/'+id;
   assert.equal((await request(otherArchive+'/governance'+detail,operator)).status,404);
   assert.equal((await request(own+'/'+id,other)).status,404);
   const pending=(await request(governance+'?view=appeals&status=pending',operator)).body.items[0];
   assert.equal(pending.actionId,first.id);
   assert.match(pending.originalReason,/联系方式已保护/);
   assert.equal((await request(own,member,{actionId:first.id,reason:'已更正旧处置申诉的情况及人工复核事项。'})).body.appeal.id,id);
   const decision={status:'accepted',response:'已复核原处置，支持该项申诉。',revision:pending.revision};
   assert.equal((await request(review,operator,decision)).status,409);
   decision.revision=(await request(governance+detail,operator)).body.item.revision;
   assert.equal((await request(review,verifier,decision)).status,403);
   const results=await Promise.all([request(review,operator,decision),request(review,operator,decision)]);
   assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
   const result=(await request(governance+detail,operator)).body.item;
   assert.equal(result.reviewer,'qa-operator');
   assert.equal(result.effect,'different_action');
   assert.ok(result.reviewedAt);
   assert.equal((await request(governance+'?view=appeals&status=pending',operator)).body.items.length,0);
   assert.equal((await request(own+'/'+id,member)).body.item.response,decision.response);
   assert.equal((await request(own+'/'+id,member)).body.item.effect,'different_action');
   assert.equal((await request('/api/v1/me/trust',member)).body.restriction.publish,true);
   const notices=(await request('/api/v1/me/notifications',member)).body.items.filter(x=>x.targetKind==='trust-appeal');
   assert.deepEqual(notices.map(x=>x.targetId),[id]);
   assert.equal((await request('/api/v1/me/notifications',other)).body.items.length,0);
   await pool.query("UPDATE account_trust SET risk_until=now()-interval '1 minute' WHERE user_id=$1",[member.uid]);
   const expired=(await request(archive,operator)).body.item;
   assert.equal(expired.riskLevel,'normal');
   assert.equal(expired.restrictPublish,false);
   await pool.query("UPDATE app_users SET status='closed' WHERE id=$1",[member.uid]);
   assert.equal((await request(archive+'/risk',operator,{...input,revision:expired.revision})).status,409);
   assert.equal((await request(governance+detail,operator)).body.item.status,'accepted');
  });
  await t.test('message diagnostics correlate receipts while keeping business and provider fields permission-scoped',async()=>{
   const systemUser=await repo.adminDirectory.create({username:'qa-system',displayName:'仅系统值班',
    role:'verifier',password,grants:['system']},root);
   assert.ok(systemUser);
   const system=await login('qa-system');
   const ledger='/admin/api/platform/messages/receipts';
   const time=new Date().toISOString();
   const inserted=(await pool.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id,created_at)
    VALUES($1,'测试通知标题','只能由本人读取的内容','booking',$2,$3),
    ($1,'仅结果状态','另一条回执正文','merchant-booking-record',$2,$3) RETURNING id,target_kind`,[user,booking,time])).rows;
   const customer=inserted.find(x=>x.target_kind==='booking').id,merchant=inserted.find(x=>x.target_kind==='merchant-booking-record').id;
   await pool.query(`INSERT INTO wechat_notice_deliveries(notification_id,topic,state,provider_code,claimed_at,finished_at,retry_count)
    VALUES($1,'booking','rejected',43101,$2,$2,1)`,[customer,time]);
   await repo.readNotification(user,merchant);

   assert.equal((await request(ledger)).status,401);
   assert.equal((await request(ledger,operator)).status,403);
   assert.equal((await request(ledger,verifier)).status,403);
   assert.equal((await request(ledger+'?read=all',admin)).status,400);
   assert.equal((await request(ledger+'?q=1',admin)).status,400);
   assert.equal((await request(ledger+'?channel=sms&kind=contact',admin)).status,400);
   assert.equal((await request(ledger+'?cursor=invalid',admin)).status,400);

   const rejected=(await request(ledger+'?q='+booking+'&state=rejected&read=unread',admin)).body.items;
   assert.deepEqual(rejected.map(x=>x.id),[customer]);
   assert.deepEqual(rejected[0].record,{type:'booking',id:booking});
   assert.equal(rejected[0].providerCode,43101);
   assert.equal(rejected[0].retryCount,1);
   assert.ok(rejected[0].finishedAt);
   for(const key of ['body','title','userId','targetId','openid','templateId'])assert.ok(!Object.hasOwn(rejected[0],key));
   const local=(await request(ledger+'?q='+booking+'&read=read&state=unattempted',admin)).body.items;
   assert.deepEqual(local.map(x=>x.id),[merchant]);
   assert.equal(local[0].wechatState,null);
   const first=(await request(ledger+'?q='+booking+'&limit=1',admin)).body;
   const second=(await request(ledger+'?q='+booking+'&limit=1&cursor='+first.nextCursor,admin)).body;
   assert.notEqual(first.items[0].id,second.items[0].id);
   assert.ok([first.items[0].id,second.items[0].id].includes(customer));
   const {rows:[publicationNotice]}=await pool.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
    VALUES($1,'测试审核回执','测试审核结果','publication-record',$2) RETURNING id`,[user,post]);
   const linked=(await request(ledger+'?q='+post+'&kind=publication-record',admin)).body.items.find(x=>x.id===publicationNotice.id);
   assert.deepEqual(linked.record,{type:'publication',id:post});
   const scoped=(await request(ledger+'?q='+customer,system)).body.items;
   assert.equal(scoped.length,1);
   assert.equal(scoped[0].record,null);
   assert.equal((await request(ledger+'?q='+booking,system)).body.items.length,0);

   await pool.query(`INSERT INTO sms_challenges(id,purpose,phone_digest,device_digest,network_digest,account_digest,session_digest,state,attempts)
    VALUES(gen_random_uuid(),'signin','hidden-a','hidden-b','hidden-c','hidden-d','hidden-e','failed',2)`);
   const sms=(await request(ledger+'?channel=sms&kind=signin&state=failed',system)).body.items;
   assert.equal(sms.length,1);
   assert.equal(sms[0].attempts,2);
   assert.deepEqual(Object.keys(sms[0]).sort(),['attempts','createdAt','expiresAt','purpose','state']);
  });
  await t.test('dispute records stay consistent with original bookings and track the individual operator and both receipts',async()=>{
   const {createHash}=require('node:crypto');
   async function userAuth(uid){
    const token=randomBytes(32).toString('base64url');
    await repo.newSession(uid,createHash('sha256').update(token).digest('hex'),new Date(Date.now()+3600000).toISOString());
    return {token};
   }
   const customer=await repo.upsertIdentity('wechat_miniapp','case-dispute-customer');
   const outsider=await repo.upsertIdentity('wechat_miniapp','case-dispute-outsider');
   const [buyer,owner,other]=await Promise.all([userAuth(customer),userAuth(user),userAuth(outsider)]);
   const original=(await pool.query(`INSERT INTO booking_requests(user_id,service_id,requested_at,status)
    VALUES($1,$2,now()+interval '3 days','completed') RETURNING id`,[customer,service])).rows[0].id;
   const create=await request('/api/v1/business/cases',buyer,{sourceKind:'booking',sourceId:original,
    agreed:true,clientKey:'case_create_'+randomBytes(12).toString('hex')});
   assert.equal(create.status,201);
   const id=create.body.item.id,own='/api/v1/business/cases/'+id,route='/admin/api/business/cases/'+id;
   const dispute=await request(own,buyer,{action:'dispute',revision:create.body.item.revision,
    body:'请核对原预约完成后的服务处理情况。',clientKey:'dispute_'+randomBytes(12).toString('hex')});
   assert.equal(dispute.status,200);
   assert.equal((await request(own,other)).status,404);
   assert.equal((await request(route,verifier)).status,403);
   const detail=(await request(route,operator)).body.item;
   assert.equal(detail.bookingStatus,'completed');
   assert.deepEqual(detail.allowedOutcomes,['completed']);
   assert.equal(detail.events.find(e=>e.action==='dispute').actorSide,'applicant');
   const directory=(await request(records+'cases?q='+encodeURIComponent('隔离门店')+'&district='+encodeURIComponent('襄城区'),operator)).body.items;
   assert.ok(directory.some(entry=>entry.id===id&&entry.metadata.bookingStatus==='completed'));
   const input={revision:detail.revision,confirmed:true,body:'已核对真实办理记录，说明预约完成后的反馈处理。'};
   const conflict=await request(route,operator,{...input,outcome:'cancelled',clientKey:'bad_'+randomBytes(12).toString('hex')});
   assert.equal(conflict.body.error,'CASE_BOOKING_CHANGED');
   assert.equal((await request(route,operator)).body.item.status,'disputed');
   const valid={...input,outcome:'completed',clientKey:'settle_'+randomBytes(12).toString('hex')};
   const competitors=await Promise.all([request(route,operator,valid),
    request(route,operator,{...valid,clientKey:'compete_'+randomBytes(12).toString('hex')})]);
   assert.deepEqual(competitors.map(x=>x.status).sort(),[200,409]);
   const winner=competitors[0].status===200?valid:null;
   if(winner)assert.equal((await request(route,operator,winner)).body.item.replayed,true);
   const finished=(await request(route,admin)).body.item;
   assert.deepEqual(finished.allowedOutcomes,[]);
   assert.equal(finished.resolution_outcome,finished.bookingStatus);
   const decision=finished.events.filter(e=>e.action==='resolve_dispute');
   assert.deepEqual(decision.map(x=>x.adminName),['qa-operator']);
   const audit=(await pool.query(`SELECT action,admin_account_id FROM admin_audit_events WHERE target_id=$1
    AND action IN ('business_case_read','business_case_resolved')`,[id])).rows;
   assert.equal(audit.filter(x=>x.action==='business_case_resolved'&&x.admin_account_id).length,1);
   assert.ok(audit.some(x=>x.action==='business_case_read'&&x.admin_account_id));
   for(const auth of [buyer,owner]){
    const result=(await request(own,auth)).body.item;
    assert.equal(result.resolution,input.body);
    assert.equal(result.bookingStatus,'completed');
    assert.ok(result.events.every(x=>!Object.hasOwn(x,'adminName')));
    const notices=(await request('/api/v1/me/notifications',auth)).body.items;
    assert.equal(notices.filter(x=>x.targetId===id&&x.title==='业务争议已有处理结果').length,1);
   }
   assert.deepEqual(finished.receipts.map(r=>r.recipientSide).sort(),['applicant','owner']);
   const read=finished.receipts.find(r=>r.recipientSide==='applicant');
   await repo.readNotification(customer,read.id);
   const linked=(await request('/admin/api/platform/messages/receipts?q='+read.id,admin)).body.items;
   assert.deepEqual(linked[0].record,{type:'businesscase',id});
   assert.ok(linked[0].readAt);
  });
 });
