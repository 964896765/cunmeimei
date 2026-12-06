'use strict';
const {uuid}=require('./rules');
const policy=require('./charity-policy');
const root='/api/v1/charity',adminRoot='/admin/api/charity';
const pageOf=items=>({items:items.slice(0,20),hasMore:items.length>20});
const ownRequest=item=>({...item,label:item.kind==='aid'?policy.aidKinds[item.reason]:item.reason,
 purposeLabel:item.kind==='proposal'?policy.aidKinds[item.purposeCode]:undefined});
const publicSections=new Set(['donate','vote','projects','aid','ledger','oversight']);

async function charityRoutes({req,res,p,m,url,repo,user,admin,body,json,enabled,publicDisclosure=false,localTesting,approvedOrigins=null,requireVerification=false}){
 if(!p.startsWith(root+'/')&&!p.startsWith(adminRoot+'/'))return false;
 const send=(value,status=200)=>{json(res,status,value);return true;};
 const offset=()=>{
  const page=Number(url.searchParams.get('page')||1);
  if(!Number.isInteger(page)||page<1||page>500)policy.fail('CHARITY_PAGE','公益记录页码无效');
  return (page-1)*20;
 };
 const checkOpen=()=>{if(!enabled||!repo.charityProjects)policy.fail('CHARITY_PREPARING','爱心传递正在筹备，合作机构核验通过后开放',409);};
 const readOnly=publicDisclosure&&!enabled;
 const disclosureReady=(enabled||publicDisclosure)&&!!repo.charityProjects;
 const requirePublicVerification=requireVerification||readOnly;
 const publicProject=({donationOrigin,...item})=>{
  const origin=donationOrigin||(item.donationUrl?new URL(item.donationUrl).origin:null);
  const canClaimDonation=!readOnly&&!!item.donationUrl&&!!origin&&(!approvedOrigins||approvedOrigins.includes(origin));
  return {...item,canClaimDonation,donationUrl:canClaimDonation?item.donationUrl:null,
   ...(readOnly?{aidRegion:null,volunteerOpen:false,voteOpen:false}:{})};
 };
 if(p===root+'/projects'&&m==='GET'){
  const section=url.searchParams.get('section')||'ledger';
  if(!publicSections.has(section))policy.fail('CHARITY_SECTION','不支持的公益项目分类');
  const ready=disclosureReady&&(!readOnly||section==='projects'||section==='ledger');
  const status=url.searchParams.get('status')||null,keyword=(url.searchParams.get('q')||'').trim(),category=url.searchParams.get('category')||null;
  if(status&&!['open','closed'].includes(status)||keyword.length>60||category&&!Object.hasOwn(policy.aidKinds,category))policy.fail('CHARITY_FILTER','请核对项目筛选条件');
  const start=offset();
  const includeOverview=section==='projects'&&url.searchParams.get('overview')==='1';
  const [items,overview]=ready?await Promise.all([
   repo.charityProjects(start,section,approvedOrigins,{status,keyword,category,requireVerification:requirePublicVerification}),
   includeOverview?repo.charityOverview(requirePublicVerification):null
  ]):[[],null];
  const intake=section==='aid'?{
   intakeOpen:ready&&(!requireVerification||await repo.charityIntakeReady('aid')),
   proposalIntakeOpen:ready&&(!requireVerification||await repo.charityIntakeReady('proposal')),
  }:{};
  return send({enabled:ready,readOnly,aidKinds:policy.aidKinds,voteChoices:policy.voteChoices,...pageOf(items.map(publicProject)),
   ...intake,...(includeOverview?{overview}:{})});
 }
 if(p===root+'/ledger'&&m==='GET'){
  const projectId=url.searchParams.get('projectId')||null,kind=url.searchParams.get('kind')||null;
  const period=url.searchParams.get('period')||'all';
  if(!['all','30','90'].includes(period)||projectId&&!uuid(projectId)||kind&&!['receipt','expense','refund','commitment','release'].includes(kind))
   policy.fail('CHARITY_FILTER','请核对明细筛选条件');
  const start=offset();
  if(!disclosureReady)return send({enabled:false,readOnly:false,totals:null,...pageOf([])});
  const {totals,metadata,items}=await repo.charityLedger(start,projectId,kind,period==='all'?null:Number(period),requirePublicVerification);
  return send({enabled:true,readOnly,totals,metadata,...pageOf(items)});
 }
 if(!repo.charityProjects)policy.fail('CHARITY_DATABASE','公益模块需要持久化数据库',503);
 if(p===root+'/aid-requests'&&m==='POST'){
  checkOpen();const uid=await user(req),value=policy.request(await body(req));
  if(value.kind!=='aid'||!value.details?.regionCode)policy.fail('CHARITY_AID_DETAILS','请填写完整的援助申请');
  return send({item:await repo.charityRequest(null,uid,value,requireVerification)},201);
 }
 if(p===root+'/proposals'&&m==='POST'){
  checkOpen();
  const uid=await user(req);
  return send({item:await repo.charityPropose(uid,policy.proposal(await body(req)),requireVerification)},201);
 }
 if(p===root+'/my-requests'&&m==='GET'){
  const scope=url.searchParams.get('scope')||'all';
  if(!['all','collection','supplies'].includes(scope))policy.fail('CHARITY_FILTER','无效的记录筛选');
  const items=await repo.charityRequests(await user(req),offset(),scope);
  return send(pageOf(items.map(ownRequest)));
 }
 if(p===root+'/my-summary'&&m==='GET')return send(await repo.charitySummary(await user(req)));
 if(p===root+'/my-participation'&&m==='GET'){
  const kind=url.searchParams.get('kind');
  if(!['donation','volunteer'].includes(kind))policy.fail('CHARITY_FILTER','无效的参与记录类型');
  return send(pageOf(await repo.charityParticipations(await user(req),kind,offset())));
 }
 if(p===root+'/my-participation'&&m==='POST'){
  checkOpen();
  const uid=await user(req),value=policy.participation(await body(req));
  const item=await repo.charityParticipate(uid,value,approvedOrigins,requireVerification);
  return send({item},item.replayed?200:201);
 }
 if(p===root+'/my-follows'&&m==='GET'){
  const uid=await user(req),start=offset();
  return send(disclosureReady?pageOf((await repo.charityFollows(uid,start,requirePublicVerification)).map(publicProject)):pageOf([]));
 }
 if(p===root+'/my-votes'&&m==='GET'){
  const items=await repo.charityOwnVotes(await user(req),offset());
  return send(pageOf(items.map(item=>({...item,label:policy.voteChoices[item.choice]}))));
 }
 const parts=p.split('/'),id=parts[5];
 if(p===root+'/my-requests/'+id&&m==='GET'&&uuid(id)){
  const item=await repo.charityOwnRequest(await user(req),id);
  if(!item)policy.fail('CHARITY_REQUEST','记录不存在或无权查看',404);
  return send({item:ownRequest(item)});
 }
 if(p===root+'/my-requests/'+id+'/update'&&m==='POST'&&uuid(id)){
  const uid=await user(req);
  return send({item:await repo.charityUpdateAid(id,uid,policy.aidUpdate(await body(req)))});
 }
 if(p===root+'/my-participation/'+id&&m==='GET'&&uuid(id)){
  const item=await repo.charityOwnParticipation(await user(req),id);
  if(!item)policy.fail('CHARITY_REQUEST','记录不存在',404);
  return send({item});
 }
 if(p===root+'/my-participation/'+id+'/withdraw'&&m==='POST'&&uuid(id)){
  const uid=await user(req),input=await body(req);
  policy.fields(input,['revision']);
  if(!Number.isSafeInteger(input.revision)||input.revision<1)policy.fail('CHARITY_REVIEW','记录版本无效');
  return send({item:await repo.charityWithdrawParticipation(uid,id,input.revision)});
 }
 if(p===root+'/my-requests/'+id+'/withdraw'&&m==='POST'&&uuid(id))
  return send({item:await repo.charityWithdraw(id,await user(req))});
 if(p.startsWith(root+'/projects/')&&uuid(id)){
  const action=parts[6];
  if(parts.length===6&&m==='GET'){
   if(!disclosureReady)checkOpen();
   const {item,ledger}=await repo.charityDetails(id,offset(),requirePublicVerification);
   return send({item:publicProject(item),ledger:pageOf(ledger),readOnly});
  }
  if(parts.length===7&&m==='GET'&&action==='participation'){
   if(!disclosureReady)checkOpen();
   const uid=await user(req);
   return send(await repo.charityApplied(id,uid,requirePublicVerification));
  }
  if(parts.length===7&&m==='POST'&&action==='follow'){
   checkOpen();
   const uid=await user(req),input=await body(req);
   policy.fields(input,['followed']);
   if(typeof input.followed!=='boolean')policy.fail('CHARITY_FOLLOW','请确认是否关注项目');
   return send(await repo.charityFollow(id,uid,input.followed,requireVerification));
  }
  if(parts.length===7&&m==='POST'&&['vote','request'].includes(action)){
   checkOpen();
   const uid=await user(req),input=await body(req);
   if(action==='request')return send({item:await repo.charityRequest(id,uid,policy.request(input),requireVerification)},201);
   policy.fields(input,['choice']);
   if(!Object.hasOwn(policy.voteChoices,input.choice))policy.fail('CHARITY_VOTE','请选择一个公益用途');
   if(!await repo.charityEligible(uid,localTesting))policy.fail('CHARITY_IDENTITY','请使用已验证的微信账号参与投票',403);
   return send({item:await repo.charityVote(id,uid,input.choice,requireVerification)});
  }
 }
 if(p.startsWith(adminRoot+'/')){
  const session=admin(req);
  if(!session.accountId)policy.fail('CHARITY_ADMIN','请使用获授权的个人公益管理账号',403);
  if(p===adminRoot+'/projects'){
   if(m==='GET'){
    const projectId=(url.searchParams.get('q')||'').trim()||null;
    if(projectId&&!uuid(projectId))policy.fail('CHARITY_PROJECT','请输入完整的项目编号');
    return send({...pageOf(await repo.charityProjects(offset(),null,null,{includeVerification:true,projectId})),enabled,
     fundraisingChannels:approvedOrigins?.length??null,readOnly,requireVerification:requirePublicVerification,institutionRequired:requireVerification});
   }
   if(m==='POST')return send({item:await repo.charityCreate(policy.project(await body(req),approvedOrigins,requirePublicVerification,requireVerification),session.accountId)},201);
  }
  if(p===adminRoot+'/institutions'){
   if(m==='GET'){
    const id=(url.searchParams.get('q')||'').trim()||null;
    if(id&&!uuid(id))policy.fail('CHARITY_INSTITUTION_REQUIRED','请输入完整机构编号');
    return send(pageOf(await repo.charityInstitutions(offset(),id)));
   }
   if(m==='POST')return send({item:await repo.charityCreateInstitution(policy.institution(await body(req)),session.accountId)},201);
  }
  if(parts[4]==='institutions'&&uuid(id)&&parts.length===6&&m==='PUT')
   return send({item:await repo.charityUpdateInstitution(id,policy.institution(await body(req),true),session.accountId)});
  if(m==='GET'&&[adminRoot+'/requests',adminRoot+'/participations'].includes(p)){
   const recordId=(url.searchParams.get('q')||'').trim()||null;
   if(recordId&&!uuid(recordId))policy.fail('CHARITY_REQUEST','请输入完整的记录编号');
   const start=offset();
   if(p.endsWith('/participations'))return send(pageOf(await repo.charityParticipationQueue(start,recordId)));
   const kind=url.searchParams.get('kind')||'',status=url.searchParams.get('status')||'',
    keyword=(url.searchParams.get('keyword')||'').trim();
   if(!['','aid','proposal','oversight'].includes(kind)||
      !['','submitted','supplement_required','referred','fulfilled','delivery_issue','confirmed','answered','closed','withdrawn','accepted','rejected'].includes(status)||
      keyword.length>60)policy.fail('CHARITY_FILTER','请核对公益办理类型、状态或关键词');
   return send(pageOf(await repo.charityQueue(start,recordId,{kind,status,keyword})));
  }
  if(p===adminRoot+'/referral-options'&&m==='GET'){
   const keyword=(url.searchParams.get('keyword')||'').trim();
   if(keyword.length>60)policy.fail('CHARITY_FILTER','请输入不超过60字的项目、机构或地区');
   return send(pageOf(await repo.charityReferralOptions(offset(),keyword,requireVerification)));
  }
  if(m==='GET'&&parts[6]==='receipts'&&parts.length===7&&['requests','participations'].includes(parts[4])&&uuid(id))
   return send(await repo.charityCaseReceipts(id,parts[4],offset()));
  if(p===adminRoot+'/report'&&m==='GET'){
   const projectId=url.searchParams.get('projectId')||null;
   if(projectId&&!uuid(projectId))policy.fail('CHARITY_PROJECT','无效的公益项目编号');
   const start=offset();
   const {events,...report}=await repo.charityAuditReport(projectId,start);
   return send({...report,enabled,page:1+start/20,events:pageOf(events)});
  }
  if(parts.length===7&&parts[4]==='projects'&&parts[6]==='ballots'&&uuid(id)&&m==='GET'){
   const state=url.searchParams.get('state')||null;
   if(state&&!['counted','flagged','confirmed','void'].includes(state))policy.fail('CHARITY_BALLOT_REVIEW','不支持的票务复核状态');
   const items=await repo.charityBallots(id,offset(),state);
   return send(pageOf(items.map(item=>({...item,label:policy.voteChoices[item.choice]}))));
  }
  if(uuid(id)&&parts.length===7&&m==='POST'){
   if(parts[4]==='projects'&&parts[6]==='institution'){
    const value=await body(req);
    policy.fields(value,['institutionId','confirmed']);
    if(value.confirmed!==true||!uuid(value.institutionId))policy.fail('CHARITY_INSTITUTION_REQUIRED','请核对并确认合作机构档案');
    return send({item:await repo.charityLinkInstitution(id,value.institutionId,session.accountId)});
   }
   if(parts[4]==='projects'&&parts[6]==='publication'){
    const value=await body(req);
    policy.fields(value,['paused','revision','note','verificationReference','confirmed']);
    if(value.confirmed!==true||typeof value.paused!=='boolean'||typeof value.revision!=='string'||!/^(0|[1-9]\d{0,18})$/.test(value.revision))
     policy.fail('CHARITY_PUBLICATION','请核对当前公示状态并确认操作');
    const trust=require('./trust-policy');
    const verificationReference=value.paused?null:trust.reference(value.verificationReference);
    return send({item:await repo.charitySetPublication(id,{paused:value.paused,revision:value.revision,
     note:trust.note(value.note),verificationReference},session.accountId,requirePublicVerification)});
   }
   if(parts[4]==='projects'&&parts[6]==='verification'){
    const value=await body(req);
    policy.fields(value,['verificationReference','confirmed']);
    if(value.confirmed!==true)policy.fail('CHARITY_CONFIRMATION','请确认已核验机构资质、合作授权和项目公示资料');
    const reference=require('./trust-policy').reference(value.verificationReference);
    return send({item:await repo.charityVerifyProject(id,reference,session.accountId)});
   }
   if(parts[4]==='projects'&&parts[6]==='volunteer-intake'){
    const value=await body(req);
    policy.fields(value,['open','confirmed']);
    if(typeof value.open!=='boolean'||value.confirmed!==true)policy.fail('CHARITY_CONFIRMATION','请确认已核对机构报名安排');
    return send({item:await repo.charitySetVolunteerIntake(id,value.open,session.accountId)});
   }
   if(parts[4]==='participations'&&parts[6]==='review')
    return send({item:await repo.charityReviewParticipation(id,policy.participationReview(await body(req)),session.accountId)});
   if(parts[4]==='projects'&&['statement-preview','statement-publish'].includes(parts[6])){
    const preview=parts[6]==='statement-preview';
    return send(await repo.charityStatement(id,policy.statement(await body(req)),session.accountId,preview));
   }
   if(parts[4]==='projects'&&parts[6]==='ledger')
    return send({item:await repo.charityAppend(id,policy.ledger(await body(req)),session.accountId)},201);
   if(parts[4]==='projects'&&parts[6]==='close')
    return send({item:await repo.charityClose(id,policy.outcome(await body(req)),session.accountId)});
   if(parts[4]==='requests'&&parts[6]==='review'){
    const review=policy.review(await body(req));
    return send({item:await repo.charityReview(id,review,session.accountId,requireVerification)});
   }
   if(parts[4]==='ballots'&&parts[6]==='review')
    return send({item:await repo.charityReviewBallot(id,policy.ballotReview(await body(req)),session.accountId)});
  }
 }
 policy.fail('NOT_FOUND','公益接口不存在',404);
}
module.exports={charityRoutes};
