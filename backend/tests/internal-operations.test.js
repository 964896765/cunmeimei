'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const dsn=process.env.PG_TEST_DATABASE_URL;

test('internal alert lifecycle and bounded maintenance queue use real PostgreSQL',
 {skip:!dsn&&'isolated PostgreSQL required'},async t=>{
 require('../src/test-database-guard').assertIsolatedDatabase(dsn);
 const {Pool}=require('pg'),schema='system_ops_'+randomBytes(6).toString('hex');
 const control=new Pool({connectionString:dsn});
 await control.query('CREATE SCHEMA '+schema);
 const options='-c search_path='+schema,pool=new Pool({connectionString:dsn,options});
 const repo=require('../src/pg-repository').createPgRepository(dsn,{options});
 let workerReady=false;
 const app=require('../src/server').createApp({repo,areas:['襄城区'],personalAdminAccounts:true,systemWorkerStatus:()=>workerReady});
 t.after(async()=>{
  if(app.listening){app.closeAllConnections();await new Promise(resolve=>app.close(resolve));}
  await Promise.all([repo.close(),pool.end()]);
  await control.query('DROP SCHEMA '+schema+' CASCADE');
  await control.end();
 });
 await require('../src/schema-migrations').applyMigrations(pool);
 const password=randomBytes(24).toString('hex'),reason='隔离验收核对触发条件与业务结果';
 const root=await repo.adminDirectory.bootstrap({username:'qa-admin',displayName:'隔离系统管理员',password});
 const staff=await repo.adminDirectory.create({username:'qa-system',displayName:'系统值班人员',role:'operator',password,grants:['system']},root);
 await repo.adminDirectory.create({username:'qa-verifier',displayName:'资质核验员',role:'verifier',password,grants:[]},root);
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 async function request(path,auth={},input){
  const response=await fetch('http://127.0.0.1:'+app.address().port+path,
   {method:input===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...auth},body:JSON.stringify(input)});
  return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
 }
 async function login(username){
  const result=await request('/admin/api/login',{}, {username,password});
  assert.equal(result.status,200);
  return {Cookie:result.cookie,'X-CSRF-Token':result.body.csrf};
 }
 const admin=await login('qa-admin'),operator=await login('qa-system'),verifier=await login('qa-verifier');
 const alerts='/admin/api/system/alerts',inbox='/admin/api/notifications',operations='/admin/api/system/requests';
 const queue=require('../src/system-operation-queue');
 await t.test('one source reaches homepage and inbox with authenticated state transitions',async()=>{
  const {rows:[seed]}=await pool.query("INSERT INTO operational_alerts(job_name,code) VALUES('points_reconciliation','POINTS_RECONCILIATION_FAILED') RETURNING id,revision");
  const path=alerts+'/'+seed.id;
  assert.equal((await request(alerts,verifier)).status,403);
  assert.equal((await request(path,verifier)).status,403);
  await pool.query('UPDATE operational_alerts SET updated_at=now() WHERE id=$1',[seed.id]);
  const state=(await request('/admin/api/system/status',admin)).body;
  assert.equal(state.alertSummary.open,1);
  assert.equal(state.alertSummary.critical,1);
  assert.equal(state.businessMetrics.pendingReview,0);
  assert.ok(Number.isInteger(state.databaseMetrics.slowActive));
  assert.equal((await request('/admin/api/workbench?kind=operations',operator)).body.total,0);
  for(const actor of [admin,operator]){
   const box=(await request(inbox,actor)).body;
   assert.equal(box.items.length,1);
   assert.equal(box.items[0].targetId,seed.id);
   assert.equal(box.items[0].event,'system_alert_opened');
  }
  assert.equal((await request(inbox,verifier)).body.unread,0);
  const act=(actor,action,revision)=>request(path,actor,{action,revision,reason});
  assert.equal((await act(verifier,'acknowledge',seed.revision)).status,403);
  assert.equal((await act({Cookie:admin.Cookie},'acknowledge',seed.revision)).status,403);
  assert.equal((await act(admin,'archive',seed.revision)).status,409);
  const races=await Promise.all([act(admin,'acknowledge',seed.revision),act(operator,'acknowledge',seed.revision)]);
  assert.deepEqual(races.map(x=>x.status).sort(),[200,409]);
  const claim=await act(operator,'claim',seed.revision+1);
  assert.equal(claim.body.item.assignedTo,staff.id);
  assert.equal((await act(operator,'process',seed.revision+2)).status,200);
  const opened=(await request(path,admin)).body;
  assert.deepEqual(opened.events.map(x=>x.event),['processing','assigned','acknowledged','opened']);
  await pool.query("UPDATE operational_alerts SET status='resolved',updated_at=clock_timestamp() WHERE id=$1",[seed.id]);
  const restored=(await request(path,admin)).body.item;
  assert.equal(restored.status,'resolved');
  assert.equal((await act(admin,'archive',restored.revision)).status,409);
  assert.equal((await act(admin,'review',restored.revision)).status,200);
  assert.equal((await act(admin,'archive',restored.revision+1)).status,200);
  const archived=(await request(alerts+'?status=archived',admin)).body.items;
  assert.equal(archived[0].id,seed.id);
  await pool.query("UPDATE operational_alerts SET status='pending',updated_at=clock_timestamp() WHERE id=$1",[seed.id]);
  const reopened=(await request(path,admin)).body;
  assert.equal(reopened.item.occurrence,2);
  assert.equal(reopened.item.assignedTo,null);
  assert.equal(reopened.item.acknowledgedAt,null);
  assert.equal(reopened.events[0].event,'opened');
  const box=(await request(inbox,operator)).body.items;
  assert.deepEqual(box.map(x=>x.event),['system_alert_opened','system_alert_recovered','system_alert_opened']);
  assert.equal((await request(inbox+'/'+box[0].id+'/read',admin,{})).status,404);
  assert.equal((await request(inbox+'/'+box[0].id+'/read',operator,{})).status,200);
 });
 await t.test('maintenance requests require a worker and superadmin, and report only actual results',async()=>{
  const input={action:'verify_backup',reason,confirmed:true};
  assert.equal((await request(operations,admin,input)).status,503);
  workerReady=true;
  assert.equal((await request(operations,operator,input)).status,403);
  assert.equal((await request(operations,admin,{...input,action:'other'})).status,400);
  assert.equal((await request(operations,admin,{...input,confirmed:false})).status,400);
  const responses=await Promise.all([request(operations,admin,input),request(operations,admin,input)]);
  assert.deepEqual(responses.map(x=>x.status).sort(),[202,409]);
  const task=await queue.claim(pool);
  assert.equal(task.action,'verify_backup');
  assert.equal(await queue.finish(pool,task.id,false),true);
  assert.equal(await queue.finish(pool,task.id,true),false);
  const records=(await request(operations,operator)).body;
  assert.equal(records.items[0].status,'failed');
  assert.equal(records.items[0].resultCode,'OPERATION_FAILED');
  assert.ok((await request(alerts,operator)).body.items.some(x=>x.job==='backup_integrity'));
  await request(operations,admin,input);
  const retry=await queue.claim(pool);
  assert.equal(await queue.finish(pool,retry.id,true),true);
  assert.ok((await request(alerts+'?status=resolved',operator)).body.items.some(x=>x.job==='backup_integrity'));
  await request(operations,admin,{...input,action:'snapshot'});
  const interrupted=await queue.claim(pool);
  assert.ok(interrupted);
  assert.equal(await queue.claim(pool),undefined);
  assert.equal((await request(operations,operator)).body.items[0].resultCode,'WORKER_INTERRUPTED');
  await queue.observe(pool,'ready',true);
  const check=(await request(alerts+'?status=resolved',operator)).body.items.find(x=>x.job==='backend_process');
  assert.ok(check);
  assert.deepEqual((await request(alerts+'/'+check.id,admin)).body.events.map(x=>x.event),['recovered','opened']);
 });
 await t.test('only the selected failed maintenance task is retried and audited',async()=>{
  let visits=0,jobs=0;
  repo.purgeVisits=async()=>{visits++;return {processed:1};};
  repo.processContributionRewards=async()=>{jobs++;return {processed:1};};
  await pool.query("INSERT INTO maintenance_jobs(name,failures) VALUES('expired_visits',1)");
  const retry='/admin/api/operations/run';
  assert.equal((await request(retry,verifier,{job:'expired_visits',reason})).status,403);
  assert.equal((await request(retry,operator,{job:'arbitrary',reason})).status,400);
  assert.equal((await request(retry,operator,{job:'expired_visits',reason})).body.processed,1);
  assert.equal((await request(retry,operator,{job:'expired_visits',reason})).status,409);
  assert.equal(visits,1);
  assert.equal(jobs,0);
  assert.equal((await pool.query("SELECT count(*)::int n FROM admin_audit_events WHERE action='system_task_retry'")).rows[0].n,1);
 });
});
