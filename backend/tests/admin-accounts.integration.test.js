'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { assertIsolatedDatabase } = require('../src/test-database-guard');

const dsn = process.env.PG_TEST_DATABASE_URL;

test('personal administration and offline merchant review use PostgreSQL, role grants and individual audit records',
  {skip:!dsn && 'PG_TEST_DATABASE_URL not configured'}, async t => {
  assertIsolatedDatabase(dsn);
  const {Pool} = require('pg');
  const schema = 'admin_accounts_it_' + crypto.randomBytes(6).toString('hex');
  const control = new Pool({connectionString:dsn,max:2});
  t.after(async () => { try { await control.query(`DROP SCHEMA "${schema}" CASCADE`); } finally { await control.end(); } });
  await control.query(`CREATE SCHEMA "${schema}"`);
  const options = '-c search_path=' + schema;
  const pool = new Pool({connectionString:dsn,options,max:4});
  const repo = require('../src/pg-repository').createPgRepository(dsn,{options});
  const app = require('../src/server').createApp({repo,areas:['中心街道'],production:true});
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    await Promise.all([repo.close(),pool.end()]);
  });
  await require('../src/schema-migrations').applyMigrations(pool);
  await repo.seedRegions(['中心街道']);
  const password = 'test-administrator-password';
  const first = await repo.adminDirectory.bootstrap({username:'first-admin',displayName:'测试超级管理员',password});
  await assert.rejects(repo.adminDirectory.bootstrap({username:'backup-admin',displayName:'测试重复初始化',password}),{code:'ADMIN_BOOTSTRAP_CLOSED'});
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  const base = 'http://127.0.0.1:' + app.address().port;

  async function request(route,{method='GET',data,auth}={}) {
    const res = await fetch(base+route,{
      method,body:data===undefined?undefined:JSON.stringify(data),
      headers:{'Content-Type':'application/json',
        ...(auth?.cookie?{Cookie:auth.cookie,'X-CSRF-Token':auth.csrf}:{}),
        ...(auth?.bearer?{Authorization:'Bearer '+auth.bearer}:{})}
    });
    return {status:res.status,data:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};
  }
  async function login(username,role='superadmin') {
    const res = await request('/admin/api/login',{method:'POST',data:{username,role,password}});
    assert.equal(res.status,200);
    return {cookie:res.cookie,csrf:res.data.csrf,role:res.data.role};
  }

  assert.equal((await request('/admin/api/login-mode')).data.personalAccounts,true);
  assert.equal((await request('/admin/api/login',{method:'POST',data:{role:'superadmin',password}})).status,401);
  const administrator = await login('first-admin');
  const create = {username:'field-verifier',displayName:'独立资质核验人',role:'verifier',grants:[],password,currentPassword:password};
  assert.equal((await request('/admin/api/accounts',{method:'POST',auth:administrator,data:{...create,currentPassword:'wrong'}})).status,403);
  assert.equal((await request('/admin/api/accounts',{method:'POST',auth:{...administrator,csrf:''},data:create})).status,403);
  const created = await request('/admin/api/accounts',{method:'POST',auth:administrator,data:create});
  assert.equal(created.status,201);
  const verifierId = created.data.item.id;
  assert.equal(Object.keys(created.data.item).some(key => key.includes('password')),false);
  const verifier = await login('field-verifier');
  assert.equal(verifier.role,'verifier','a client-supplied role cannot elevate an account');
  assert.equal((await request('/admin/api/accounts',{auth:verifier})).status,403);
  assert.equal((await request('/admin/api/catalog',{auth:verifier})).status,200);

  const user = await repo.upsertIdentity('wechat_miniapp','offline-merchant-test-user');
  const merchant = await repo.createMerchant(user,{name:'隔离测试服务商家',category:'维修',district:'中心街道'});
  const action = '/admin/api/merchant-applications/'+merchant.id+'/offline-evidence';
  const sample = {source:'official_registry',registrationCode:'TESTONLY0000000018',licenseHolder:'隔离测试商家主体',
    evidenceReference:'fixture:verified-registration',summary:'已核对测试登记范围和证照有效期',validUntil:new Date(Date.now()+86400000).toISOString(),
    previousEvidenceId:null,verified:true};
  assert.equal((await request('/admin/api/approve-merchant',{method:'POST',auth:verifier,data:{id:merchant.id,manuallyVerified:true,note:sample.summary}})).status,400);
  const record = await request(action,{method:'POST',auth:verifier,data:sample});
  assert.equal(record.status,201);
  const evidenceId = record.data.application.offlineEvidenceId;
  assert.equal((await request(action,{method:'POST',auth:verifier,data:sample})).status,409);
  const decision = {id:merchant.id,evidenceId,manuallyVerified:true,note:'已核对隔离测试的线下核验记录'};
  assert.equal((await request('/admin/api/approve-merchant',{method:'POST',auth:verifier,data:{...decision,evidenceId:crypto.randomUUID()}})).status,409);
  const approved = await request('/admin/api/approve-merchant',{method:'POST',auth:verifier,data:decision});
  assert.equal(approved.status,200);
  const merchantId = approved.data.merchant.id;
  assert.equal((await repo.myManagedMerchants(user))[0].id,merchantId);
  const historicalUser = await repo.upsertIdentity('wechat_miniapp','historical-merchant-manager');
  await pool.query("INSERT INTO merchant_members(merchant_id,user_id,role) VALUES($1,$2,'manager')",[merchantId,historicalUser]);
  assert.deepEqual(await repo.myManagedMerchants(historicalUser),[]);
  assert.equal(await repo.myMerchantServices(historicalUser,merchantId),null);
  assert.equal(await repo.myMerchantBookings(historicalUser,merchantId),null);
  assert.equal(await repo.changeMerchantServiceStatus(historicalUser,merchantId,crypto.randomUUID(),'pause'),null);
  await assert.rejects(pool.query("UPDATE merchant_members SET role='owner' WHERE user_id=$1 AND merchant_id=$2",[historicalUser,merchantId]),{code:'23505'});
  assert.equal((await pool.query('SELECT role,status FROM merchant_members WHERE user_id=$1',[historicalUser])).rows[0].role,'manager');

  const services = await pool.query(`INSERT INTO service_catalog(merchant_id,title,district)
    SELECT $1,'隔离分页服务 '||i,'中心街道' FROM generate_series(1,105) i RETURNING id`,[merchantId]);
  await pool.query(`INSERT INTO booking_requests(user_id,service_id,requested_at,status)
    SELECT $1,id,now(),'completed' FROM service_catalog WHERE merchant_id=$2`,[historicalUser,merchantId]);
  const ownerToken = crypto.randomBytes(32).toString('base64url');
  await repo.newSession(user,crypto.createHash('sha256').update(ownerToken).digest('hex'),new Date(Date.now()+3600000).toISOString());
  for(const resource of ['services','bookings']){
    const root = '/api/v1/merchants/'+merchantId+'/'+resource;
    const auth = {bearer:ownerToken};
    const firstPage = await request(root+'?limit=100',{auth});
    assert.equal(firstPage.status,200);
    assert.equal(firstPage.data.items.length,100);
    assert.equal(firstPage.data.hasMore,true);
    const lastPage = await request(root+'?limit=100&cursor='+encodeURIComponent(firstPage.data.nextCursor),{auth});
    assert.equal(lastPage.status,200);
    assert.equal(lastPage.data.hasMore,false);
    assert.equal(lastPage.data.items.length,5);
    const combined = [...firstPage.data.items,...lastPage.data.items];
    assert.equal(new Set(combined.map(item=>item.id)).size,105);
    assert.equal(new Set(combined.map(item=>item.createdAt)).size,1,'identical timestamp fixture');
    assert.ok(combined.every(item=>!Object.hasOwn(item,'_cursorTime')));
  }
  assert.equal(services.rows.length,105);

  const disabled = {...created.data.item,active:false,currentPassword:password};
  assert.equal((await request('/admin/api/accounts/'+verifierId,{method:'PUT',auth:administrator,data:disabled})).status,200);
  assert.equal((await request('/admin/api/session',{auth:verifier})).status,401);
  assert.equal((await request('/admin/api/accounts/'+verifierId,{method:'PUT',auth:administrator,data:disabled})).status,409);
  const trail = (await pool.query("SELECT action,admin_account_id FROM admin_audit_events WHERE target_id=ANY($1::uuid[])",[[merchant.id,verifierId]])).rows;
  assert.ok(trail.some(event => event.action==='merchant_approved' && event.admin_account_id===verifierId));
  assert.ok(trail.some(event => event.action==='admin_account_disabled' && event.admin_account_id===first.id));
});
