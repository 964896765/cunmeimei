'use strict';
const {completedSectorChecks}=require('./helpers/publication-confirmation');
const {acceptedConsent}=require('./helpers/publication-confirmation');
const {acceptedFixtureRequest}=require('./helpers/publication-confirmation');
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const registry=require('../../miniprogram/utils/classification-contract'),workflows=require('../../miniprogram/utils/industry-workflows'),{normalize}=require('../src/industry');
function sample(project){const w=workflows.workflow(project.id),fields={};for(const f of w.fields)fields[f.key]=f.type==='confirm'?true:f.type==='select'?f.options[0]:f.type==='decimal'?'80.50':f.type==='number'?f.key==='capacity'?'1':f.key==='salaryMax'?'8000':'5000':f.type==='url'?'https://example.org/official-fixture':f.type==='date'?'2026-11-01':f.type==='datetime'?f.key==='startsAt'?new Date(Date.now()+2*86400000).toISOString():new Date(Date.now()+3*86400000).toISOString():f.key==='subject'?'隔离核验测试主体':'隔离验收说明，不是真实业务供给';return {projectId:project.id,title:'隔离业务验收 '+project.name,detail:'仅用于隔离回归的业务说明，不是真实商家、岗位、活动或官方内容。',cityCode:'441900',districtCode:'441900003',district:'中心街道',price:'',fields,imageIds:[],clientKey:'industry_'+crypto.randomBytes(12).toString('hex'),publicationConsent:acceptedConsent(),action:'submit'};}
// Pick a district from the actual frozen geography rather than assuming a town code.
function fixture(project){const v=sample(project);v.districtCode=require('../src/geography').findCity('441900').districts[0].code;return v;}
test('all 378 additional projects have real forms, typed fields and separate workflows, preserving 40 resident forms',()=>{
 const added=registry.projects.filter(p=>!registry.kindsFor(p.id).length);assert.equal(added.length,378);for(const p of added){const v=fixture(p),w=workflows.workflow(p.id);assert.ok(w.fields.length>=4,p.id);assert.equal(normalize(v).projectId,p.id);const broken={...v,fields:{...v.fields,[w.fields[0].key]:''}};assert.throws(()=>normalize(broken),p.id);assert.doesNotThrow(()=>normalize({...v,title:'',detail:'',fields:{}},true));}
 const readiness=require('../../miniprogram/utils/publication-readiness');assert.equal(registry.projects.filter(p=>readiness.state(p.id,undefined,{industryWorkflows:true,forumPublishing:true}).canStart).length,418);assert.equal(registry.projects.filter(p=>readiness.state(p.id).canStart).length,40);
});
test('industry forms reject unsafe sources, contradictory dates, salaries and unrelated fields',()=>{
 const project=policy=>registry.projects.find(p=>p.publication.policy===policy);
 const info=fixture(project('OFFICIAL_DIRECTORY'));for(const sourceUrl of ['http://example.org','https://127.0.0.1/a','https://secret:password@example.org/a'])assert.throws(()=>normalize({...info,fields:{...info.fields,sourceUrl}}));
 const job=fixture(project('JOB'));assert.throws(()=>normalize({...job,fields:{...job.fields,salaryMin:'9000',salaryMax:'8000'}}));assert.throws(()=>normalize({...job,fields:{...job.fields,noFees:false}}));assert.throws(()=>normalize({...job,fields:{...job.fields,idCard:'fixture'}}));
 const event=fixture(project('EVENT'));assert.throws(()=>normalize({...event,fields:{...event.fields,endsAt:event.fields.startsAt}}));assert.throws(()=>normalize({...event,fields:{...event.fields,capacity:'1001'}}));
});
test('real PostgreSQL redemption, promotion and industry workspaces',{skip:!process.env.PG_TEST_DATABASE_URL&&'PG_TEST_DATABASE_URL not configured'},async t=>{
 const dsn=process.env.PG_TEST_DATABASE_URL;require('../src/test-database-guard').assertIsolatedDatabase(dsn);const {Pool}=require('pg');const schema='workflows_it_'+crypto.randomBytes(6).toString('hex'),control=new Pool({connectionString:dsn});let pool,repo,app;
 try{
  await control.query('CREATE SCHEMA "'+schema+'"');const options='-c search_path='+schema;pool=new Pool({connectionString:dsn,options});await require('../src/schema-migrations').applyMigrations(pool);repo=require('../src/pg-repository').createPgRepository(dsn,{options});await repo.seedRegions(['中心街道']);app=require('../src/server').createApp({repo,areas:['中心街道'],allowDevLogin:true,adminPassword:'local-workflow-operator-secret',verificationAdminPassword:'local-workflow-verifier-secret'});await new Promise(r=>app.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.address().port;
  async function req(path,method='GET',body,auth={}){const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(auth.token?{Authorization:'Bearer '+auth.token}:{}),...(auth.cookie?{Cookie:auth.cookie,'X-CSRF-Token':auth.csrf}:{})},body:body===undefined?undefined:JSON.stringify(acceptedFixtureRequest(path,method,body))});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
  const owner=(await req('/api/v1/dev/login','POST',{devUser:'workflow-owner'})).data,other=(await req('/api/v1/dev/login','POST',{devUser:'workflow-other'})).data,third=(await req('/api/v1/dev/login','POST',{devUser:'workflow-third'})).data;
  const login=async(role,password)=>{const r=await req('/admin/api/login','POST',{role,password});return {cookie:r.cookie,csrf:r.data.csrf};};const operator=await login('operator','local-workflow-operator-secret'),verifier=await login('verifier','local-workflow-verifier-secret');
  const seed=async auth=>repo.postPoints(auth.userId,{kind:'earn',amount:100,key:'workflows_seed_'+auth.userId,source:'fixture:WORKFLOWS',reason:'隔离验收账本夹具，不是真实用户奖励',actor:'fixture'});await seed(owner);await seed(other);await seed(third);
  await t.test('public channel includes approved legacy community information without creating a map location',async()=>{
   const project=registry.projects.find(p=>registry.kindsFor(p.id).includes('community')),districtCode=require('../src/geography').findCity('441900').districts[0].code;
   const attrs={categoryId:project.id,cityCode:'441900',districtCode},rows=(await pool.query("INSERT INTO publications(user_id,type,title,description,district,status,attributes) VALUES($1,'community','隔离旧邻里频道已审核','验证公共频道与现有邻里内容的数据闭环','中心街道','published',$2),($1,'community','隔离旧邻里频道待审核','未审核内容不得因频道整合泄露','中心街道','pending',$2) RETURNING id,status",[owner.userId,attrs])).rows;
   const result=await req('/api/v1/feed?type=public&cityCode=441900&districtCode='+districtCode+'&categoryId='+project.id);assert.equal(result.status,200);assert.ok(result.data.items.some(x=>x.id===rows.find(x=>x.status==='published').id));assert.ok(!result.data.items.some(x=>x.id===rows.find(x=>x.status==='pending').id));
   const map=await req('/api/v1/map?cityCode=441900&west=113&east=114&south=22&north=23');assert.equal(map.status,200);assert.ok(rows.every(row=>!map.data.items.some(x=>x.id===row.id)));
  });
    await t.test('shared map date filters execute against real published service ages',async()=>{
     const districtCode=require('../src/geography').findCity('441900').districts[0].code,rows=(await pool.query("INSERT INTO service_catalog(title,description,district,price,status,created_at) VALUES('隔离筛选近期服务','仅检查时间范围，不是真实服务供给','中心街道','10','published',now()-interval '1 hour'),('隔离筛选十日前服务','仅检查时间范围，不是真实服务供给','中心街道','10','published',now()-interval '10 days') RETURNING id,title")).rows;
     for(const row of rows)await repo.setPublicLocation(row.id,{kind:'service',cityCode:'441900',districtCode,latitude:22.5,longitude:113.5,precision:'approximate',approved:true,categoryId:'C03',verificationNote:'隔离时间筛选位置，不是真实经营地址'});
     for(const days of [0,1,3,7,30,90]){const r=await req('/api/v1/map?cityCode=441900&west=113&east=114&south=22&north=23&categoryId=C03&days='+days);assert.equal(r.status,200);assert.ok(r.data.items.some(x=>x.id===rows[0].id));assert.equal(r.data.items.some(x=>x.id===rows[1].id),[0,30,90].includes(days));}
    });
    let offer,order;
  const offerInput={title:'隔离实际核销测试权益',description:'仅在一次性测试库验证核销流程，不是真实赠品。',terms:'测试领取规则，72小时内核销；确认前可取消并退还原积分。',pointsCost:5,stock:1,enabled:true,reason:'隔离权益库存与积分事务验收'};
  await t.test('offers and mutations enforce role and CSRF, with no invented live stock',async()=>{
   assert.equal((await req('/api/v1/benefits')).data.items.length,0);assert.equal((await req('/admin/api/commerce/offers','POST',offerInput)).status,401);assert.equal((await req('/admin/api/commerce/offers','POST',offerInput,verifier)).status,403);assert.equal((await req('/admin/api/commerce/offers','POST',offerInput,{cookie:operator.cookie,csrf:'invalid'})).status,403);const r=await req('/admin/api/commerce/offers','POST',offerInput,operator);assert.equal(r.status,201);offer=r.data;
  });
  await t.test('concurrent redemption cannot oversell or overdraw; keyed replay binds the original price',async()=>{
   const body={offerId:offer.id,offerRevision:offer.revision,expectedCost:5,clientKey:'benefit_request_owner_0001'},races=await Promise.all([req('/api/v1/benefit-orders','POST',body,owner),req('/api/v1/benefit-orders','POST',{...body,clientKey:'benefit_request_other_0001'},other)]);assert.deepEqual(races.map(x=>x.status).sort(),[201,409]);const index=races.findIndex(x=>x.status===201),auth=index?other:owner;order={...races[index].data.order,auth,body:{...body,clientKey:index?'benefit_request_other_0001':body.clientKey}};
   const replay=await req('/api/v1/benefit-orders','POST',order.body,auth);assert.equal(replay.data.order.id,order.id);assert.equal((await repo.pointsAccount(auth.userId)).held,5);assert.equal((await req('/api/v1/benefit-orders','POST',{...order.body,expectedCost:6},auth)).status,409);assert.equal((await req('/api/v1/me/benefit-orders','GET',undefined,third)).data.items.length,0);
  });
  await t.test('cancellation returns exactly one hold and one inventory unit; fulfilment consumes only once',async()=>{
   const r=await req('/api/v1/benefit-orders/'+order.id+'/cancel','POST',{revision:1},order.auth);assert.equal(r.status,200);assert.equal((await req('/api/v1/benefit-orders/'+order.id+'/cancel','POST',{revision:1},order.auth)).status,200);assert.equal((await repo.pointsAccount(order.auth.userId)).held,0);assert.equal((await repo.pointsAccount(order.auth.userId)).available,100);
   const current=(await repo.benefitOffers())[0];assert.equal(current.stock,1);const buy=await req('/api/v1/benefit-orders','POST',{offerId:offer.id,offerRevision:current.revision,expectedCost:5,clientKey:'benefit_fulfil_fixture_0001'},owner);assert.equal(buy.status,201);const id=buy.data.order.id;
   assert.equal((await req('/api/v1/benefit-orders/'+id+'/cancel','POST',{revision:1},other)).status,404);assert.equal((await req('/admin/api/commerce/orders/'+id,'POST',{status:'fulfilled',revision:1,response:'隔离核销夹具说明记录'},operator)).status,400);
   const v={status:'fulfilled',revision:1,response:'隔离测试已核对实际交付',fulfilment:'隔离夹具核销凭据，仅本人可见 TEST-ONLY',confirmed:true};assert.equal((await req('/admin/api/commerce/orders/'+id,'POST',v,operator)).status,200);assert.equal((await req('/admin/api/commerce/orders/'+id,'POST',v,operator)).status,200);assert.equal((await repo.pointsAccount(owner.userId)).available,95);assert.equal((await repo.pointsAccount(owner.userId)).spent,5);assert.equal((await req('/api/v1/me/benefit-orders','GET',undefined,other)).data.items.some(x=>x.fulfilment?.includes('TEST-ONLY')),false);
   const record='/api/v1/me/benefit-orders/'+id,adminRecord='/admin/api/commerce/orders/'+id;
   assert.equal((await req(record,'GET',undefined,owner)).data.item.fulfilment,v.fulfilment);
   assert.equal((await req(record,'GET',undefined,other)).status,404);
   assert.equal((await req(adminRecord,'GET',undefined,operator)).data.item.status,'fulfilled');
   assert.equal((await req(adminRecord,'GET',undefined,verifier)).status,403);
  });
  await t.test('expiry releases points and stock and refuses late fulfilment',async()=>{
   const newOffer=await repo.saveBenefitOffer(null,{...offerInput,stock:1},'fixture');const o=await repo.redeemBenefit(third.userId,{offerId:newOffer.id,offerRevision:1,expectedCost:5,clientKey:'benefit_expiry_fixture_0001'});await pool.query("UPDATE benefit_orders SET expires_at=now()-interval '1 second' WHERE id=$1",[o.id]);await repo.expireBenefits();await repo.expireBenefits();assert.equal((await repo.pointsAccount(third.userId)).available,100);assert.equal((await repo.benefitOrders(third.userId))[0].status,'expired');assert.equal((await req('/admin/api/commerce/orders/'+o.id,'POST',{status:'fulfilled',revision:1,response:'过期夹具不能继续实际核销',confirmed:true,fulfilment:'无实际交付仅用于拒绝路径测试'},operator)).status,409);
  });
  let advertiser,pubId,imageId,campaign,slot;
  await t.test('advertiser application and campaign creation have durable own-account replay and a separate review role',async()=>{
   const r=await req('/api/v1/promotions/advertisers','POST',{name:'隔离推广主体',reference:'fixture:ADVERTISER-EVIDENCE',clientKey:'advertiser_fixture_request_0001'},owner);assert.equal(r.status,201);advertiser=r.data;
   assert.equal((await req('/api/v1/promotions/advertisers','POST',{name:'隔离推广主体',reference:'fixture:ADVERTISER-EVIDENCE',clientKey:'advertiser_fixture_request_0001'},owner)).data.id,advertiser.id);
   const proof={revision:1,status:'verified',validUntil:new Date(Date.now()+365*86400000).toISOString(),reason:'内部隔离材料核查说明',publicResponse:'您的推广主体核验已通过，可以提交素材',manuallyVerified:true};assert.equal((await req('/admin/api/home-advertisers/'+advertiser.id,'POST',proof,operator)).status,403);assert.equal((await req('/admin/api/home-advertisers/'+advertiser.id,'POST',{...proof,publicResponse:'请致电13912345678核对相关证件'},verifier)).status,400);
   assert.equal((await req('/admin/api/home-advertisers/'+advertiser.id,'POST',proof,verifier)).status,200);
   const ownSubject='/api/v1/me/advertisers/'+advertiser.id,staffSubject='/admin/api/commerce/advertisers/'+advertiser.id;
   const subject=await req(ownSubject,'GET',undefined,owner);
   assert.equal(subject.data.item.review_response,proof.publicResponse);
   assert.ok(!JSON.stringify(subject.data).includes(proof.reason));
   assert.equal((await req(ownSubject,'GET',undefined,other)).status,404);
   assert.equal((await req(staffSubject,'GET',undefined,verifier)).data.item.id,advertiser.id);
   assert.equal((await req(staffSubject,'GET',undefined,operator)).status,403);
   assert.ok((await repo.notifications(owner.userId,0)).items.some(n=>n.targetKind==='promotion-advertiser'&&n.targetId===advertiser.id));
   const image=await require('sharp')({create:{width:400,height:240,channels:3,background:'#eeeeee'}}).jpeg().toBuffer();imageId=(await repo.uploadContentImage(owner.userId,image)).id;pubId=(await pool.query("INSERT INTO publications(user_id,type,title,description,district,status,attributes,image_ids,expires_at) VALUES($1,'used','隔离推广目标（非真实商品）','仅用于核对排期价格和素材归属','中心街道','published',$2,$3,'2099-12-31') RETURNING id",[owner.userId,{cityCode:'441900'},[imageId]])).rows[0].id;
   const v={advertiserId:advertiser.id,publicationId:pubId,imageId,title:'隔离推广素材（非真实广告）',clientKey:'campaign_fixture_request_0001'};assert.equal((await req('/api/v1/promotions','POST',v,other)).status,409);const created=await req('/api/v1/promotions','POST',v,owner);assert.equal(created.status,201);campaign=created.data;assert.equal((await req('/api/v1/promotions','POST',v,owner)).data.id,campaign.id);
   assert.equal((await req('/admin/api/commerce/campaigns/'+campaign.id+'/review','POST',{status:'approved',revision:1,reason:'未检查素材的隔离拒绝路径'},operator)).status,400);assert.equal((await req('/admin/api/commerce/campaigns/'+campaign.id+'/review','POST',{status:'approved',revision:1,reason:'隔离素材、原图和证明已经人工核对',publicResponse:'推广素材已通过，可选择开放的推广排期',textReviewed:true,imagesReviewed:true,documentsReviewed:true},operator)).status,200);
   const ownCampaign='/api/v1/me/promotions/'+campaign.id,staffCampaign='/admin/api/commerce/campaigns/'+campaign.id;
   const reviewed=await req(ownCampaign,'GET',undefined,owner);
   assert.equal(reviewed.data.item.review_response,'推广素材已通过，可选择开放的推广排期');
   assert.ok(!JSON.stringify(reviewed.data).includes('隔离素材、原图和证明已经人工核对'));
   assert.equal((await req(ownCampaign,'GET',undefined,other)).status,404);
   assert.equal((await req(staffCampaign,'GET',undefined,operator)).data.item.id,campaign.id);
   assert.equal((await req(staffCampaign,'GET',undefined,verifier)).status,403);
  });
  await t.test('promotion locks price and capacity, spends once and reaches the labelled home carousel',async()=>{
   const r=await req('/admin/api/commerce/slots','POST',{cityCode:'441900',region:'中心街道',startsAt:new Date(Date.now()+86400000).toISOString(),endsAt:new Date(Date.now()+2*86400000).toISOString(),capacity:1,pointsCost:10,enabled:true,reason:'隔离排期库存与积分价格测试'},operator);assert.equal(r.status,201);slot=r.data;
   assert.equal((await req('/api/v1/promotions/'+campaign.id+'/purchase','POST',{slotId:slot.id,slotRevision:1,expectedCost:1},owner)).status,409);assert.equal((await repo.pointsAccount(owner.userId)).held,0);
   const body={slotId:slot.id,slotRevision:1,expectedCost:10},a=await req('/api/v1/promotions/'+campaign.id+'/purchase','POST',body,owner);assert.equal(a.status,200);assert.equal((await req('/api/v1/promotions/'+campaign.id+'/purchase','POST',body,owner)).status,200);assert.equal((await repo.pointsAccount(owner.userId)).available,85);
   await pool.query("UPDATE ad_slots SET starts_at=now()-interval '1 hour',ends_at=now()+interval '1 hour' WHERE id=$1",[slot.id]);let home=await req('/api/v1/home?cityCode=441900');assert.ok(home.data.banners.some(x=>x.id===campaign.id&&x.label==='广告'));assert.equal((await req('/api/v1/home/content/'+campaign.id)).status,200);
   assert.equal((await req('/admin/api/commerce/slots/'+slot.id,'POST',{revision:1,enabled:false,reason:'隔离关闭新预订，保留已确认付分投放'},operator)).status,200);assert.ok((await req('/api/v1/home?cityCode=441900')).data.banners.some(x=>x.id===campaign.id));
   await assert.rejects(()=>repo.createPromotionSlot({cityCode:'441900',region:'中心街道',startsAt:new Date(Date.now()+60000).toISOString(),endsAt:new Date(Date.now()+1800000).toISOString(),capacity:5,pointsCost:10,enabled:true,reason:'不能挤占关闭预订后保留的已确认投放'},'fixture'),e=>e.code==='CAROUSEL_CAPACITY');
   const ad=(await repo.promotionCampaigns(owner.userId))[0];assert.equal((await req('/api/v1/promotions/'+ad.id+'/status','POST',{status:'paused',revision:ad.revision},owner)).status,200);assert.equal((await req('/api/v1/home?cityCode=441900')).data.banners.some(x=>x.id===ad.id),false);
   const paused=(await repo.promotionCampaigns(owner.userId))[0];assert.equal((await req('/api/v1/promotions/'+ad.id+'/cancel','POST',{revision:paused.revision,reason:'隔离已开始排期取消拒绝路径'},owner)).status,409);await pool.query("UPDATE ad_slots SET starts_at=now()+interval '1 hour',ends_at=now()+interval '2 hours' WHERE id=$1",[slot.id]);assert.equal((await req('/api/v1/promotions/'+ad.id+'/cancel','POST',{revision:paused.revision,reason:'隔离开始前取消并全额冲正测试'},owner)).status,200);assert.equal((await repo.pointsAccount(owner.userId)).available,95);assert.equal((await repo.promotionSlots(true))[0].remaining,1);
   assert.equal((await req('/admin/api/commerce/slots/'+slot.id,'POST',{revision:2,enabled:true,reason:'隔离重新开放原有排期预订'},operator)).status,200);
  });
  const project=policy=>registry.projects.find(p=>p.publication.policy===policy),checks={textReviewed:true,imagesReviewed:true,sourceReviewed:true,scopeReviewed:true,response:'隔离业务已经核对真实字段、来源与测试资质',status:'published'};
  async function credential(auth,p){const c=await repo.applyIndustryCredential(auth.userId,{projectId:p.id,subject:'隔离主体 '+p.id,evidenceReference:'fixture:INDUSTRY-'+p.id});await repo.reviewIndustryCredential(c.id,{...completedSectorChecks(),revision:1,status:'verified',validUntil:new Date(Date.now()+365*86400000).toISOString(),response:'隔离测试材料与本项目范围人工核验完成',manuallyVerified:true},'fixture');return c;}
  let merchantEntry,merchantCredential;
  await t.test('merchant entry requires exact-project qualification, checks and legacy-write isolation',async()=>{
   await repo.configureContributionRule('publication_approved',{revision:1,enabled:true,amount:1,dailyLimit:20,publicationDailyLimit:5,settlementHours:48,reason:'Isolated industry qualification reward test'},'fixture');
   const p=project('MERCHANT'),v=fixture(p);assert.equal((await req('/api/v1/industry/entries','POST',v,owner)).status,403);merchantCredential=await credential(owner,p);v.imageIds=[imageId];const created=await req('/api/v1/industry/entries','POST',v,owner);assert.equal(created.status,201,JSON.stringify(created.data));merchantEntry=created.data.entry;assert.equal((await req('/api/v1/industry/entries','POST',v,owner)).data.entry.id,merchantEntry.id);assert.equal((await req('/api/v1/industry/public/'+merchantEntry.id)).status,404);
   await assert.rejects(()=>repo.reviewPublication(merchantEntry.id,'published','不能借旧接口绕过本项目资质'),e=>e.code==='INDUSTRY_WORKSPACE_REQUIRED');assert.equal((await req('/admin/api/industry/entries/'+merchantEntry.id,'POST',{status:'published',revision:1,response:'缺少复核确认的隔离拒绝路径'},operator)).status,400);assert.equal((await req('/admin/api/industry/entries/'+merchantEntry.id,'POST',{...checks,revision:1},operator)).status,200);
   const feed=(await req('/api/v1/feed?type=merchant&cityCode=441900')).data.items;assert.ok(feed.some(x=>x.id===merchantEntry.id));assert.equal((await req('/api/v1/items/'+merchantEntry.id)).data.item.kind,'listing');assert.equal((await req('/api/v1/industry/me/entries/'+merchantEntry.id,'GET',undefined,other)).status,404);assert.equal((await req('/admin/api/industry/credentials','GET',undefined,operator)).status,403);assert.ok((await repo.promotionTargets(owner.userId)).some(x=>x.id===merchantEntry.id));const advertised=await repo.applyPromotion(owner.userId,{advertiserId:advertiser.id,publicationId:merchantEntry.id,imageId,title:'隔离已核验商家推广素材',clientKey:'industry_merchant_promotion_0001'});assert.equal(advertised.status,'pending');
  });
  await t.test('qualification withdrawal immediately hides feed, detail and eligibility',async()=>{
   assert.equal((await pool.query('SELECT status FROM points_reward_events WHERE publication_id=$1',[merchantEntry.id])).rows[0].status,'pending');
   await repo.reviewIndustryCredential(merchantCredential.id,{...completedSectorChecks(),revision:2,status:'revoked',response:'隔离核验撤销后公开入口必须停止展示'},'fixture');assert.equal((await req('/api/v1/industry/public/'+merchantEntry.id)).status,404);assert.equal((await req('/api/v1/items/'+merchantEntry.id)).status,404);assert.equal((await req('/api/v1/feed?type=merchant&cityCode=441900')).data.items.some(x=>x.id===merchantEntry.id),false);assert.equal((await repo.promotionTargets(owner.userId)).some(x=>x.id===merchantEntry.id),false);
  });
  await repo.processContributionRewards({asOf:new Date(Date.now()+73*3600000)});assert.equal((await pool.query('SELECT status FROM points_reward_events WHERE publication_id=$1',[merchantEntry.id])).rows[0].status,'cancelled');
  await t.test('original industry credential remains available to its owner and verifier after a decision',async()=>{
   const id=merchantCredential.id,projectId=merchantCredential.project_id;
   const lookup='/admin/api/industry/credentials/'+id,receipt='/api/v1/industry/me/target/'+id;
   assert.equal((await req(lookup)).status,401);
   assert.equal((await req(lookup,'GET',undefined,operator)).status,403);
   assert.equal((await req(receipt,'GET',undefined,other)).status,404);
   assert.equal((await req('/api/v1/industry/me/target/'+'-'.repeat(36),'GET',undefined,owner)).status,400);
   const before=(await req(lookup,'GET',undefined,verifier)).data.item;
   assert.equal(before.status,'revoked');
   assert.equal(before.current,false);
   const listed=await req('/api/v1/industry/me/credentials?projectId='+projectId,'GET',undefined,owner);
   assert.deepEqual(listed.data.items.map(item=>item.id),[id]);
   assert.equal((await req('/api/v1/industry/me/credentials?offset=0','GET',undefined,owner)).data.hasMore,false);
   const retry={projectId,subject:before.subject,evidenceReference:'fixture:INDUSTRY-RENEWED',revision:before.revision};
   const renewal=await req('/api/v1/industry/credentials','POST',retry,owner);
   assert.equal(renewal.data.id,id);
   assert.equal((await req('/api/v1/industry/credentials','POST',retry,owner)).data.revision,renewal.data.revision);
   const review={...completedSectorChecks(),status:'verified',revision:renewal.data.revision,
    response:'隔离项目复核通过，个人原单可核对材料有效期',
    validUntil:new Date(Date.now()+86400000).toISOString(),manuallyVerified:true};
   assert.equal((await req(lookup,'POST',review,operator)).status,403);
   assert.equal((await req(lookup,'POST',review,verifier)).status,200);
   assert.equal((await req(lookup,'POST',{...review,revision:review.revision+1,status:'rejected'},verifier)).status,409);
   const original=(await req(receipt,'GET',undefined,owner)).data.target;
   assert.equal(original.tab,'credentials');
   assert.equal(original.record.id,id);
   assert.equal(original.record.response,review.response);
   assert.equal(original.record.current,true);
   assert.equal(original.record.valid_until,review.validUntil);
   const verifiedNotices=(await req('/api/v1/me/notifications','GET',undefined,owner)).data.items;
   assert.ok(verifiedNotices.some(item=>item.targetKind==='industry'&&item.targetId===id&&item.title==='项目主体核验已通过'));
  });
  let eventEntry;
  await t.test('free event registration serializes seats, supports withdrawal and keeps applications private',async()=>{
   await repo.configureContributionRule('accepted_contact',{revision:1,enabled:true,amount:1,dailyLimit:20,publicationDailyLimit:5,settlementHours:48,reason:'Isolated industry accepted-contact reward test'},'fixture');
   const e=await repo.saveIndustryEntry(owner.userId,null,fixture(project('EVENT')));await repo.reviewIndustryEntry(e.id,{...completedSectorChecks(),...checks,revision:1},'fixture');eventEntry=e;
   const races=await Promise.all([req('/api/v1/industry/entries/'+e.id+'/responses','POST',{body:'隔离活动报名申请，已阅读安全说明',clientKey:'event_application_other_0001'},other),req('/api/v1/industry/entries/'+e.id+'/responses','POST',{body:'隔离活动报名申请，已阅读退出规则',clientKey:'event_application_third_0001'},third)]);assert.deepEqual(races.map(x=>x.status).sort(),[201,409]);const idx=races.findIndex(x=>x.status===201),auth=idx?third:other,r=races[idx].data;
   assert.equal((await req('/api/v1/industry/me/responses?received=1','GET',undefined,auth)).data.items.length,0);assert.equal((await req('/api/v1/industry/responses/'+r.id,'POST',{revision:1,status:'accepted',response:'非组织者不能处理申请的隔离测试'},idx?other:third)).status,404);
   assert.equal((await req('/api/v1/industry/responses/'+r.id,'POST',{revision:1,status:'accepted',response:'隔离组织者已经核对申请并同意站内联系'},owner)).status,200);assert.equal((await repo.industryResponses(auth.userId))[0].contact_id,r.id);assert.equal((await pool.query("SELECT count(*)::int n FROM points_reward_events WHERE rule_code='accepted_contact' AND source_id=$1",[r.id])).rows[0].n,1);assert.equal((await repo.chat(auth.userId,r.id)).canSend,true);await repo.sendChat(auth.userId,r.id,'隔离报名站内确认信息，不是真实会话','industry_chat_fixture_0001');assert.equal((await req('/api/v1/industry/responses/'+r.id,'POST',{revision:2,status:'withdrawn'},auth)).status,200);assert.equal((await repo.chat(auth.userId,r.id)).canSend,false);assert.equal((await req('/api/v1/industry/public/'+e.id)).data.item.remaining,1);
   const report=await req('/api/v1/industry/entries/'+e.id+'/reports','POST',{reason:'隔离活动规则说明需要补充核对'},other);assert.equal(report.status,201);assert.equal((await req('/admin/api/industry/reports/'+report.data.id,'POST',{revision:1,status:'resolved',response:'隔离活动规则已经人工核对并记录答复'},operator)).status,200);assert.ok((await req('/api/v1/industry/me/reports','GET',undefined,other)).data.items.some(x=>x.id===report.data.id&&x.status==='resolved'));
  });
  await t.test('report removal closes both industry records and ends the original accepted application and chat',async()=>{
   const entry=await repo.saveIndustryEntry(owner.userId,null,fixture(project('EVENT')));
   await repo.reviewIndustryEntry(entry.id,{...completedSectorChecks(),...checks,revision:1},'fixture');
   const applied=await req('/api/v1/industry/entries/'+entry.id+'/responses','POST',{body:'隔离活动报名申请，已阅读安全说明',clientKey:'report_removal_application_01'},third);
   assert.equal(applied.status,201);
   const applicationId=applied.data.id;
   const received=(await req('/api/v1/industry/me/target/'+applicationId,'GET',undefined,owner)).data.target;
   assert.equal(received.tab,'received');assert.equal(received.record.id,applicationId);
   assert.ok((await repo.notifications(owner.userId,0)).items.some(n=>n.title==='收到新的业务申请'&&n.targetId===applicationId));
   assert.equal((await req('/api/v1/industry/responses/'+applicationId,'POST',{revision:1,status:'accepted',response:'隔离组织者同意站内联系与报名'},owner)).status,200);
   assert.equal((await repo.chat(third.userId,applicationId)).canSend,true);
   assert.ok((await repo.notifications(third.userId,0)).items.some(n=>n.title==='业务申请状态有更新'&&n.targetId===applicationId));
   const originalBeforeCopy=await repo.ownIndustryEntry(owner.userId,entry.id);
   const draft={...originalBeforeCopy.payload,action:'draft',clientKey:originalBeforeCopy.client_key,revision:originalBeforeCopy.revision};
   const refused=await req('/api/v1/industry/entries/'+entry.id,'PUT',draft,owner);
   assert.equal(refused.data.error,'INDUSTRY_DRAFT_COPY_REQUIRED');
   const copy=await req('/api/v1/industry/entries','POST',{...draft,clientKey:'published_entry_draft_copy_01'},owner);
   assert.equal(copy.status,201);
   assert.notEqual(copy.data.entry.id,entry.id);
   assert.equal((await repo.publicIndustryEntry(entry.id)).id,entry.id);
   assert.equal((await repo.chat(third.userId,applicationId)).canSend,true);
   const draftInbox='/api/v1/industry/me/entries?status=draft';
   const drafts=(await req(draftInbox,'GET',undefined,owner)).data;
   assert.equal(drafts.draftCount,1);
   assert.deepEqual(drafts.items.map(item=>item.id),[copy.data.entry.id]);
   assert.equal((await req(draftInbox,'GET',undefined,other)).data.draftCount,0);
    const close=entry=>'/api/v1/industry/entries/'+entry.id+'/close';
    assert.equal((await req(close(entry),'POST',{revision:originalBeforeCopy.revision,draftOnly:true},owner)).status,409);
    assert.equal((await req(close(copy.data.entry),'POST',{revision:copy.data.entry.revision,draftOnly:true},other)).status,404);
    assert.equal((await req(close(copy.data.entry),'POST',{revision:copy.data.entry.revision,draftOnly:true},owner)).status,200);
    assert.equal((await req(draftInbox,'GET',undefined,owner)).data.draftCount,0);
    assert.equal((await req('/api/v1/industry/entries','POST',{...draft,clientKey:'published_entry_draft_copy_01'},owner)).status,409);
    assert.equal((await repo.chat(third.userId,applicationId)).canSend,true);
   const filePath='/api/v1/industry/entries/'+entry.id+'/reports';
   const publicItem=(await req('/api/v1/industry/public/'+entry.id)).data.item;
   const filing={reason:'核查隔离活动信息的准确性',expectedRevision:publicItem.revision};
   assert.equal((await req(filePath,'POST',{...filing,expectedRevision:publicItem.revision-1},other)).data.error,'INDUSTRY_CHANGED');
   const [report,retry]=await Promise.all([req(filePath,'POST',filing,other),req(filePath,'POST',filing,other)]);
   assert.equal(report.status,201);
   const id=report.data.id;
   assert.equal(retry.data.id,id);
   const workbenchItem=(await req('/admin/api/workbench/industryreport/'+id,'GET',undefined,operator)).data;
   assert.equal(workbenchItem.context.publisher.id,owner.userId);
   assert.equal(workbenchItem.context.project.id,publicItem.projectId);
   assert.equal(workbenchItem.context.district,publicItem.district);
   const task=workbenchItem.detail;
   assert.equal(task.entryStatus,'published');
   const resolution={revision:task.revision,entryRevision:task.entryRevision,status:'resolved',removeEntry:true,response:'已核对隔离验收记录并停止展示'};
   const adminPath='/admin/api/industry/reports/'+id,ownPath='/api/v1/me/report-records/'+id;
   assert.equal((await req(adminPath,'GET',undefined,verifier)).status,403);
   const context=(await req(adminPath,'GET',undefined,operator)).data.item;
   assert.equal(context.sourceRevision,publicItem.revision);
   assert.equal(context.reported.title,publicItem.title);
   assert.equal(context.reported.detail,publicItem.detail);
   assert.deepEqual(context.reported.fields.map(field=>field.label),publicItem.fields.map(field=>field.label));
   assert.equal((await req(adminPath,'POST',{...resolution,entryRevision:1},operator)).status,409);
   assert.equal((await req(ownPath,'GET',undefined,other)).data.item.status,'pending');
   assert.equal((await repo.chat(third.userId,applicationId)).canSend,true);
   const decisions=await Promise.all([req(adminPath,'POST',resolution,operator),req(adminPath,'POST',resolution,operator)]);
   assert.deepEqual(decisions.map(item=>item.status).sort(),[200,409]);
   assert.equal(decisions.find(item=>item.status===200).data.entryRemoved,true);
   const closedContext=(await req(adminPath,'GET',undefined,operator)).data.item;
   assert.deepEqual(closedContext.effects,{applicationsEnded:1,conversationsEnded:1});
   assert.equal(closedContext.entryStatus,'closed');
   assert.equal((await req('/api/v1/industry/public/'+entry.id)).status,404);
   assert.equal((await req('/api/v1/items/'+entry.id)).status,404);
   assert.equal((await repo.industryAdminEntry(entry.id)).status,'closed');
   assert.equal((await pool.query('SELECT status FROM publications WHERE id=$1',[entry.id])).rows[0].status,'closed');
   assert.equal((await repo.industryResponses(third.userId)).find(x=>x.id===applicationId).status,'ended');
   assert.ok((await repo.notifications(third.userId,0)).items.some(n=>n.targetKind==='industry'&&n.targetId===applicationId));
   const original=(await req('/api/v1/industry/me/target/'+applicationId,'GET',undefined,third)).data.target;
   assert.equal(original.record.id,applicationId);
   assert.equal(original.record.status,'ended');
   assert.equal((await repo.chat(third.userId,applicationId)).canSend,false);
   const receipt=(await req(ownPath,'GET',undefined,other)).data.item;
   assert.equal(receipt.reportedTitle,publicItem.title);
   assert.equal(receipt.reported,undefined);
   assert.equal(receipt.reply,resolution.response);
   assert.equal(receipt.status,'handled');
   assert.ok(receipt.reviewedAt);
   assert.equal((await req(ownPath,'GET',undefined,third)).status,404);
   assert.ok((await repo.notifications(other.userId,0)).items.some(n=>n.targetKind==='report-record'&&n.targetId===id));
   const first=(await req('/api/v1/me/report-records?source=industry&status=handled&limit=1','GET',undefined,other)).data;
   assert.ok(first.nextCursor);
   const last=(await req('/api/v1/me/report-records?source=industry&status=handled&limit=1&cursor='+first.nextCursor,'GET',undefined,other)).data;
   assert.equal(last.nextCursor,null);
   assert.notEqual(first.items[0].id,last.items[0].id);
  });
  await t.test('industry report archives retain the filed title when a newer version goes public',async()=>{
   const pixels=await require('sharp')({create:{width:40,height:24,channels:3,background:'#ddd0d6'}}).png().toBuffer();
   const oldImage=await repo.uploadContentImage(owner.userId,pixels);
   const privateImage=await repo.uploadContentImage(owner.userId,pixels);
   const original={...fixture(project('EVENT')),title:'隔离活动申请说明原版',imageIds:[oldImage.id]};
   const entry=await repo.saveIndustryEntry(owner.userId,null,original);
   const publish=revision=>repo.reviewIndustryEntry(entry.id,{...completedSectorChecks(),...checks,revision},'fixture');
   await publish(entry.revision);
   const seen=await repo.publicIndustryEntry(entry.id);
   const path='/api/v1/industry/entries/'+entry.id+'/reports',reason='隔离验收核对活动原版规则';
   const {data:{id}}=await req(path,'POST',{reason,expectedRevision:seen.revision},other);
   const updated=await repo.saveIndustryEntry(owner.userId,entry.id,{...original,title:'隔离活动申请说明新版',imageIds:[],revision:seen.revision});
   await publish(updated.revision);
   const actual=await repo.publicIndustryEntry(entry.id);
   for(const title of [seen.title,actual.title]){
    const result=await req('/admin/api/report-records?source=industry&q='+encodeURIComponent(title),'GET',undefined,operator);
    assert.equal(result.status,200);
    assert.equal(result.data.items.find(item=>item.id===id)?.reportedTitle,seen.title);
   }
   const contextPath='/admin/api/industry/reports/'+id;
   const context=(await req(contextPath,'GET',undefined,operator)).data.item;
   assert.equal(context.current.title,actual.title);
   assert.equal(context.reported.title,seen.title);
   assert.deepEqual(context.reported.imageIds,[oldImage.id]);
   assert.deepEqual(context.current.imageIds,[]);
   const archivedImage=contextPath+'/media/'+oldImage.id;
   assert.equal((await req('/admin/api/media/'+oldImage.id,'GET',undefined,operator)).status,404);
   const media=await fetch(base+archivedImage+'?size=thumb',{headers:{Cookie:operator.cookie}});
   assert.equal(media.status,200);
   assert.equal(media.headers.get('content-type'),'image/jpeg');
   assert.equal(media.headers.get('cache-control'),'private, no-store');
   assert.ok((await media.arrayBuffer()).byteLength>0);
   assert.equal((await req(archivedImage,'GET',undefined,verifier)).status,403);
   assert.equal((await req(archivedImage,'GET',undefined,other)).status,401);
   assert.equal((await req(contextPath+'/media/'+privateImage.id,'GET',undefined,operator)).status,404);
   assert.equal((await req('/api/v1/media/'+oldImage.id,'GET',undefined,other)).status,404);
   assert.equal((await req(contextPath,'POST',{revision:context.revision,entryRevision:seen.revision,status:'resolved',removeEntry:true,response:'核查发现当前版本已变更'},operator)).status,409);
   const legacy=await req(path,'POST',{reason},third);
   assert.equal(legacy.status,201);
   const unverified=(await req('/admin/api/industry/reports/'+legacy.data.id,'GET',undefined,operator)).data.item;
   assert.equal(unverified.reported,null);
   assert.equal(unverified.sourceRevision,null);
   assert.equal(unverified.current.title,actual.title);
  });
  await t.test('editorial and licensed directory flows retain source and scope checks, with no service-transaction shortcut',async()=>{
   for(const policy of ['JOB','JOB_FILTER','MERCHANT_SERVICE','PROPERTY_BIZ','EVENT_BIZ','CURATED_INFO','OFFICIAL_DIRECTORY','LICENSED_PROVIDER','LICENSED_DIRECTORY']){
    const p=project(policy),auth=third;if(workflows.workflow(p.id).credential)await credential(auth,p);const e=await repo.saveIndustryEntry(auth.userId,null,fixture(p));await repo.reviewIndustryEntry(e.id,{...completedSectorChecks(),...checks,revision:1},'fixture');const publicEntry=await repo.publicIndustryEntry(e.id);assert.ok(publicEntry,p.id);assert.equal(publicEntry.projectId,p.id);if(['OFFICIAL_DIRECTORY','LICENSED_DIRECTORY','CURATED_INFO'].includes(policy))assert.equal(publicEntry.responseKind,'');
   }
  });
  await t.test('benefits, promotions and industry data enter workbench and owner exports; ledgers still reconcile',async()=>{
   assert.ok((await repo.reviewWorkbench({kind:'advertiser',role:'verifier'})).counts);assert.ok((await repo.exportOwnData(owner.userId,'benefit_orders')).items.length);assert.ok((await repo.exportOwnData(owner.userId,'industry_entries')).items.length);assert.equal((await repo.exportOwnData(other.userId,'industry_entries')).items.length,0);assert.deepEqual(await repo.reconcilePoints(),[]);
  });
  await t.test('production approval and category suspension cannot be bypassed by new workflow endpoints',async()=>{
   const v=fixture(project('EVENT')),pending=await repo.saveIndustryEntry(owner.userId,null,v),options={...repo.trustOptions};
   try{repo.configureTrust({...options,production:true,publishApproved:false,allowLocalTest:false});assert.equal((await req('/api/v1/industry/entries','POST',{...v,clientKey:'production_industry_block_001'},owner)).status,503);assert.equal((await req('/admin/api/industry/entries/'+pending.id,'POST',{...checks,revision:1},operator)).status,503);assert.equal((await req('/api/v1/promotions','POST',{advertiserId:advertiser.id,publicationId:pubId,imageId,title:'生产资格缺失不能提交推广',clientKey:'production_promotion_block_001'},owner)).status,503);}finally{repo.configureTrust(options);}
   await pool.query("UPDATE business_categories SET enabled=false WHERE id='service'");try{const p=project('MERCHANT_SERVICE');await assert.rejects(()=>repo.saveIndustryEntry(owner.userId,null,fixture(p)),e=>e.code==='CATEGORY_CLOSED');}finally{await pool.query("UPDATE business_categories SET enabled=true WHERE id='service'");}
   assert.equal((await req('/api/v1/me/benefit-orders/'+order.id,'GET',undefined,third)).status,404);assert.equal((await req('/api/v1/industry/me/target/'+merchantEntry.id,'GET',undefined,other)).status,404);
  });
  await t.test('account takedown updates both original records and recall never republishes them',async()=>{
   const organiser=(await req('/api/v1/dev/login','POST',{devUser:'risk-takedown-organiser'})).data;
   const entry=await repo.saveIndustryEntry(organiser.userId,null,fixture(project('EVENT')));
   await repo.reviewIndustryEntry(entry.id,{...completedSectorChecks(),...checks,revision:entry.revision},'fixture');
   const {data:application}=await req('/api/v1/industry/entries/'+entry.id+'/responses','POST',{
    body:'隔离联调活动报名测试，验证处置对原申请的影响',clientKey:'risk_takedown_application_01'},third);
   const responsePath='/api/v1/industry/responses/'+application.id;
   assert.equal((await req(responsePath,'POST',{revision:1,status:'accepted',response:'已接受隔离联调活动报名申请'},organiser)).status,200);
   const ordinary=(await pool.query(`INSERT INTO publications(user_id,type,title,description,district,status)
    VALUES($1,'used','隔离处置验证信息','验证普通信息和行业信息同时下架的隔离数据。','中心街道','published') RETURNING id,revision`,[organiser.userId])).rows[0];
   const riskPath='/admin/api/trust/users/'+organiser.userId+'/risk';
   const input={level:'severe',revision:0,confirmed:true,restrictPublish:true,removePublished:true,
    until:new Date(Date.now()+86400000).toISOString(),reason:'隔离验收，暂时限制发布并停止展示现有信息。'};
   const reviewed=await req(riskPath,'POST',input,operator);
   assert.equal(reviewed.status,200);
   const {id,effect}=reviewed.data;
   assert.equal((await req(riskPath,'POST',input,operator)).status,409);
   assert.equal(effect.publicationsClosed,2);
   assert.equal(effect.industryApplicationsEnded,1);
   assert.equal(effect.industryConversationsEnded,1);
   assert.equal((await req('/api/v1/industry/public/'+entry.id)).status,404);
   assert.equal((await repo.ownIndustryEntry(organiser.userId,entry.id)).status,'closed');
   assert.equal((await repo.industryResponses(third.userId)).find(item=>item.id===application.id).status,'ended');
   assert.equal((await repo.chat(third.userId,application.id)).canSend,false);
   assert.ok((await repo.notifications(third.userId,0)).items.some(item=>item.targetId===application.id&&item.title==='业务结束，原申请已同步结束'));
   const ordinaryClosed=(await pool.query('SELECT status,revision,moderation_reason FROM publications WHERE id=$1',[ordinary.id])).rows[0];
   assert.equal(ordinaryClosed.status,'closed');
   assert.equal(ordinaryClosed.revision,ordinary.revision+1);
   assert.ok(ordinaryClosed.moderation_reason);
   const action='/api/v1/me/trust/actions/'+id;
   assert.equal((await req(action,'GET',undefined,third)).status,404);
   assert.deepEqual((await req(action,'GET',undefined,organiser)).data.item.effect,effect);
   const notices=(await repo.notifications(organiser.userId,0)).items.filter(x=>x.targetKind==='trust-action'&&x.targetId===id);
   assert.equal(notices.length,1);
   const {data:{appeal}}=await req('/api/v1/me/trust/appeals','POST',{actionId:id,reason:'隔离验收申请复核，验证已关闭信息保留历史。'},organiser);
   const result=await req('/admin/api/trust/appeals/'+appeal.id,'POST',{
    status:'accepted',revision:1,response:'已核实并解除该笔限制，原下架信息仍由原流程办理。'},operator);
   assert.equal(result.data.effect,'lifted');
   const receipt=(await req('/api/v1/me/trust/appeals/'+appeal.id,'GET',undefined,organiser)).data.item;
   assert.equal(receipt.effect,'lifted');
   assert.equal(receipt.actionId,id);
   assert.equal((await req(action,'GET',undefined,organiser)).data.item.currentRestriction,null);
   assert.equal((await req('/api/v1/industry/public/'+entry.id)).status,404);
  });
 }finally{if(app){app.closeAllConnections();await new Promise(r=>app.close(r));}if(repo)await repo.close();if(pool)await pool.end();try{await control.query('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');}finally{await control.end();}}
});
