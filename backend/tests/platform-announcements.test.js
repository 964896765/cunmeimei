'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const dsn=process.env.PG_TEST_DATABASE_URL;
const endpoint='/admin/api/platform/announcements';
const inbox='/api/v1/me/notifications';

test('platform announcements preview a stable audience and write privately to the real inboxes',
 {skip:!dsn&&'isolated PostgreSQL required'},async t=>{
  require('../src/test-database-guard').assertIsolatedDatabase(dsn);
  const {Pool}=require('pg'),schema='announcements_'+crypto.randomBytes(6).toString('hex');
  const control=new Pool({connectionString:dsn});
  await control.query('CREATE SCHEMA '+schema);
  const options='-c search_path='+schema,pool=new Pool({connectionString:dsn,options});
  const repo=require('../src/pg-repository').createPgRepository(dsn,{options});
  const app=require('../src/server').createApp({repo,areas:['襄城区'],production:true,personalAdminAccounts:true});
  t.after(async()=>{
   app.closeAllConnections();
   if(app.listening)await new Promise(resolve=>app.close(resolve));
   await Promise.all([repo.close(),pool.end()]);
   await control.query('DROP SCHEMA '+schema+' CASCADE');
   await control.end();
  });
  await require('../src/schema-migrations').applyMigrations(pool);
  const password=crypto.randomBytes(24).toString('hex');
  const author=await repo.adminDirectory.bootstrap({username:'notice-root',displayName:'发布管理员',password});
  for(const [username,role]of [['notice-viewer','verifier'],['notice-root-two','superadmin']])
   await repo.adminDirectory.create({username,displayName:username,role,password,grants:[]},author);
  const accounts=(await pool.query("SELECT id,username FROM admin_accounts WHERE active")).rows;
  const wechat=async subject=>repo.upsertIdentity('wechat_miniapp',subject);
  const merchant=await wechat('notice-merchant'),reader=await wechat('notice-reader');
  const sandbox=await repo.upsertIdentity('dev_local','notice-local-only');
  const blocked=await wechat('notice-suspended');
  await pool.query("UPDATE app_users SET status='blocked' WHERE id=$1",[blocked]);
  const application=(await pool.query(`INSERT INTO merchant_applications(user_id,name,category,district,status)
   VALUES($1,'隔离认证门店','service','襄城区','approved') RETURNING id`,[merchant])).rows[0].id;
  const store=(await pool.query(`INSERT INTO verified_merchants(application_id,name,category,district)
   VALUES($1,'隔离认证门店','service','襄城区') RETURNING id`,[application])).rows[0].id;
  await pool.query("INSERT INTO merchant_members(merchant_id,user_id,role) VALUES($1,$2,'owner')", [store,merchant]);
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+app.address().port;
  async function request(route,{session,token,status=200,input,csrf=true}={}){
   const response=await fetch(origin+route,{method:input===undefined?'GET':'POST',headers:{
    'Content-Type':'application/json',...(session?{Cookie:session.cookie}:{}),
    ...(session&&csrf?{'X-CSRF-Token':session.csrf}:{}),...(token?{Authorization:'Bearer '+token}:{})},
    body:input===undefined?undefined:JSON.stringify(input)});
   const data=await response.json();
   assert.equal(response.status,status,route+' '+(data.error||''));
   return {...data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  const login=username=>request('/admin/api/login',{input:{username,password}});
  const admin=await login('notice-root'),viewer=await login('notice-viewer'),otherAdmin=await login('notice-root-two');
  async function loginUser(id){
   const token=crypto.randomBytes(32).toString('base64url'),hash=crypto.createHash('sha256').update(token).digest('hex');
   await repo.newSession(id,hash,new Date(Date.now()+3600000).toISOString());
   return token;
  }
  const announcements=async token=>(await request(inbox,{token})).items.filter(item=>item.targetKind==='announcement');
  const ownerToken=await loginUser(merchant),readerToken=await loginUser(reader),devToken=await loginUser(sandbox);
  const content={title:'小程序服务时间调整',body:'请在站内服务页面查询最新安排。',audience:'merchants'};
  const preview=(input=content,status=201)=>request(endpoint+'/preview',{session:admin,input,status});
  const publish=(id,{status=200,session=admin,input={confirmed:true}}={})=>
   request(endpoint+'/'+id+'/publish',{session,input,status});
  await request(endpoint,{status:401});
  await request(endpoint,{session:viewer,status:403});
  await request(endpoint+'/preview',{session:viewer,input:content,status:403});
  await request(endpoint+'/preview',{session:admin,input:content,status:403,csrf:false});
  assert.equal((await preview({...content,title:'联系电话 13800000000'},400)).error,'ANNOUNCEMENT_PRIVATE_DATA');

  const draft=await preview();
  assert.equal(draft.count,1);
  assert.equal((await request(endpoint,{session:admin})).items.length,0);
  assert.equal((await announcements(ownerToken)).length,0);
  await publish(draft.id,{session:otherAdmin,status:404});
  await publish(draft.id,{input:{confirmed:false},status:400});
  const results=await Promise.all([publish(draft.id),publish(draft.id)]);
  assert.ok(results.every(item=>item.count===1));
  assert.equal(results.filter(item=>item.replayed).length,1);
  const ownerNotices=await announcements(ownerToken);
  assert.equal(ownerNotices.length,1);
  assert.equal(ownerNotices[0].targetKind,'announcement');
  assert.equal(ownerNotices[0].body,content.body);
  assert.equal((await announcements(readerToken)).length,0);
  await request(inbox+'/read',{token:readerToken,input:{id:ownerNotices[0].id}});
  assert.equal((await request(endpoint,{session:admin})).items[0].read,0);
  await request(inbox+'/read',{token:ownerToken,input:{id:ownerNotices[0].id}});
  assert.equal((await request(endpoint,{session:admin})).items[0].read,1);

  const changed=await preview({...content,audience:'users'});
  assert.equal(changed.count,2);
  await pool.query("UPDATE app_users SET status=CASE WHEN id=$1 THEN 'blocked' ELSE 'active' END WHERE id=ANY($2::uuid[])",
   [reader,[reader,blocked]]);
  assert.equal((await publish(changed.id,{status:409})).error,'ANNOUNCEMENT_AUDIENCE_CHANGED');
  await pool.query("UPDATE app_users SET status='active' WHERE id=$1",[reader]);
  const publicDraft=await preview({...content,audience:'users'});
  assert.equal(publicDraft.count,3);
  await publish(publicDraft.id);
  assert.equal((await announcements(devToken)).length,0);
  assert.equal((await announcements(readerToken))[0].targetId,publicDraft.id);

  const expired=await preview();
  await pool.query("UPDATE platform_announcements SET created_at=now()-interval '16 minutes' WHERE id=$1",[expired.id]);
  assert.equal((await publish(expired.id,{status:409})).error,'ANNOUNCEMENT_PREVIEW_EXPIRED');
  const internal=await preview({...content,audience:'admins'});
  assert.equal(internal.count,accounts.length);
  await publish(internal.id);
  const notices=await request('/admin/api/notifications',{session:viewer});
  const notice=notices.items.find(row=>row.targetId===internal.id);
  assert.equal(notice.body,content.body);
  await request('/admin/api/notifications/'+notice.id+'/read',{session:otherAdmin,input:{},status:404});
  await request('/admin/api/notifications/'+notice.id+'/read',{session:viewer,input:{}});
  const history=await request(endpoint,{session:admin});
  assert.equal(history.items.length,3);
  assert.equal(history.items.find(item=>item.id===internal.id).read,1);
  assert.equal(history.items[0].author,'发布管理员');
  const filtered=await request(endpoint+'?'+new URLSearchParams({audience:'admins',q:'时间调整'}),{session:admin});
  assert.deepEqual(filtered.items.map(item=>item.id),[internal.id]);
  assert.equal((await request(endpoint+'?q=%25',{session:admin})).items.length,0);
  await request(endpoint+'?audience=unknown',{session:admin,status:400});
  const audit=await pool.query("SELECT admin_account_id FROM admin_audit_events WHERE action='announcement_published'");
  assert.equal(audit.rows.length,3);
  assert.ok(audit.rows.every(row=>row.admin_account_id===author.id));
  assert.equal((await pool.query('SELECT count(*)::int n FROM wechat_notice_deliveries')).rows[0].n,0);
 });
