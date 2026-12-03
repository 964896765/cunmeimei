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

  const ownerToken = crypto.randomBytes(32).toString('base64url');
  await repo.newSession(user,crypto.createHash('sha256').update(ownerToken).digest('hex'),new Date(Date.now()+3600000).toISOString());
  const intakeAuth={bearer:ownerToken};
  const own=(await request('/api/v1/me/merchant-application?id='+merchant.id,{auth:intakeAuth})).data.application;
  assert.equal(own.id,merchant.id);
  assert.equal(own.status,'approved');
  assert.ok(own.updatedAt);
  const intakeList=(await request('/api/v1/me/merchant-applications',{auth:intakeAuth})).data.items;
  assert.deepEqual(intakeList.map(item=>item.id),[merchant.id]);
  assert.ok(!Object.hasOwn(intakeList[0],'registrationCode'));
  const intakeNotices=(await request('/api/v1/me/notifications',{auth:intakeAuth})).data.items;
  assert.ok(intakeNotices.some(item=>item.targetKind==='merchant'&&item.targetId===merchant.id&&item.body==='入驻审核通过'));
  const otherToken = crypto.randomBytes(32).toString('base64url');
  await repo.newSession(historicalUser,crypto.createHash('sha256').update(otherToken).digest('hex'),new Date(Date.now()+3600000).toISOString());
  const otherIntake={auth:{bearer:otherToken}};
  assert.equal((await request('/api/v1/me/merchant-application?id='+merchant.id,otherIntake)).status,404);
  assert.deepEqual((await request('/api/v1/me/merchant-applications',otherIntake)).data.items,[]);

  const services = await pool.query(`INSERT INTO service_catalog(merchant_id,title,district)
    SELECT $1,'隔离分页服务 '||i,'中心街道' FROM generate_series(1,105) i RETURNING id`,[merchantId]);
  await pool.query(`INSERT INTO booking_requests(user_id,service_id,requested_at,status)
    SELECT $1,id,now(),'completed' FROM service_catalog WHERE merchant_id=$2`,[historicalUser,merchantId]);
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

  const operator = await request('/admin/api/accounts',{method:'POST',auth:administrator,
    data:{...create,username:'field-operator',displayName:'测试运营',role:'operator'}});
  assert.equal(operator.status,201);
  const operatorAuth = await login('field-operator');
  const intakeRoot='/admin/api/merchant-applications';
  const findIntake=intakeRoot+'?q='+merchant.id+'&status=approved';
  assert.equal((await request(findIntake)).status,401);
  const overview=await request(findIntake,{auth:operatorAuth});
  assert.deepEqual(overview.data.items.map(item=>item.id),[merchant.id]);
  assert.ok(!Object.hasOwn(overview.data.items[0],'registrationCode'));
  const operatorItem=(await request(intakeRoot+'/'+merchant.id,{auth:operatorAuth})).data.item;
  assert.ok(!Object.hasOwn(operatorItem,'evidenceReference'));
  assert.ok(!Object.hasOwn(operatorItem,'validUntil'));
  assert.equal(operatorItem.evidenceRecorded,true);
  const verifierItem=(await request(intakeRoot+'/'+merchant.id,{auth:verifier})).data.item;
  assert.equal(verifierItem.registrationCode,sample.registrationCode);
  assert.equal(verifierItem.merchantActive,true);
  assert.ok(verifierItem.validUntil);
  assert.equal(verifierItem.reply,'');
  assert.ok(verifierItem.timeline.some(event=>event.action==='merchant_approved'));
  assert.equal((await request('/admin/api/map-locations',{auth:verifier})).status,403);
  const pending=await repo.createMerchant(historicalUser,{name:'隔离补充材料验收',category:'维修',district:'中心街道'});
  const task=(await request(intakeRoot+'/'+pending.id,{auth:operatorAuth})).data.item;
  const review=(auth,status,reason,version=task.version)=>request('/admin/api/review',{method:'POST',auth,data:{id:pending.id,target:'merchant',status,reason,version}});
  const missingMerchantVersion=await request('/admin/api/review',{method:'POST',auth:operatorAuth,
   data:{id:pending.id,target:'merchant',status:'needs_documents',reason:'隔离验证缺少原申请版本'}});
  assert.equal(missingMerchantVersion.data.error,'REVIEW_VERSION_REQUIRED');
  assert.equal((await review(verifier,'rejected','核验员不可替代运营退回')).status,403);
  assert.equal((await review(operatorAuth,'needs_documents','请补充登记主体核验材料')).status,200);
  assert.equal((await review(operatorAuth,'rejected','旧版本不可覆盖当前答复')).status,409);
  const updated=(await request(intakeRoot+'/'+pending.id,{auth:operatorAuth})).data.item;
  assert.equal(updated.reply,'请补充登记主体核验材料');
  assert.equal((await review(operatorAuth,'needs_documents','补充答复，请核对登记名称及范围',updated.version)).status,200);
  const notificationRows=await pool.query("SELECT title FROM user_notifications WHERE user_id=$1 AND target_kind='merchant' AND target_id=$2",[historicalUser,pending.id]);
  assert.ok(notificationRows.rows.some(item=>item.title==='商家申请有新答复'));
  const revised=(await request(intakeRoot+'/'+pending.id,{auth:operatorAuth})).data.item;
  assert.equal((await review(operatorAuth,'rejected','本次申请资料不完整',revised.version)).status,200);
  const rejected=(await request(intakeRoot+'?status=rejected&q='+pending.id,{auth:operatorAuth})).data.items;
  assert.deepEqual(rejected.map(item=>item.id),[pending.id]);
  const audit=await pool.query("SELECT admin_account_id FROM admin_audit_events WHERE target_id=$1 AND action='merchant_application_read'",[merchant.id]);
  assert.ok(audit.rows.some(item=>item.admin_account_id===verifierId));
  const publication=(await pool.query(`INSERT INTO publications(user_id,type,title,description,district,status)
   VALUES($1,'used','隔离待审旧版内容','隔离测试仅用于验证拒绝旧版本审核','中心街道','pending') RETURNING id,revision`,[user])).rows[0];
  const publicationReview={id:publication.id,target:'publication',status:'rejected',reason:'隔离核查结果'};
  assert.equal((await request('/admin/api/review',{method:'POST',auth:operatorAuth,data:publicationReview})).data.error,'REVIEW_VERSION_REQUIRED');
  await pool.query('UPDATE publications SET revision=revision+1 WHERE id=$1',[publication.id]);
  assert.equal((await request('/admin/api/review',{method:'POST',auth:operatorAuth,
   data:{...publicationReview,expectedRevision:publication.revision}})).status,409);
  const reviewed=await Promise.all([operatorAuth,administrator].map(auth=>request('/admin/api/review',{method:'POST',auth,
   data:{...publicationReview,expectedRevision:publication.revision+1}})));
  assert.deepEqual(reviewed.map(result=>result.status).sort(),[200,409]);
  const publicationLogs=(await pool.query("SELECT admin_account_id FROM admin_audit_events WHERE target_id=$1 AND action='rejected'",[publication.id])).rows;
  assert.equal(publicationLogs.length,1);
  assert.ok(publicationLogs[0].admin_account_id);
  const consent=require('./helpers/publication-confirmation').acceptedConsent();
  const serviceInput={title:'隔离服务初版',description:'隔离服务核对修改后审核及商家通知',price:'面议',imageIds:[],publicationConsent:consent};
  const submitted=await repo.createMerchantService(user,merchantId,serviceInput);
  const serviceReply='隔离核验需要补充实际服务范围说明';
  function rejectService(auth,expectedRevision){
   return request('/admin/api/review-service',{method:'POST',auth,data:{id:submitted.id,status:'disabled',expectedRevision,response:serviceReply}});
  }
  const serviceTask=async()=>(await request('/admin/api/workbench/service/'+submitted.id,{auth:operatorAuth})).data.detail;
  const older=(await serviceTask()).reviewRevision;
  await repo.editMerchantService(user,merchantId,submitted.id,{...serviceInput,title:'隔离服务新版'});
  assert.equal((await rejectService(operatorAuth)).data.error,'REVIEW_VERSION_REQUIRED');
  assert.equal((await rejectService(operatorAuth,older)).status,409);
  const latest=(await serviceTask()).reviewRevision;
  assert.equal(latest,older+1);
  const rejectedService=await Promise.all([operatorAuth,administrator].map(auth=>rejectService(auth,latest)));
  assert.deepEqual(rejectedService.map(result=>result.status).sort(),[200,409]);
  const exactService='/api/v1/me/merchant-services/'+submitted.id;
  assert.equal((await request(exactService,{auth:{bearer:otherToken}})).status,404);
  const result=await request(exactService,{auth:intakeAuth});
  assert.equal(result.data.service.status,'disabled');
  assert.equal(result.data.service.title,'隔离服务新版');
  assert.equal(result.data.service.reviewResponse,serviceReply);
  const serviceReceipts=(await request('/api/v1/me/notifications',{auth:intakeAuth})).data.items
   .filter(notice=>notice.targetKind==='merchant-service'&&notice.targetId===submitted.id);
  assert.equal(serviceReceipts.length,1);
  const beforeStats=(await request('/admin/api/stats',{auth:administrator})).data;
  const testIdentity=await repo.upsertIdentity('dev_local','only-local-review-fixture');
  const testMerchant=await repo.createMerchant(testIdentity,{name:'不计入运营的本地测试商家',category:'维修',district:'中心街道',isTest:true});
  const testPublication=(await pool.query(`INSERT INTO publications(user_id,type,title,description,district,status,is_test)
   VALUES($1,'used','本地测试隔离','仅验证生产队列不会包含本机数据','中心街道','pending',true) RETURNING id`,[testIdentity])).rows[0];
  const testService=(await pool.query(`INSERT INTO service_catalog(title,description,district,price,status,is_test)
   VALUES('本地测试隔离服务','仅验证生产列表状态隔离','中心街道','面议','pending_review',true) RETURNING id`)).rows[0];
  assert.deepEqual((await request('/admin/api/stats',{auth:administrator})).data,beforeStats);
  const productionQueue=(await request('/admin/api/queue',{auth:administrator})).data;
  for(const [collection,record] of [['merchantApplications',testMerchant],['publications',testPublication],['services',testService]])
   assert.equal(productionQueue[collection].some(item=>item.id===record.id),false);
  assert.equal((await request('/admin/api/workbench/merchant/'+testMerchant.id,{auth:administrator})).status,409);
  assert.equal((await request('/admin/api/workbench/service/'+testService.id,{auth:administrator})).status,409);
  const renewalQueue = '/admin/api/merchant-renewals';
  const renewalRoute = '/admin/api/merchant-applications/'+merchant.id+'/renewal';
  assert.equal((await request(renewalQueue,{auth:operatorAuth})).status,403);
  assert.equal((await request(renewalRoute,{method:'POST',auth:operatorAuth,data:sample})).status,403);
  const due = await request(renewalQueue,{auth:verifier});
  assert.equal(due.status,200);
  assert.equal(due.data.items[0].offlineEvidenceId,evidenceId);

  const [published,pendingReview] = services.rows.map(x=>x.id);
  await pool.query("UPDATE service_catalog SET status='published' WHERE id=$1",[published]);
  await pool.query("UPDATE service_catalog SET status='pending_review' WHERE id=$1",[pendingReview]);
  const customerToken = crypto.randomBytes(32).toString('base64url');
  await repo.newSession(historicalUser,crypto.createHash('sha256').update(customerToken).digest('hex'),new Date(Date.now()+3600000).toISOString());
  const customer = {bearer:customerToken};
  const date = new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const claim = hour=>({serviceId:published,date,time:hour+':00',remark:'隔离续核预约记录'});
  const claimBooking = data=>request('/api/v1/bookings',{method:'POST',auth:customer,data});
  const bookingAction = (id,action)=>request('/api/v1/merchants/'+merchantId+'/bookings/'+id+'/action',{
    method:'POST',auth:{bearer:ownerToken},data:{action}
  });
  const confirmedBooking = await claimBooking(claim('09'));
  const pendingBooking = await claimBooking(claim('10'));
  assert.equal(confirmedBooking.status,201,JSON.stringify(confirmedBooking.data));
  assert.equal(pendingBooking.status,201,JSON.stringify(pendingBooking.data));
  assert.equal((await bookingAction(confirmedBooking.data.booking.id,'confirm')).status,200);
  const storefront = '/api/v1/items/'+merchantId;
  const publicService = '/api/v1/items/'+published;
  const slots = '/api/v1/services/'+published+'/slots?date='+date;
  await repo.setPublicLocation(merchantId,{kind:'merchant',cityCode:'441900',districtCode:'441900003',
    latitude:23.02,longitude:113.75,precision:'approximate',approved:true,verificationNote:'隔离地图坐标测试夹具'});
  const visibleInListings = async expected=>{
    const [feed,map] = await Promise.all([
      repo.listFeed({q:'隔离测试服务商家'}),
      repo.listPublicLocations({cityCode:'441900',west:113.7,east:113.8,south:23,north:23.1,sort:'latest'})
    ]);
    assert.equal(feed.some(x=>x.id===merchantId),expected);
    assert.equal(map.some(x=>x.id===merchantId),expected);
  };
  for(const route of [storefront,publicService,slots])assert.equal((await request(route)).status,200);
  await visibleInListings(true);

  await pool.query("UPDATE merchant_offline_evidence SET valid_until=now()-interval '1 minute' WHERE id=$1",[evidenceId]);
  for(const route of [storefront,publicService,slots])assert.equal((await request(route)).status,404);
  await visibleInListings(false);
  assert.equal((await claimBooking(claim('11'))).status,404);
  assert.equal((await claimBooking({...claim('11'),clientKey:'renewal_test_booking_11'})).status,404);
  assert.equal(await repo.reviewService(pendingReview,'published'),false);
  assert.equal((await repo.myManagedMerchants(user))[0].qualificationCurrent,false);
  assert.equal((await bookingAction(pendingBooking.data.booking.id,'confirm')).data.error,'MERCHANT_RENEWAL_REQUIRED');
  const bookings=await request('/api/v1/merchants/'+merchantId+'/bookings',{auth:{bearer:ownerToken}});
  assert.equal(bookings.status,200);
  const ended=bookings.data.items.find(item=>item.id===pendingBooking.data.booking.id);
  assert.equal(ended.status,'cancelled');
  assert.equal(ended.cancellationReason,'industry_source_unavailable');
  assert.equal((await bookingAction(pendingBooking.data.booking.id,'decline')).data.error,'STALE_BOOKING');
  assert.equal((await bookingAction(confirmedBooking.data.booking.id,'complete')).status,200);
  await assert.rejects(repo.createMerchantService(user,merchantId,{}),{code:'MERCHANT_RENEWAL_REQUIRED'});
  await assert.rejects(repo.editMerchantService(user,merchantId,published,{}),{code:'MERCHANT_RENEWAL_REQUIRED'});

  const renewed = {...sample,evidenceReference:'fixture:renewed-registration',previousEvidenceId:evidenceId,
    validUntil:new Date(Date.now()+45*86400000).toISOString()};
  assert.equal((await request(renewalRoute,{method:'POST',auth:verifier,data:{...renewed,licenseHolder:'未经核验的新经营主体'}})).data.error,'MERCHANT_SUBJECT_CHANGED');
  const concurrentRenewals = await Promise.all([1,2].map(()=>request(renewalRoute,{method:'POST',auth:verifier,data:renewed})));
  assert.deepEqual(concurrentRenewals.map(x=>x.status).sort(),[201,409]);
  const renewedApplication = concurrentRenewals.find(x=>x.status===201).data.application;
  assert.equal(renewedApplication.status,'approved');
  assert.notEqual(renewedApplication.offlineEvidenceId,evidenceId);
  assert.equal((await pool.query('SELECT id FROM merchant_offline_evidence WHERE application_id=$1',[merchant.id])).rows.length,2);
  assert.equal((await request(renewalQueue,{auth:verifier})).data.items.length,0);
  const ownerOriginal='/api/v1/me/merchant-application?id='+merchant.id;
  const original=async()=>(await request(ownerOriginal,{auth:intakeAuth})).data.application;
  assert.deepEqual((await original()).qualification,{status:'current',validUntil:renewed.validUntil,revokedAt:null});
  for(const route of [storefront,publicService,slots])assert.equal((await request(route)).status,200);
  await visibleInListings(true);
  const afterRenewal = await claimBooking({...claim('11'),clientKey:'renewal_test_booking_after'});
  assert.equal(afterRenewal.status,201);

  const revokeRoute = '/admin/api/merchant-applications/'+merchant.id+'/qualification-revocation';
  const restoreRoute = '/admin/api/merchant-applications/'+merchant.id+'/qualification-reinstatement';
  const revocation = {confirmed:true,previousEvidenceId:renewedApplication.offlineEvidenceId,
    note:'隔离撤权测试确认经营主体的证照已被撤销'};
  const revoke = (data,auth=verifier)=>request(revokeRoute,{method:'POST',auth,data});
  assert.equal((await request(renewalQueue+'?scope=all',{auth:verifier})).data.items[0].id,merchant.id);
  assert.equal((await revoke(revocation,operatorAuth)).status,403);
  assert.equal((await revoke({...revocation,confirmed:false})).status,400);
  assert.equal((await revoke({...revocation,previousEvidenceId:evidenceId})).status,409);
  const revokeAttempts = await Promise.all([revoke(revocation),revoke(revocation)]);
  assert.deepEqual(revokeAttempts.map(x=>x.status).sort(),[200,409]);
  const revoked = await request(renewalQueue+'?scope=revoked',{auth:verifier});
  assert.equal(revoked.data.items[0].id,merchant.id);
  assert.ok(revoked.data.items[0].revokedAt);
  assert.equal((await original()).qualification.status,'revoked');
  assert.equal((await request(intakeRoot+'/'+merchant.id,{auth:verifier})).data.item.revokedAt,revoked.data.items[0].revokedAt);
  assert.equal((await request(ownerOriginal,{auth:{bearer:otherToken}})).status,404);
  for(const route of [storefront,publicService,slots])assert.equal((await request(route)).status,404);
  await visibleInListings(false);
  assert.equal((await claimBooking({...claim('12'),clientKey:'revoked_test_booking_12'})).status,404);
  await assert.rejects(pool.query('INSERT INTO booking_requests(user_id,service_id,requested_at) VALUES($1,$2,$3)',
    [historicalUser,published,date+'T12:00:00+08:00']),{code:'P0001',message:'MERCHANT_SUBJECT_UNAVAILABLE'});
  assert.equal((await repo.myManagedMerchants(user))[0].qualificationRevoked,true);
  assert.equal((await bookingAction(afterRenewal.data.booking.id,'confirm')).data.error,'MERCHANT_RENEWAL_REQUIRED');
  assert.equal((await bookingAction(afterRenewal.data.booking.id,'decline')).status,200);

  const restoration = {...renewed,previousEvidenceId:renewedApplication.offlineEvidenceId,
    evidenceReference:'fixture:reinstatement-registration',validUntil:new Date(Date.now()+40*86400000).toISOString()};
  assert.equal((await request(renewalRoute,{method:'POST',auth:verifier,data:restoration})).status,409);
  assert.equal((await request(restoreRoute,{method:'POST',auth:operatorAuth,data:restoration})).status,403);
  assert.equal((await request(restoreRoute,{method:'POST',auth:verifier,data:{...restoration,previousEvidenceId:evidenceId}})).status,409);
  const restored = await request(restoreRoute,{method:'POST',auth:verifier,data:restoration});
  assert.equal(restored.status,201);
  assert.notEqual(restored.data.application.offlineEvidenceId,revocation.previousEvidenceId);
  assert.equal((await request(renewalQueue+'?scope=revoked',{auth:verifier})).data.items.length,0);
  assert.deepEqual((await original()).qualification,{status:'current',validUntil:restoration.validUntil,revokedAt:null});
  const qualificationNotices=(await request('/api/v1/me/notifications',{auth:intakeAuth})).data.items
   .filter(item=>item.targetKind==='merchant'&&item.targetId===merchant.id).map(item=>item.title);
  for(const title of ['商家资质续核完成','商家资质已撤销','商家资质已恢复'])
   assert.equal(qualificationNotices.filter(value=>value===title).length,1);
  assert.equal((await claimBooking({...claim('12'),clientKey:'reinstated_test_booking_12'})).status,201);
  await visibleInListings(true);

  const writer = await pool.connect();
  let competingBooking;
  try{
    await writer.query('BEGIN');
    const {rows:[writerInfo]} = await writer.query('SELECT pg_backend_pid() AS pid');
    await writer.query('UPDATE merchant_applications SET qualification_revoked_at=now() WHERE id=$1',[merchant.id]);
    competingBooking=claimBooking({...claim('13'),clientKey:'revocation_race_booking_13'});
    let waiting=false;
    for(let attempt=0;attempt<60&&!waiting;attempt++){
      const {rows:[activity]}=await pool.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE $1=ANY(pg_blocking_pids(pid)) AND query LIKE 'INSERT INTO booking_requests%') AS waiting`,[writerInfo.pid]);
      waiting=activity.waiting;
      if(!waiting)await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.equal(waiting,true,'new booking must wait for the qualification decision');
    await writer.query('COMMIT');
    assert.equal((await competingBooking).status,404);
  }finally{
    await writer.query('ROLLBACK');
    writer.release();
    if(competingBooking)await competingBooking.catch(()=>{});
  }

  const disabled = {...created.data.item,active:false,currentPassword:password};
  assert.equal((await request('/admin/api/accounts/'+verifierId,{method:'PUT',auth:administrator,data:disabled})).status,200);
  assert.equal((await request('/admin/api/session',{auth:verifier})).status,401);
  assert.equal((await request('/admin/api/accounts/'+verifierId,{method:'PUT',auth:administrator,data:disabled})).status,409);
  const trail = (await pool.query("SELECT action,admin_account_id FROM admin_audit_events WHERE target_id=ANY($1::uuid[])",[[merchant.id,verifierId]])).rows;
  assert.ok(trail.some(event => event.action==='merchant_approved' && event.admin_account_id===verifierId));
  assert.equal(trail.filter(event=>event.action==='merchant_qualification_renewed'&&event.admin_account_id===verifierId).length,1);
  assert.equal(trail.filter(event=>event.action==='merchant_qualification_revoked'&&event.admin_account_id===verifierId).length,1);
  assert.equal(trail.filter(event=>event.action==='merchant_qualification_reinstated'&&event.admin_account_id===verifierId).length,1);
  assert.ok(trail.some(event => event.action==='admin_account_disabled' && event.admin_account_id===first.id));
});
