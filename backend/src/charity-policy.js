'use strict';
const {isIP}=require('node:net');
const {ApiError,validCalendarDate,uuid}=require('./rules');
const aidKinds=Object.freeze({living:'生活困难',medical:'医疗困难',school:'教育困难',elder:'老人救助',disability:'残障援助',emergency:'突发灾害',public:'公共公益',child:'儿童援助',environment:'环境保护',other:'其他公益'});
const feedbackKinds=Object.freeze({finance:'资金问题反馈',execution:'项目执行反馈',violation:'违规举报',suggestion:'意见建议'});
const voteChoices=Object.freeze({elder:'困难老人生活援助',school:'困难儿童教育援助',infrastructure:'乡村公共设施改善',emergency:'困难家庭应急救助'});
const localCalendarDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
const fail=(code,message,status=400)=>{throw new ApiError(status,code,message);};

function fields(input,allowed){
 if(Object.keys(input).some(key=>!allowed.includes(key)))fail('CHARITY_FIELDS','公益表单含有不支持的字段');
}
function text(value,limit,min=1){
 if(typeof value!=='string'||value.trim().length<min||value.trim().length>limit||
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))fail('CHARITY_TEXT','请检查公益资料的文字和长度');
 return value.trim();
}
function publicUrl(value){
 const raw=text(value,600);
 let url;
 try{url=new URL(raw);}catch{fail('CHARITY_URL','请输入完整的官方 HTTPS 地址');}
 if(url.protocol!=='https:'||url.username||url.password||url.port||!url.hostname.includes('.')||
  isIP(url.hostname)||/\.(?:local|internal|localhost)$/.test(url.hostname)||url.hostname.endsWith('.'))
  fail('CHARITY_URL','仅支持公开的官方 HTTPS 地址');
 return url.href;
}
function agreement(input){
 if(input.confirmed!==true)fail('CHARITY_CONFIRMATION','请确认已线下核验合作主体与公开资料');
}
function fundraisingOrigins(values){
 return [...new Set(values.map(value=>{
  const url=new URL(publicUrl(value));
  if(url.href!==url.origin+'/')fail('CHARITY_URL','募捐渠道配置应填写 HTTPS 站点地址');
  return url.origin;
 }))];
}
function project(input,approvedOrigins=null,requireVerification=false,requireInstitution=false){
 fields(input,['title','purpose','partner','institutionId','source','partnerUrl','donationUrl','aidRegion','coverUrl','goalCents','categoryCode','verificationReference','confirmed']);
 agreement(input);
 const verificationReference=input.verificationReference?require('./trust-policy').reference(input.verificationReference):null;
 if(requireVerification&&!verificationReference)fail('CHARITY_VERIFICATION_REFERENCE','请填写机构资质、合作授权与项目核验工单编号');
 const partnerUrl=publicUrl(input.partnerUrl),donationUrl=input.donationUrl?publicUrl(input.donationUrl):null;
 const institutionId=input.institutionId||null;
 if((requireInstitution||institutionId)&&!require('./rules').uuid(institutionId))fail('CHARITY_INSTITUTION_REQUIRED','请选择已核验的合作机构档案');
 if(donationUrl){
  const origin=new URL(donationUrl).origin;
  if(approvedOrigins?!approvedOrigins.includes(origin):origin!==new URL(partnerUrl).origin)
   fail('CHARITY_URL','捐助入口须使用已核验并获准接入的官方渠道');
 }
 const coverUrl=input.coverUrl?publicUrl(input.coverUrl):null;
 if(coverUrl&&new URL(coverUrl).origin!==new URL(partnerUrl).origin)fail('CHARITY_COVER','项目封面请使用已核验机构同源的公开图片');
 const goalCents=input.goalCents??null,categoryCode=input.categoryCode||null;
 if(goalCents!==null&&(!Number.isSafeInteger(goalCents)||goalCents<1||goalCents>100000000000))fail('CHARITY_GOAL','核对目标金额');
 if(categoryCode&&(typeof categoryCode!=='string'||!Object.hasOwn(aidKinds,categoryCode)))fail('CHARITY_PURPOSE','请选择已定义的公益类型');
 return {coverUrl,goalCents,categoryCode,verificationReference,institutionId,title:text(input.title,80),purpose:text(input.purpose,500,8),partner:institutionId?null:text(input.partner,120),
  source:text(input.source,240,4),partnerUrl,donationUrl,aidRegion:input.aidRegion?text(input.aidRegion,60):null};
}
function institution(input,editing=false){
 fields(input,editing?['revision','verificationReference','validUntil','suspended','note','confirmed']:
  ['name','officialOrigin','verificationReference','validUntil','confirmed']);
 agreement(input);
 const trust=require('./trust-policy'),validUntil=()=>trust.future(input.validUntil,1462);
 if(!editing)return {name:text(input.name,120,2),officialOrigin:fundraisingOrigins([input.officialOrigin])[0],
  verificationReference:trust.reference(input.verificationReference),validUntil:validUntil()};
 if(!Number.isSafeInteger(input.revision)||input.revision<1||typeof input.suspended!=='boolean')
  fail('CHARITY_INSTITUTION_CHANGED','请核对机构状态与版本');
 return {revision:input.revision,suspended:input.suspended,note:trust.note(input.note),
  ...(input.suspended?{}:{verificationReference:trust.reference(input.verificationReference),validUntil:validUntil()})};
}
function outcome(input){
 fields(input,['result','resultUrl','confirmed']);
 agreement(input);
 return {result:text(input.result,600,8),resultUrl:publicUrl(input.resultUrl)};
}
function ledger(input){
 fields(input,['kind','amountCents','reference','relatedReference','receiptReference','purposeCode','description','evidenceUrl','occurredOn','confirmed']);
 agreement(input);
 if(!['receipt','expense','commitment','release','refund'].includes(input.kind)||!Number.isSafeInteger(input.amountCents)||
  input.amountCents<1||input.amountCents>100000000000||!validCalendarDate(input.occurredOn)||
  input.occurredOn>localCalendarDate.format(new Date()))fail('CHARITY_LEDGER','流水类型、金额或日期无效');
 const relatedReference=input.relatedReference?text(input.relatedReference,80):null;
 if((input.kind==='release'&&!relatedReference)||(relatedReference&&!['release','expense'].includes(input.kind)))
  fail('CHARITY_COMMITMENT','关联承诺编号仅用于拨付和解除承诺，解除时必填');
 const receiptReference=input.receiptReference?text(input.receiptReference,80):null;
 if(input.kind==='refund'&&!receiptReference||input.kind!=='refund'&&receiptReference)
  fail('CHARITY_STATEMENT_REFUND','退款须填写对应原收入的公示编号');
 const purposeCode=input.purposeCode||null;
 if(purposeCode&&(input.kind!=='expense'||typeof purposeCode!=='string'||!Object.hasOwn(aidKinds,purposeCode)))
  fail('CHARITY_PURPOSE','用途分类仅用于支出，请选择已定义的公益用途');
 return {kind:input.kind,amountCents:input.amountCents,reference:text(input.reference,80),relatedReference,receiptReference,
  purposeCode,description:text(input.description,240,4),evidenceUrl:publicUrl(input.evidenceUrl),occurredOn:input.occurredOn};
}
function statement(input){
 fields(input,['records','previewDigest','confirmed']);
 if(!Array.isArray(input.records)||!input.records.length||input.records.length>20||
    input.previewDigest!==undefined&&(typeof input.previewDigest!=='string'||!/^[0-9a-f]{64}$/.test(input.previewDigest)))
  fail('CHARITY_STATEMENT','每批提交 1 至 20 条机构对账流水');
 const records=input.records.map(record=>{
  if(!record||typeof record!=='object'||Array.isArray(record))fail('CHARITY_STATEMENT','请填写有效的对账流水');
  fields(record,['kind','amountCents','reference','receiptReference','description','evidenceUrl','occurredOn']);
  const {receiptReference,...entry}=record;
  if(!['receipt','refund'].includes(entry.kind)||typeof entry.reference!=='string'||
     !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(entry.reference)||
     entry.kind==='refund'&&(typeof receiptReference!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(receiptReference))||
     entry.kind==='receipt'&&receiptReference!=null)
   fail('CHARITY_STATEMENT','收入与退款须填写脱敏的公示编号，退款须关联原收入编号');
  const normalized=ledger({...entry,receiptReference,description:safeNote(entry.description,240,4),confirmed:true});
  const url=new URL(normalized.evidenceUrl);
  if(url.search||url.hash)fail('CHARITY_STATEMENT','请使用无需登录且不含查询参数的机构公开凭证地址');
  return normalized;
 });
 if(new Set(records.map(record=>record.reference)).size!==records.length)
  fail('CHARITY_STATEMENT','同一批次不能重复填写公示编号');
 return {records,previewDigest:input.previewDigest,confirmed:input.confirmed===true};
}
function safeNote(value,limit=240,min=8){
 const note=text(value,limit,min);
 if(/[0-9][0-9\s-]{7,}[0-9Xx]|[^\s@]+@[^\s@]+\.[^\s@]+/.test(note))
  fail('CHARITY_PRIVATE_TEXT','请移除联系电话、证件号码、邮箱或账户号');
 return note;
}
function request(input){
 fields(input,['kind','reason','consent','feedbackType','aidFor','aidMethod','title','description','regionCode','urgency','supportDetail','contact']);
 if(input.consent!==true)fail('CHARITY_CONSENT','请先确认申请信息使用范围');
 if(input.kind==='aid'&&typeof input.reason==='string'&&Object.hasOwn(aidKinds,input.reason)){
  if(input.feedbackType!==undefined||input.contact!==undefined)fail('CHARITY_REQUEST','请选择受理事项');
  const hasDetails=['aidFor','aidMethod','title','description','regionCode','urgency','supportDetail'].some(key=>input[key]!==undefined);
  if(!hasDetails)return {kind:'aid',reason:input.reason};
  if(!['self','other'].includes(input.aidFor)||!['funds','supplies','services'].includes(input.aidMethod))fail('CHARITY_REQUEST','请选择援助对象和所需援助方式');
  const title=input.title?safeNote(input.title,60,4):aidKinds[input.reason]+'需求',description=safeNote(input.description,500);
  const metadata=['regionCode','urgency','supportDetail'].some(key=>input[key]!==undefined);
  if(metadata){
   const district=typeof input.regionCode==='string'&&require('./geography').findDistrict(input.regionCode);
   if(district?.cityCode!=='420600'||!['normal','week','three-days'].includes(input.urgency))
    fail('CHARITY_AID_DETAILS','请选择襄阳所在地区和紧急程度');
   const supportDetail=safeNote(input.supportDetail,300,2);
   return {kind:'aid',reason:input.reason,details:{aidFor:input.aidFor,aidMethod:input.aidMethod,title,description,
    regionCode:district.code,regionName:district.name,urgency:input.urgency,supportDetail}};
  }
  return {kind:'aid',reason:input.reason,details:{aidFor:input.aidFor,aidMethod:input.aidMethod,title,description}};
 }
 if(input.kind!=='oversight'||['aidFor','aidMethod','title','description','regionCode','urgency','supportDetail'].some(key=>input[key]!==undefined))fail('CHARITY_REQUEST','请选择受理事项');
 const feedbackType=input.feedbackType??'suggestion';
 if(typeof feedbackType!=='string'||!Object.hasOwn(feedbackKinds,feedbackType))fail('CHARITY_REQUEST','请选择反馈类型');
 const contact=input.contact?text(input.contact,100):'';
 if(contact&&!/^(?:1[3-9]\d{9}|[\w.!#$%&'*+/=?^{}|~-]+@[a-zA-Z\d](?:[a-zA-Z\d-]*[a-zA-Z\d])?(?:\.[a-zA-Z\d](?:[a-zA-Z\d-]*[a-zA-Z\d])?)+)$/.test(contact))
  fail('CHARITY_CONTACT','请输入正确的手机号或电子邮箱');
 return {kind:'oversight',reason:safeNote(input.reason,500),details:{feedbackType,...(contact?{contact}:{})}};
}
function proposal(input){
 fields(input,['purposeCode','reason','consent']);
 if(input.consent!==true)fail('CHARITY_CONSENT','请确认建议的使用范围');
 if(typeof input.purposeCode!=='string'||!Object.hasOwn(aidKinds,input.purposeCode))
  fail('CHARITY_PURPOSE','请选择公益用途类别');
 return {purposeCode:input.purposeCode,reason:safeNote(input.reason)};
}
function review(input){
 fields(input,['status','response','revision','relatedProjectId','matchedProjectId','confirmed']);
 if(!['referred','answered','closed','accepted','rejected','supplement_required','fulfilled'].includes(input.status)||!Number.isSafeInteger(input.revision)||input.revision<1)
  fail('CHARITY_REVIEW','处理状态或版本无效');
 const relatedProjectId=input.relatedProjectId??'';
 if(relatedProjectId!==''&&(input.status!=='accepted'||typeof relatedProjectId!=='string'||!uuid(relatedProjectId)))
  fail('CHARITY_PROJECT','仅可将已采纳提议关联到有效的公益项目');
 const matchedProjectId=input.matchedProjectId||null;
 if(matchedProjectId&&(typeof matchedProjectId!=='string'||!uuid(matchedProjectId)||input.status!=='referred'))fail('CHARITY_PROJECT','请为转介选择有效的受理项目');
 if(input.status==='fulfilled')agreement(input);
 const response=['supplement_required','fulfilled'].includes(input.status)?safeNote(input.response,400):text(input.response,400,8);
 return {matchedProjectId,status:input.status,response,revision:input.revision,relatedProjectId:relatedProjectId||null};
}

function aidUpdate(input){
 fields(input,['action','revision','note','confirmed']);
 if(!['supplemented','confirmed','delivery_issue'].includes(input.action)||!Number.isSafeInteger(input.revision)||input.revision<1)
  fail('CHARITY_REVIEW','请选择有效的处理操作');
 if(input.action==='confirmed'&&input.confirmed!==true)fail('CHARITY_CONFIRMATION','请确认已实际收到援助');
 return {action:input.action,revision:input.revision,note:input.action==='confirmed'?null:safeNote(input.note,400)};
}

function participation(input){
 fields(input,['projectId','kind','reference','note','consent']);
 if(input.consent!==true)fail('CHARITY_CONSENT','请确认授权机构核对本条参与记录');
 if(!uuid(input.projectId)||!['donation','volunteer'].includes(input.kind))fail('CHARITY_REQUEST','请选择项目和参与类型');
 let reference=null;
 if(input.kind==='donation'){
  reference=typeof input.reference==='string'?input.reference.trim().toUpperCase():'';
  if(!/^[A-Z0-9][A-Z0-9_-]{3,79}$/.test(reference)||/^(?:1[3-9]\d{9}|\d{17}[0-9X])$/.test(reference))
   fail('CHARITY_RECEIPT','请输入机构提供的凭证编号，请勿填写身份证、手机号或支付账户');
 }else if(input.reference)fail('CHARITY_RECEIPT','志愿申请无需凭证编号');
 return {projectId:input.projectId,kind:input.kind,reference,note:safeNote(input.note,240,4)};
}

function participationReview(input){
 fields(input,['status','revision','response','confirmed','amountCents','minutes','occurredOn']);
 if(!['accepted','verified','rejected'].includes(input.status)||!Number.isSafeInteger(input.revision)||input.revision<1)
  fail('CHARITY_REVIEW','请核对参与记录及处理状态');
 if(input.status==='verified')agreement(input);
 const occurredOn=input.occurredOn??null;
 const today=new Date(Date.now()+8*60*60*1000).toISOString().slice(0,10);
 if(input.status==='verified'?typeof occurredOn!=='string'||!validCalendarDate(occurredOn)||occurredOn>today:occurredOn!==null)
  fail('CHARITY_PARTICIPATION','请填写已实际发生的捐助或服务日期');
 const amountCents=input.amountCents??null,minutes=input.minutes??null;
 if(input.status==='verified'?(amountCents===null)===(minutes===null):amountCents!==null||minutes!==null)
  fail('CHARITY_PARTICIPATION','仅可在确认记录时填写一种核验结果');
 if(amountCents!==null&&(!Number.isSafeInteger(amountCents)||amountCents<1||amountCents>100000000000)||
    minutes!==null&&(!Number.isSafeInteger(minutes)||minutes<1||minutes>525600))fail('CHARITY_PARTICIPATION','请核对金额或服务分钟数');
 return {status:input.status,revision:input.revision,response:safeNote(input.response,400),amountCents,minutes,occurredOn};
}
function ballotReview(input){
 fields(input,['status','reason','revision']);
 if(!['flagged','confirmed','void'].includes(input.status)||!Number.isSafeInteger(input.revision)||input.revision<1)
  fail('CHARITY_BALLOT_REVIEW','投票复核状态或版本无效');
 return {status:input.status,reason:safeNote(input.reason,320),revision:input.revision};
}
module.exports={aidKinds,feedbackKinds,voteChoices,fail,fields,fundraisingOrigins,project,institution,outcome,ledger,statement,request,proposal,review,ballotReview,aidUpdate,participation,participationReview};
