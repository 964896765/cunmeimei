'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const fs=require('node:fs'),vm=require('node:vm');
const {createApp}=require('../src/server');
const {createMemoryRepository}=require('../src/memory-repository');
const {assertIsolatedDatabase}=require('../src/test-database-guard');
const project={title:'隔离测试公益项目',purpose:'用于验证公益项目收支和援助流程',partner:'测试机构',source:'隔离测试机构公开筹资',
 partnerUrl:'https://charity.example/project',donationUrl:'https://charity.example/donate',aidRegion:'襄城区',confirmed:true};
const finance={kind:'receipt',amountCents:50000,reference:'TEST-01',description:'合作机构公开收入',evidenceUrl:'https://charity.example/records',occurredOn:'2026-01-01',confirmed:true};

async function client(t,app){
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>app.close(resolve)));
 const base='http://127.0.0.1:'+app.address().port;
 return async (path,{method='GET',body,token,admin}={})=>{
  const response=await fetch(base+path,{method,
   headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),
    ...(admin?{Cookie:admin.cookie,'X-CSRF-Token':admin.csrf}:{})},
   body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
 };
}
const post=(body,auth={})=>({method:'POST',body,...auth});
const dev=(request,user)=>request('/api/v1/dev/login',post({devUser:user})).then(r=>r.data.token);

test('charity collection waits for current availability and closes the form if the server stops intake',async()=>{
 const pageSource=require.resolve('../../miniprogram/charity/index.js');
 const calls=[];
 const api={request:async(method,url)=>{
  calls.push({method,url});
  if(method==='GET')return {enabled:true,items:[],aidKinds:{living:'困难家庭'},voteChoices:{},hasMore:false};
  throw Object.assign(Error('合作机构核验通过后开放'),{code:'CHARITY_PREPARING'});
 }};
 let definition;
 vm.runInNewContext(fs.readFileSync(pageSource,'utf8'),{
  Page:value=>{definition=value;},
  require:name=>name.endsWith('/api')?api:name.endsWith('/tab-bar')?{context:()=> 'test-owner'}:
   name.endsWith('/geography')?require('../../miniprogram/utils/geography'): {},
  wx:{showModal:options=>options.success({confirm:true})}
 });
 const page={...definition,data:{...definition.data,section:'collect',enabled:true,aidChoice:'living',regionCode:'420602',
  supportDetail:'隔离测试物资',draft:'隔离测试记录只用于验证援助登记状态',aidConsent:true},
  setData(value){Object.assign(this.data,value);},login:async()=>true,syncAccount(){}};
 const event={currentTarget:{dataset:{action:'request'}}};
 await page.participate(event);
 assert.equal(calls.length,0);
 await page.loadProjects();
 assert.equal(page.data.ready,true);
 assert.equal(page.data.enabled,true);
 await page.participate(event);
 assert.equal(page.data.enabled,false);
 assert.equal(page.data.busy,false);
 assert.equal(page.data.aidSent,false);
 await page.participate(event);
 assert.deepEqual(calls.map(call=>call.method),['GET','POST']);
});

test('device revocation preserves current and unrelated account sessions, and disabled charity shows preparation',async t=>{
 const repo=createMemoryRepository(),request=await client(t,createApp({repo,areas:['襄城区'],allowDevLogin:true}));
 const current=await dev(request,'session-test-one'),older=await dev(request,'session-test-one'),other=await dev(request,'session-test-two');
 const path='/api/v1/auth/logout-others';
 assert.equal((await request(path,post({}))).status,401);
 assert.equal((await request(path,post({},{token:current}))).data.count,1);
 assert.equal((await request('/api/v1/me',{token:older})).status,401);
 assert.equal((await request('/api/v1/me',{token:current})).status,200);
 assert.equal((await request('/api/v1/me',{token:other})).status,200);
 assert.equal((await request(path,post({},{token:current}))).data.count,0);
 const {data}=await request('/api/v1/charity/projects');
 assert.equal(data.enabled,false);assert.deepEqual(data.items,[]);
 const home=await request('/api/v1/charity/projects?section=projects&overview=1');
 assert.equal(home.status,200);assert.equal(home.data.enabled,false);
 assert.equal(home.data.overview,null);assert.deepEqual(home.data.items,[]);
 assert.equal((await request('/api/v1/charity/projects?section=mine')).status,400);
});
test('charity policy rejects unverified source, foreign donation URLs, sensitive request data and invalid amounts',()=>{
 const policy=require('../src/charity-policy');
 assert.throws(()=>policy.project({...project,confirmed:false}),{code:'CHARITY_CONFIRMATION'});
 assert.throws(()=>policy.project(project,null,true),{code:'CHARITY_VERIFICATION_REFERENCE'});
 assert.equal(policy.project({...project,verificationReference:'CHARITY:APPLY-001'},null,true).verificationReference,'CHARITY:APPLY-001');
 assert.throws(()=>policy.project({...project,donationUrl:'https://different.example/pay'}),{code:'CHARITY_URL'});
 assert.throws(()=>policy.fundraisingOrigins(['https://authorized.example/pay']),{code:'CHARITY_URL'});
 const approved=policy.fundraisingOrigins(['https://authorized.example','https://authorized.example/']);
 assert.deepEqual(approved,['https://authorized.example']);
 assert.equal(policy.project({...project,donationUrl:'https://authorized.example/pay'},approved).donationUrl,'https://authorized.example/pay');
 assert.throws(()=>policy.project(project,[]),{code:'CHARITY_URL'});
 assert.throws(()=>policy.project({...project,partnerUrl:'https://127.0.0.1/project'}),{code:'CHARITY_URL'});
 assert.throws(()=>policy.ledger({...finance,amountCents:0.1}),{code:'CHARITY_LEDGER'});
 assert.throws(()=>policy.ledger({...finance,purposeCode:'school'}),{code:'CHARITY_PURPOSE'});
 assert.throws(()=>policy.ledger({...finance,kind:'expense',purposeCode:'sales'}),{code:'CHARITY_PURPOSE'});
 assert.throws(()=>policy.request({kind:'oversight',reason:'联系号码13800138000请回应我',consent:true}),{code:'CHARITY_PRIVATE_TEXT'});
 assert.throws(()=>policy.proposal({purposeCode:'public',reason:'我的联系方式是someone@example.com',consent:true}),{code:'CHARITY_PRIVATE_TEXT'});
 assert.throws(()=>policy.ballotReview({status:'void',reason:'没有依据',revision:1}),{code:'CHARITY_TEXT'});
 assert.deepEqual(policy.request({kind:'aid',reason:'living',consent:true}),{kind:'aid',reason:'living'});
 assert.deepEqual(policy.request({kind:'aid',reason:'public',consent:true}),{kind:'aid',reason:'public'});
});

const dsn=process.env.PG_TEST_DATABASE_URL;
test('PostgreSQL charity isolates access, voting, requests and verified ledger evidence',{skip:!dsn&&'PG_TEST_DATABASE_URL not configured'},async t=>{
 assertIsolatedDatabase(dsn);
 const {Pool}=require('pg'),schema='charity_it_'+crypto.randomBytes(6).toString('hex');
 const control=new Pool({connectionString:dsn});
 await control.query('CREATE SCHEMA '+schema);
 const options='-c search_path='+schema,pool=new Pool({connectionString:dsn,options});
 const repo=require('../src/pg-repository').createPgRepository(dsn,{options});
 t.after(async()=>{await Promise.all([repo.close(),pool.end()]);try{await control.query('DROP SCHEMA '+schema+' CASCADE');}finally{await control.end();}});
 await require('../src/schema-migrations').applyMigrations(pool);
 const password='charity-test-administrator';
 await repo.adminDirectory.bootstrap({username:'charity-admin',displayName:'公益测试管理员',password});
 const request=await client(t,createApp({repo,areas:['襄城区'],personalAdminAccounts:true,allowDevLogin:true,charityEnabled:true}));
 const login=async username=>{
  const r=await request('/admin/api/login',post({username,password}));
  assert.equal(r.status,200);return {cookie:r.cookie,csrf:r.data.csrf};
 };
 const admin=await login('charity-admin'),ops='/admin/api/charity',publicBase='/api/v1/charity';
 const availability=await request('/admin/api/trust/classification',{admin});
 assert.equal(availability.status,200);
 assert.equal(availability.data.items.length,418);
 assert.equal(availability.data.items.find(item=>item.id==='C08G01S03').readiness.canStart,true);
 const create=await request(ops+'/projects',post(project,{admin}));
 assert.equal(create.status,201,JSON.stringify(create.data));
 const id=create.data.item.id,adminPath=ops+'/projects/'+id,route=publicBase+'/projects/'+id;
 assert.equal((await request(ops+'/projects',post(project,{admin}))).data.item.id,id);
 const gated=await client(t,createApp({repo,areas:['襄城区'],charityEnabled:true,charityFundraisingOrigins:[]}));
 assert.deepEqual((await gated(publicBase+'/projects?section=donate')).data.items,[]);
 assert.equal((await gated(publicBase+'/projects')).data.items[0].donationUrl,null);
 assert.equal((await gated(route)).data.item.donationUrl,null);
 await pool.query(`INSERT INTO charity_projects(title,purpose,partner,source,partner_url,status,result,result_url,created_at,closed_at)
  SELECT '已结项的隔离项目 '||n,$1,$2,$3,$4,'closed','测试执行结果',$4,now()+interval '1 minute',now()
  FROM generate_series(1,21) n`,[project.purpose,project.partner,project.source,project.partnerUrl]);
 for(const section of ['donate','vote','aid']){
  const list=await request(publicBase+'/projects?section='+section);
  assert.equal(list.status,200);
  assert.deepEqual(list.data.items.map(item=>item.id),[id]);
  assert.equal(list.data.hasMore,false);
 }
 for(const section of ['ledger','oversight']){
  const firstPage=await request(publicBase+'/projects?section='+section);
  assert.equal(firstPage.data.items.length,20);
  assert.equal(firstPage.data.hasMore,true);
  assert.ok((await request(publicBase+'/projects?section='+section+'&page=2')).data.items.some(item=>item.id===id));
 }
 const projectsPage=await request(publicBase+'/projects?section=projects');
 assert.equal(projectsPage.status,200);
 assert.equal(projectsPage.data.items[0].id,id);
 assert.ok(projectsPage.data.items.some(item=>item.status==='closed'));
 await request('/admin/api/accounts',post({username:'charity-operator',displayName:'普通运营',
  role:'operator',grants:[],password,currentPassword:password},{admin}));
 const ordinary=await login('charity-operator');
 assert.equal((await request(ops+'/requests',{admin:ordinary})).status,403);
 assert.equal((await request(ops+'/report',{admin:ordinary})).status,403);
 assert.equal((await request(adminPath+'/ballots',{admin:ordinary})).status,403);
 assert.equal((await request(adminPath+'/ledger',post(finance,{admin:{...admin,csrf:''}}))).status,403);
 assert.equal((await request(adminPath+'/ledger',post({...finance,kind:'expense'},{admin}))).status,409);
 assert.equal((await request(adminPath+'/ledger',post(finance,{admin}))).status,201);
 assert.equal((await request(adminPath+'/ledger',post(finance,{admin}))).status,201);
 const education={...finance,reference:'TEST-02',kind:'expense',amountCents:12500,purposeCode:'school'};
 assert.equal((await request(adminPath+'/ledger',post(education,{admin}))).status,201);
 assert.equal((await request(adminPath+'/ledger',post(education,{admin}))).status,201);
 assert.equal((await request(adminPath+'/ledger',post({...education,purposeCode:'medical'},{admin}))).status,409);
 const first=await dev(request,'charity-first'),second=await dev(request,'charity-second');
 const otherDevice=await dev(request,'charity-first');
 assert.equal((await request('/api/v1/auth/logout-others',post({},{token:first}))).data.count,1);
 assert.equal((await request('/api/v1/me',{token:otherDevice})).status,401);
 assert.equal((await request(route+'/vote',post({choice:'elder'},{token:first}))).status,200);
 assert.equal((await request(route+'/vote',post({choice:'elder'},{token:first}))).status,200);
 assert.equal((await request(route+'/vote',post({choice:'school'},{token:first}))).status,409);
 assert.equal((await request(route+'/vote',post({choice:'school'},{token:second}))).status,200);
 const aid=await request(route+'/request',post({kind:'aid',reason:'living',consent:true},{token:first}));
 assert.equal(aid.status,201,JSON.stringify(aid.data));
 assert.equal((await request(publicBase+'/my-requests',{token:second})).data.items.length,0);
 const aidItem=aid.data.item;
 assert.deepEqual((await request(route+'/participation',{token:first})).data,{vote:'elder',voteReviewState:'counted',followed:false,pending:[{kind:'aid'}]});
 assert.equal((await request(route+'/request',post({kind:'aid',reason:'living',consent:true},{token:first}))).status,409);
 assert.equal((await request(publicBase+'/my-requests/'+aidItem.id+'/withdraw',post({},{token:second}))).status,404);
 const review=await request(ops+'/requests/'+aidItem.id+'/review',post({revision:1,status:'referred',response:'已转介，请按机构公开流程继续办理'},{admin}));
 assert.equal(review.status,200);
 const ownAid=(await request(publicBase+'/my-requests',{token:first})).data.items[0];
 assert.equal(ownAid.status,'referred');assert.equal(ownAid.label,'生活困难');
 assert.equal(ownAid.response,'已转介，请按机构公开流程继续办理');
 const oversight=await request(route+'/request',post({kind:'oversight',reason:'请说明本项目公开凭证登记进度',consent:true},{token:second}));
 assert.equal(oversight.status,201);
 assert.equal((await request(ops+'/requests/'+oversight.data.item.id+'/review',post({revision:1,status:'answered',response:'请查阅机构官网发布的资金凭证'},{admin}))).status,200);
 const view=(await request(route)).data;
 assert.equal(view.item.voteOpen,true);
 assert.equal(Date.parse(view.item.voteEndsAt)-Date.parse(view.item.createdAt),7*24*60*60*1000);
 assert.deepEqual(view.item.expensePurposes,[{purposeCode:'school',amountCents:'12500'}]);
 assert.equal(view.item.receiptCents,'50000');assert.equal(view.item.expenseCents,'12500');assert.equal(view.item.balanceCents,'37500');
 assert.deepEqual(view.item.voteTotals,{elder:1,school:1});assert.equal(view.ledger.items.length,2);
 assert.ok(!JSON.stringify(view).includes(aidItem.id));

 const suggestion={purposeCode:'public',reason:'建议优先改善乡村公共设施无障碍通行',consent:true};
 assert.equal((await request(publicBase+'/proposals',post(suggestion))).status,401);
 const submitted=await request(publicBase+'/proposals',post(suggestion,{token:first}));
 assert.equal(submitted.status,201);
 const proposalId=submitted.data.item.id;
 assert.equal((await request(publicBase+'/proposals',post(suggestion,{token:first}))).data.item.id,proposalId);
 assert.equal((await request(publicBase+'/proposals',post({...suggestion,reason:'另有一项关于公共设施的建议'},{token:first}))).status,409);
 assert.ok(!(await request(publicBase+'/my-requests',{token:second})).data.items.some(item=>item.id===proposalId));
 const reviewProposal=await request(ops+'/requests/'+proposalId+'/review',
  post({revision:1,status:'accepted',response:'已采纳为储备方向，待合作机构核验。'},{admin}));
 assert.equal(reviewProposal.status,200);
 const ownProposal=(await request(publicBase+'/my-requests',{token:first})).data.items.find(item=>item.id===proposalId);
 assert.equal(ownProposal.status,'accepted');assert.equal(ownProposal.projectId,null);assert.equal(ownProposal.purposeLabel,'公共公益');
 const linkProposal=post({revision:2,status:'accepted',relatedProjectId:id,response:'机构已登记对应公益项目，可查阅公示。'},{admin});
 assert.equal((await request(ops+'/requests/'+proposalId+'/review',linkProposal)).status,200);
 assert.equal((await request(ops+'/requests/'+proposalId+'/review',linkProposal)).status,409);
 const linked=(await request(publicBase+'/my-requests',{token:first})).data.items.find(item=>item.id===proposalId);
 assert.equal(linked.relatedProjectId,id);assert.equal(linked.projectId,null);assert.ok(linked.projectTitle);
 const collection=await request(publicBase+'/my-requests?scope=collection',{token:first});
 assert.deepEqual(collection.data.items.map(item=>item.kind).sort(),['aid','proposal']);
 assert.deepEqual((await request(publicBase+'/my-requests?scope=collection',{token:second})).data.items,[]);
 assert.ok((await request('/api/v1/me/data-export?section=charity_requests',{token:first})).data.items.some(item=>item.id===proposalId));

 // Nineteen more ballots for the same choice trigger review of the burst including the original vote.
 await Promise.all(Array.from({length:19},async(_,index)=>{
  const uid=await repo.upsertIdentity('dev_local','charity-burst-'+index);
  return repo.charityVote(id,uid,'elder');
 }));
 const flagged=(await request(adminPath+'/ballots?state=flagged',{admin})).data.items;
 assert.equal(flagged.length,20);
 assert.ok(flagged.every(item=>item.signal==='same_choice_burst'&&!Object.hasOwn(item,'userId')));
 assert.equal((await request(route)).data.item.voteTotals.elder,20);
 const ballot=flagged[0],reviewBallot=ops+'/ballots/'+ballot.id+'/review';
 const decision={revision:ballot.revision,status:'void',reason:'已人工核对该票并确认不符合计票条件'};
 assert.equal((await request(reviewBallot,post(decision,{admin:ordinary}))).status,403);
 assert.equal((await request(reviewBallot,post({...decision,revision:ballot.revision-1},{admin}))).status,409);
 assert.equal((await request(reviewBallot,post(decision,{admin}))).status,200);
 const publicResult=(await request(route)).data;
 assert.equal(publicResult.item.voteTotals.elder,19);
 assert.equal(publicResult.item.voteReviewCounts.void,1);
 assert.ok(!JSON.stringify(publicResult).includes(ballot.id));
 const report=await request(ops+'/report?projectId='+id,{admin});
 assert.equal(report.status,200,JSON.stringify(report.data));
 assert.equal(report.data.project.id,id);assert.equal(report.data.ledger.balanceCents,'37500');
 assert.equal(report.data.votes.void,1);
 assert.equal(report.data.events.items[0].detail.to,'void');
 assert.equal(report.data.events.items[0].adminId!==null,true);
 assert.ok(!JSON.stringify(report.data).includes(suggestion.reason));
 assert.equal(report.data.events.hasMore,true);
 assert.ok((await request(ops+'/report?projectId='+id+'&page=2',{admin})).data.events.items.length);
 assert.equal((await request(reviewBallot,post({...decision,revision:ballot.revision+1,status:'confirmed',
  reason:'已重新核对材料，确认该票符合计票条件'},{admin}))).status,200);
 assert.equal((await request(route)).data.item.voteTotals.elder,20);
 const overall=(await request(ops+'/report',{admin})).data;
 assert.ok(overall.requests.some(item=>item.kind==='proposal'&&item.status==='accepted'&&item.total===1));
 const close=post({result:'完成项目并公示剩余款项去向',resultUrl:'https://charity.example/results',confirmed:true},{admin});
 const append=(reference,kind,amountCents,relatedReference)=>request(adminPath+'/ledger',post({...finance,reference,kind,amountCents,relatedReference},{admin}));
 assert.equal((await append('TEST-03','commitment',20000)).status,201);
 assert.equal((await request(route)).data.item.reservedCents,'20000');
 assert.equal((await request(route)).data.item.balanceCents,'17500');
 assert.equal((await request(adminPath+'/close',close)).status,409);
 assert.equal((await append('TEST-04','expense',21000,'TEST-03')).status,409);
 assert.equal((await append('TEST-04','expense',15000,'TEST-03')).status,201);
 assert.equal((await append('TEST-05','release',5000,'TEST-03')).status,201);
 assert.equal((await request(route)).data.item.reservedCents,'0');
 assert.equal((await request(route)).data.item.balanceCents,'22500');
 assert.deepEqual((await request(route)).data.item.expensePurposes,[
  {purposeCode:'school',amountCents:'12500'},{purposeCode:null,amountCents:'15000'}]);
 await pool.query("UPDATE charity_projects SET created_at=now()-interval '8 days',vote_ends_at=now()-interval '1 day' WHERE id=$1",[id]);
 assert.equal((await request(route)).data.item.voteOpen,false);
 const late=await dev(request,'charity-late-voter');
 const lateVote=await request(route+'/vote',post({choice:'school'},{token:late}));
 assert.equal(lateVote.status,409);assert.equal(lateVote.data.error,'CHARITY_VOTE_ENDED');
 assert.equal((await request(route+'/vote',post({choice:'elder'},{token:first}))).status,200);
 assert.equal((await request(adminPath+'/close',close)).status,200);
 assert.equal((await request(route)).data.item.donationUrl,null);
 const results=await request(publicBase+'/projects?section=vote');
 assert.equal(results.data.items[0].id,id);assert.equal(results.data.items[0].voteOpen,false);
 const ownVote=(await request(publicBase+'/my-votes',{token:first})).data.items[0];
 assert.equal(ownVote.projectId,id);
 assert.equal(ownVote.choice,'elder');assert.equal(ownVote.label,'困难老人生活援助');
 assert.ok(['flagged','confirmed'].includes(ownVote.reviewState));
 assert.equal(Number((await pool.query('SELECT count(*) total FROM points_ledger')).rows[0].total),0);
 assert.equal(Number((await pool.query("SELECT count(*) total FROM charity_audit WHERE operation='ledger_appended'")).rows[0].total),5);
 const nextProject={...project,title:'公开账本与关注验收',categoryCode:'school',coverUrl:'https://charity.example/cover.jpg',goalCents:80000};
 const created=await request(ops+'/projects',post(nextProject,{admin}));
 assert.equal(created.status,201,JSON.stringify(created.data));
 const statementId=created.data.item.id,statementRoute=publicBase+'/projects/'+statementId;
 const filtered=await request(publicBase+'/projects?section=projects&status=open&q='+encodeURIComponent('公开账本与关注'));
 assert.deepEqual(filtered.data.items.map(x=>x.id),[statementId]);
 assert.equal(filtered.data.items[0].goalCents,'80000');
 assert.equal((await request(statementRoute+'/follow',post({followed:true}))).status,401);
 assert.equal((await request(statementRoute+'/follow',post({followed:true},{token:first}))).status,200);
 assert.equal((await request(statementRoute+'/follow',post({followed:true},{token:first}))).status,200);
 assert.equal((await request(statementRoute+'/participation',{token:first})).data.followed,true);
 assert.equal((await request(publicBase+'/my-summary',{token:first})).data.follows,1);
 assert.deepEqual((await request(publicBase+'/my-follows',{token:second})).data.items,[]);
 assert.deepEqual((await request(publicBase+'/my-follows',{token:first})).data.items.map(x=>x.id),[statementId]);
 assert.equal((await request(statementRoute+'/follow',post({followed:false},{token:first}))).status,200);
 assert.equal((await request(publicBase+'/my-summary',{token:first})).data.follows,0);
 const sendStatement=(kind,amountCents,reference,receiptReference)=>request(ops+'/projects/'+statementId+'/ledger',post({...finance,kind,amountCents,reference,receiptReference},{admin}));
 assert.equal((await sendStatement('receipt',80000,'STAT-01')).status,201);
 assert.equal((await sendStatement('refund',12000,'STAT-02')).status,400);
 assert.equal((await sendStatement('refund',80001,'STAT-02','STAT-01')).status,409);
 assert.equal((await sendStatement('refund',12000,'STAT-02','STAT-01')).status,201);
 const ledger=await request(publicBase+'/ledger?projectId='+statementId+'&kind=refund');
 assert.equal(ledger.status,200,JSON.stringify(ledger.data));
 assert.deepEqual(ledger.data.items.map(x=>x.reference),['STAT-02']);
 assert.deepEqual(ledger.data.totals,{receiptCents:'80000',expenseCents:'0',refundCents:'12000',reservedCents:'0',balanceCents:'68000'});
 const home=await request(publicBase+'/projects?section=projects&overview=1');
 assert.equal(home.status,200);
 assert.deepEqual(home.data.overview,{projectCount:'23',netReceiptCents:'118000',confirmedAidCount:'0',volunteerMinutes:'0'});
 assert.equal(home.data.items[0].id,statementId);
 assert.ok(home.data.items.some(item=>item.status==='closed'));
 assert.equal((await request(publicBase+'/projects?section=projects')).data.overview,undefined);
 const aidForOther=await request(statementRoute+'/request',post({kind:'aid',reason:'school',aidFor:'other',aidMethod:'supplies',title:'申请学习用品支持',description:'家庭需要书包与课外读物等学习物资',consent:true},{token:first}));
 assert.equal(aidForOther.status,201,JSON.stringify(aidForOther.data));
 assert.equal(aidForOther.data.item.details.aidFor,'other');
 const note=await request(statementRoute+'/request',post({kind:'oversight',reason:'请核对已经公示的这一条退款流水',feedbackType:'finance',contact:'private-feedback@example.test',consent:true},{token:first}));
 assert.equal(note.status,201,JSON.stringify(note.data));
 assert.equal(note.data.item.details.feedbackType,'finance');
 const publicLedger=await request(publicBase+'/ledger');assert.ok(!JSON.stringify(publicLedger.data).includes(note.data.item.id));
 assert.equal(note.data.item.details.contact,'private-feedback@example.test');
 assert.ok(!JSON.stringify(publicLedger.data).includes(note.data.item.details.contact));
 assert.ok(!JSON.stringify((await request(statementRoute)).data).includes(note.data.item.details.contact));
 assert.ok(!(await request(publicBase+'/my-requests',{token:second})).data.items.some(x=>x.id===note.data.item.id));
 assert.equal((await request(publicBase+'/projects?category=invalid')).status,400);
 assert.deepEqual((await request(publicBase+'/projects?category=school')).data.items.map(x=>x.id),[statementId]);
 assert.equal((await request(publicBase+'/ledger?period=7')).status,400);
 const recent=await request(publicBase+'/ledger?projectId='+statementId+'&period=30');
 assert.equal(recent.status,200);
 assert.equal(recent.data.metadata.currentBalanceCents,'68000');
 assert.equal(recent.data.metadata.partnerUrl,project.partnerUrl);
 assert.equal(recent.data.metadata.lastDate,finance.occurredOn);
 assert.equal(recent.data.metadata.lastPublishedOn,new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date()));
 assert.deepEqual(recent.data.totals,ledger.data.totals);
 const unmatchedRoute=publicBase+'/aid-requests';
 const support={kind:'aid',reason:'child',aidFor:'self',aidMethod:'supplies',regionCode:'420624',urgency:'week',
  supportDetail:'书包两个与文具两套',description:'孩子开学需要学习用具和书包',consent:true};
 assert.equal((await request(unmatchedRoute,post(support))).status,401);
 assert.equal((await request(unmatchedRoute,post({...support,regionCode:'420102'},{token:late}))).status,400);
 const unmatched=await request(unmatchedRoute,post(support,{token:late}));
 assert.equal(unmatched.status,201,JSON.stringify(unmatched.data));
 assert.equal(unmatched.data.item.projectId,null);
 assert.equal((await request(unmatchedRoute,post(support,{token:late}))).status,409);
 const assignRoute=ops+'/requests/'+unmatched.data.item.id+'/review';
 const assign={revision:1,status:'referred',response:'已提交合作机构核验材料',matchedProjectId:statementId};
 assert.equal((await request(assignRoute,post(assign,{admin:ordinary}))).status,403);
 assert.equal((await request(assignRoute,post({...assign,matchedProjectId:id},{admin}))).status,409);
 assert.equal((await request(assignRoute,post(assign,{admin}))).status,200);
 const supply=(await request(publicBase+'/my-requests?scope=supplies',{token:late})).data.items[0];
 assert.equal(supply.projectId,statementId);
 assert.equal(supply.details.regionCode,'420624');
 assert.equal(supply.status,'referred');
 assert.deepEqual((await request(publicBase+'/my-summary',{token:late})).data,{requests:1,votes:0,follows:0,projects:1,aidRequests:1,donationCents:'0',volunteerMinutes:'0'});

 await t.test('aid supplements, delivery disputes and recipient confirmations are scoped and revision-checked',async()=>{
  const ownerRoute=publicBase+'/my-requests/'+supply.id;
  const review=(revision,status,confirmed)=>request(assignRoute,post({revision,status,confirmed,response:'机构已核对说明并更新本次援助的办理进度'},{admin}));
  const update=(revision,action,token=late)=>request(ownerRoute+'/update',post({revision,action,confirmed:true,...(action==='confirmed'?{}:{note:'已核对当前需求和机构通知的办理说明'})},{token}));
  assert.equal((await review(2,'supplement_required')).status,200);
  assert.equal((await request(ownerRoute,{token:second})).status,404);
  assert.equal((await update(3,'supplemented',second)).status,404);
  assert.equal((await update(2,'supplemented')).status,409);
  assert.equal((await update(3,'supplemented')).data.item.status,'submitted');
  assert.equal((await review(4,'referred')).status,200);
  assert.equal((await review(5,'fulfilled')).status,400);
  assert.equal((await review(5,'fulfilled',true)).status,200);
  assert.equal((await update(6,'delivery_issue')).data.item.status,'delivery_issue');
  assert.equal((await review(7,'fulfilled',true)).status,200);
  assert.equal((await update(8,'confirmed')).data.item.status,'confirmed');
  assert.equal((await update(8,'confirmed')).status,409);
  const {item}= (await request(ownerRoute,{token:late})).data;
  assert.deepEqual(item.timeline.map(x=>x.action),['referred','supplement_required','supplemented','referred','fulfilled','delivery_issue','fulfilled','confirmed']);
  const uid=(await pool.query('SELECT user_id FROM charity_requests WHERE id=$1',[item.id])).rows[0].user_id;
  const privateNotices=(await pool.query("SELECT title,body FROM user_notifications WHERE user_id=$1 AND target_kind='charity' AND target_id=$2",[uid,item.id])).rows;
  assert.ok(privateNotices.some(x=>x.title==='援助申请需要补充说明'));
  assert.ok(privateNotices.some(x=>x.title.includes('交付')));
  assert.ok(privateNotices.every(x=>!x.body.includes('机构已核对说明')));
  assert.equal((await request('/api/v1/me/data-export?section=charity_aid_updates',{token:late})).data.items.length,8);
 });

 await t.test('only authorized reviewers can confirm institution receipts and actual volunteer time',async()=>{
  const route=publicBase+'/my-participation',intake=ops+'/projects/'+statementId+'/volunteer-intake';
  const volunteer={projectId:statementId,kind:'volunteer',consent:true,note:'可协助分拣物资和现场服务'};
  assert.equal((await request(route,post(volunteer,{token:first}))).status,409);
  assert.equal((await request(intake,post({open:true,confirmed:true},{admin:ordinary}))).status,403);
  assert.equal((await request(intake,post({open:true,confirmed:true},{admin}))).status,200);
  const signup=await request(route,post(volunteer,{token:first}));
  assert.equal(signup.status,201,JSON.stringify(signup.data));
  const review=(id,fields)=>request(ops+'/participations/'+id+'/review',post({response:'已通过执行机构核验相关实际服务或凭证',...fields},{admin}));
  const occurredOn='2026-01-01';
  const signupId=signup.data.item.id;
  assert.equal((await review(signupId,{status:'verified',revision:1,minutes:90,occurredOn,confirmed:true})).status,409);
  assert.equal((await review(signupId,{status:'accepted',revision:1})).status,200);
  assert.equal((await review(signupId,{status:'verified',revision:2,minutes:90,occurredOn,confirmed:true})).status,200);
  assert.equal((await request(route+'/'+signupId,{token:second})).status,404);
  const receipt={projectId:statementId,kind:'donation',reference:'INSTITUTION-RECEIPT-01',note:'已收到接收机构出具的凭证',consent:true};
  assert.equal((await request(route,post({...receipt,reference:'13912345678'},{token:first}))).status,400);
  assert.equal((await gated(route,post(receipt,{token:first}))).status,409);
  const claimed=await request(route,post(receipt,{token:first}));
  assert.equal(claimed.status,201,JSON.stringify(claimed.data));
  assert.equal((await request(route,post(receipt,{token:first}))).data.item.id,claimed.data.item.id);
  const reviewed={status:'verified',revision:1,amountCents:5000,occurredOn,confirmed:true};
  assert.equal((await review(claimed.data.item.id,reviewed)).status,200);
  const other=await request(route,post({...receipt,projectId:id},{token:second}));
  assert.equal(other.status,201);
  assert.equal((await review(other.data.item.id,reviewed)).status,409);
  const summary=(await request(publicBase+'/my-summary',{token:first})).data;
  assert.equal(summary.donationCents,'5000');
  assert.equal(summary.volunteerMinutes,'90');
  assert.equal((await request('/api/v1/me/data-export?section=charity_participations',{token:first})).data.items.length,2);
  const published=(await request(publicBase+'/projects?section=projects&overview=1')).data;
  assert.equal(published.overview.volunteerMinutes,'90');
  assert.equal(published.overview.confirmedAidCount,'1');
  assert.equal(published.overview.netReceiptCents,'118000');
  assert.ok(!JSON.stringify(published).includes(receipt.reference));
 });
 await t.test('institution statements preview without writing, reconcile refunds and publish once',async()=>{
  const created=await request(ops+'/projects',post({...project,title:'隔离机构对账验收'},{admin}));
  assert.equal(created.status,201);
  const projectId=created.data.item.id,batch=ops+'/projects/'+projectId;
  const submit=(action,body,session=admin)=>request(batch+'/statement-'+action,post(body,{admin:session}));
  const ledger=()=>request(publicBase+'/ledger?projectId='+projectId).then(response=>response.data);
  const {confirmed,...income}={...finance,reference:'PUBLIC-INCOME',amountCents:5000};
  const refund={...income,kind:'refund',reference:'PUBLIC-REFUND',receiptReference:income.reference,amountCents:1500};
  const records=[refund,income];
  const preview=await submit('preview',{records});
  assert.equal(preview.status,200,JSON.stringify(preview.data));
  const {digest}=preview.data;
  assert.equal(preview.data.created,2);
  assert.equal((await ledger()).items.length,0);
  assert.equal((await submit('publish',{records,previewDigest:digest})).status,400);
  assert.equal((await submit('publish',{records:[{...refund,amountCents:1600},income],previewDigest:digest,confirmed:true})).status,409);
  assert.equal((await submit('preview',{records:[{...refund,amountCents:6000},income]})).status,409);
  assert.equal((await submit('preview',{records:[{...income,evidenceUrl:'https://unrelated.example/receipt'}]})).status,400);
  assert.equal((await submit('preview',{records:[{...income,evidenceUrl:income.evidenceUrl+'?private=1'}]})).status,400);
  assert.equal((await ledger()).items.length,0);
  const payload={records,previewDigest:digest,confirmed:true};
  const results=await Promise.all([submit('publish',payload),submit('publish',payload)]);
  assert.deepEqual(results.map(result=>result.status),[200,200]);
  assert.deepEqual(results.map(result=>result.data.created).sort(),[0,2]);
  const published=await ledger();
  assert.equal(published.totals.receiptCents,'5000');
  assert.equal(published.totals.refundCents,'1500');
  assert.equal(published.items.find(item=>item.kind==='refund').receiptReference,income.reference);
  assert.equal((await submit('preview',{records:[{...refund,reference:'SECOND-REFUND',amountCents:3600}]})).status,409);
  assert.equal((await submit('preview',{records:[{...income,amountCents:1}]})).status,409);
  assert.equal((await request(batch+'/statement-preview',post({records}))).status,401);
  assert.equal((await request(ops+'/report?projectId='+projectId,{admin})).data.events.items.filter(item=>item.operation==='statement_published').length,1);
  assert.equal((await request(batch+'/close',post({result:'隔离项目已结项，剩余款项按机构公示处理',resultUrl:project.partnerUrl,confirmed:true},{admin}))).status,200);
  assert.equal((await submit('preview',{records:[{...income,reference:'LATE-INCOME'}]})).status,409);
  const late=[{...refund,reference:'PUBLIC-LATE-REFUND',amountCents:500}];
  const latePreview=await submit('preview',{records:late});
  assert.equal(latePreview.status,200);
  assert.equal((await submit('publish',{records:late,previewDigest:latePreview.data.digest,confirmed:true})).status,200);
  assert.equal((await ledger()).totals.refundCents,'2000');
 });
});
