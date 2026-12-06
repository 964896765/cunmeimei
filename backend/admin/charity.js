'use strict';
const charityRoot='/admin/api/charity';
const charityConsole=document.getElementById('charity-console');
const charityStatus={submitted:'待处理',supplement_required:'待补充',supplemented:'已补充',referred:'已转介',fulfilled:'交付待确认',delivery_issue:'交付有异议',confirmed:'已确认收到',answered:'已答复',closed:'已结案',withdrawn:'已撤回',accepted:'已采纳',rejected:'未采纳'};
const participationStatus={submitted:'待核验',accepted:'已接受报名',verified:'机构已核验',rejected:'未通过',withdrawn:'已撤回'};
const charityAid={living:'生活困难',medical:'医疗困难',school:'教育困难',elder:'老人救助',disability:'残障援助',emergency:'突发灾害',public:'乡村建设',child:'儿童援助',environment:'环境保护',other:'其他公益'};
const charityRequestKinds={aid:'援助申请',oversight:'监督反馈',proposal:'公益用途建议'};
const charityBallotStates={counted:'已计入',flagged:'待复核，暂计入',confirmed:'复核通过',void:'未计入'};
const charityOperations={project_opened:'登记项目',statement_published:'发布机构对账批次',project_verification_recorded:'补录项目核验工单',project_publication_paused:'暂停项目公示',project_publication_resumed:'复核恢复公示',project_closed:'项目结项',ledger_appended:'公示流水',vote_cast:'已投票',
 vote_flagged:'集中投票提示',vote_reviewed:'人工复核选票',request_submitted:'提交申请或反馈',proposal_submitted:'提交用途建议',
 request_reviewed:'处理公益记录',request_withdrawn:'撤回公益记录'};
Object.assign(charityOperations,{institution_registered:'登记机构',institution_suspended:'暂停机构公示',
 institution_reverified:'复核机构',project_institution_linked:'关联项目机构',
 aid_supplemented:'补充援助说明',aid_delivery_issue:'提出交付异议',aid_confirmed:'确认收到援助',
 donation_verified:'核验机构捐助凭证',volunteer_verified:'核验实际志愿服务',
 participation_submitted:'提交参与记录',participation_reviewed:'核验参与记录',participation_withdrawn:'撤回参与记录'});
let charityVersion=0;
let charityOpenBallots=null;
let openCharityProject='';
let activeCharitySection='projects';
const charitySections={projects:'项目与账本',institutions:'机构档案',requests:'援助与监督',participations:'捐助与志愿',audit:'审计报表'};
const charityPages={projects:1,institutions:1,requests:1,participations:1};
const charityQueries={projects:'',institutions:'',requests:'',participations:''};
let charityRequestFilters={kind:'',status:'',keyword:''};

function charityForm(fields,label,submit,after=loadCharityConsole){
 const form=cell('form','','card'),inputs={},session=csrf;
 for(const [name,title,type='text',options] of fields){
  if(type==='referral'){
   const picker=charityReferralPicker(title,session);
   inputs[name.replace(/\?$/,'')]=picker.input;
   form.append(picker.root);
   continue;
  }
  const row=cell('label',title),input=document.createElement(type==='select'?'select':type==='textarea'?'textarea':'input');
  if(input.tagName==='INPUT')input.type=type;
  if(type==='select')for(const [value,text] of Object.entries(options)){
   const option=cell('option',text);option.value=value;input.append(option);
  }
  input.required=!name.endsWith('?');
  inputs[name.replace(/\?$/,'')]=input;
  row.append(input);
  form.append(row);
 }
 const picker=form.querySelector('.charity-referral-picker');
 if(picker){
  const sync=()=>{
   picker.hidden=inputs.status.value!=='referred';
  };
  inputs.status.addEventListener('change',sync);sync();
 }
 const save=cell('button',label);
 save.type='submit';
 form.append(save);
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(save.disabled||session!==csrf||charityConsole.hidden)return;
  save.disabled=true;
  try{
   const data=Object.fromEntries(Object.entries(inputs).map(([name,input])=>[name,input.type==='checkbox'?input.checked:input.value.trim()]));
   if(picker&&data.status!=='referred')delete data.matchedProjectId;
   await submit(data);
   if(session===csrf){notify('已保存');await after();}
  }catch(error){
   if(session===csrf){
    notify(error.message);
    if(error.status===409)await after().catch(()=>{});
   }
  }finally{save.disabled=false;}
 });
 return form;
}
function charityReferralPicker(title,session){
 const root=cell('details','','charity-referral-picker'),input=cell('input');
 input.type='hidden';
 const search=cell('input');search.type='search';search.maxLength=60;search.placeholder='项目、机构或受理地区';
 const chosen=cell('p','尚未选择项目','muted'),list=cell('div');
 const searchBox=cell('div','','actions');searchBox.append(search,button('查询项目',()=>load(1)));
 root.append(cell('summary',title),input,chosen,searchBox,list);
 let generation=0;
 search.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();load(1);}});
 async function load(page){
  const attempt=++generation,live=()=>session===csrf&&root.isConnected&&attempt===generation;
  workspaceNotice(list,'正在查找可受理项目…');
  try{
   const data=await api(charityRoot+'/referral-options?'+new URLSearchParams({page,keyword:search.value.trim()}));
   if(!live())return;
   if(!data.items.length){
    workspaceNotice(list,'暂无符合条件且可受理的项目。');
   }else{
    const options=cell('ul','','charity-referral-options');
    for(const item of data.items){
     const row=cell('li'),summary=cell('div');
     summary.append(cell('strong',item.title),cell('p',item.partner+' · '+item.aidRegion));
     row.append(summary,button('选择此项目',()=>{
      input.value=item.id;chosen.textContent='已选 '+item.title+' · '+item.partner;root.open=false;
     }));
     options.append(row);
    }
    list.replaceChildren(options);
   }
   followupPages(list,page,data.hasMore,load);
  }catch(error){if(live())workspaceNotice(list,error.message,()=>load(page));}
 }
 root.addEventListener('toggle',()=>{if(root.open&&!list.childNodes.length)load(1);});
 const clear=button('清除项目',()=>{input.value='';chosen.textContent='尚未选择项目';});
 searchBox.append(clear);
 return {root,input};
}
function charityMoney(cents){
 const value=String(cents).padStart(3,'0');
 return '¥'+value.slice(0,-2)+'.'+value.slice(-2);
}
const charityTime=value=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
const charityValidUntil=date=>date+'T23:59:59+08:00';
function charityInstitutionCard(item){
 const card=cell('article','','card'),route=charityRoot+'/institutions/'+item.id;
 card.append(cell('h4',item.name),cell('p','机构编号 '+item.id,'muted'),cell('p',item.officialOrigin),
  cell('p',(item.current?'有效':item.suspended?'已暂停':'已过期')+' · 有效期至 '+charityTime(item.validUntil)));
 const renew=cell('details');
 renew.append(cell('summary','复核有效期'),charityForm([
  ['verificationReference','新的核验工单号'],['validUntil','资质与合作授权有效期','date'],
  ['note','复核依据','textarea'],['confirmed','已核实机构资质和合作授权','checkbox']
 ],'保存复核结果',data=>api(route,'PUT',{...data,validUntil:charityValidUntil(data.validUntil),revision:item.revision,suspended:false})));
 card.append(renew);
 if(!item.suspended){
  const suspend=cell('details');
  suspend.append(cell('summary','暂停机构公示'),cell('p','机构关联的项目与账本将暂停公开，原记录仍可办理。'),
   charityForm([['note','暂停原因','textarea'],['confirmed','确认暂停该机构公示','checkbox']],
    '暂停机构',data=>api(route,'PUT',{...data,revision:item.revision,suspended:true})));
  card.append(suspend);
 }
 return card;
}
function charityBallotPanel(project){
 const panel=cell('details'),body=cell('div'),filter=document.createElement('select');
 filter.setAttribute('aria-label','筛选票务状态');
 for(const [value,label] of Object.entries({'':'全部选票',...charityBallotStates})){
  const option=cell('option',label);option.value=value;filter.append(option);
 }
 let version=0;
 async function load(page=1){
  const request=++version;
  const response=await api(charityRoot+'/projects/'+project.id+'/ballots?page='+page+'&state='+encodeURIComponent(filter.value));
  if(!panel.isConnected||!panel.open||request!==version)return;
  body.replaceChildren();
  if(!response.items.length)body.append(cell('p','暂无符合条件的选票','muted'));
  for(const ballot of response.items){
   const row=cell('article','','card');
   row.append(cell('p',ballot.label+' · '+charityBallotStates[ballot.reviewState]),
    cell('p',charityTime(ballot.createdAt)+' · 票号 '+ballot.id,'muted'));
   if(ballot.signal==='same_choice_burst')row.append(cell('p',ballot.reviewState==='flagged'?'集中投票提示，请结合证据核实。':'曾触发集中投票提示。','muted'));
   const actions={counted:{flagged:'标记待复核'},flagged:{confirmed:'复核通过，计入',void:'确认无效，剔除'},
    confirmed:{flagged:'重新标记待复核'},void:{confirmed:'纠正结果，恢复计票'}};
   row.append(charityForm([
    ['status','复核操作','select',actions[ballot.reviewState]],['reason','经核验的依据或纠正原因（请脱敏）','textarea']
   ],'保存复核结果',data=>api(charityRoot+'/ballots/'+ballot.id+'/review','POST',{...data,revision:ballot.revision})));
   body.append(row);
  }
  charityPanelPaging(body,page,response.hasMore,load);
 }
 const fetchVotes=()=>load().catch(error=>notify(error.message));
 filter.value=charityOpenBallots?.id===project.id?charityOpenBallots.state:project.voteReviewCounts?.flagged?'flagged':'';
 filter.addEventListener('change',()=>{charityOpenBallots={id:project.id,state:filter.value};fetchVotes();});
 panel.append(cell('summary','票务复核'),cell('p','集中投票仅提示复核；每次处理需填写依据并留痕。','muted'),filter,body);
 panel.addEventListener('toggle',()=>{
  if(!panel.isConnected)return;
  if(panel.open){charityOpenBallots={id:project.id,state:filter.value};fetchVotes();}
  else if(charityOpenBallots?.id===project.id)charityOpenBallots=null;
 });
 panel.open=charityOpenBallots?.id===project.id;
 return panel;
}
function charityPanelPaging(root,page,hasMore,load){
 const paging=cell('div','','actions');
 if(page>1)paging.append(button('上一页',()=>load(page-1)));
 if(hasMore)paging.append(button('下一页',()=>load(page+1)));
 if(paging.childElementCount)root.append(paging);
}
function charityDownloadReport(report){
 const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json;charset=utf-8'}));
 const link=document.createElement('a');
 link.href=url;link.download='公益审计-'+(report.project?.id||'全部项目')+'-第'+report.page+'页.json';
 document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function charityReportPanel(project){
 const panel=cell('details'),body=cell('div');
 let version=0;
 async function load(page=1){
  const request=++version;
  const report=await api(charityRoot+'/report?page='+page+(project?'&projectId='+project.id:''));
  if(!panel.isConnected||!panel.open||request!==version)return;
  const {ledger,votes,projects,requests,events}=report;
  body.replaceChildren(cell('p','统计截至 '+charityTime(report.generatedAt)+' · '+(report.enabled?'已开放公示':'筹备中'),'muted'),
   cell('p','项目 '+projects.total+' 个 · 进行中 '+projects.open+' 个 · 已结项 '+projects.closed+' 个'),
   cell('p','收入 '+charityMoney(ledger.receiptCents)+' · 支出 '+charityMoney(ledger.expenseCents)+' · 退款 '+charityMoney(ledger.refundCents||0)+
    ' · 待拨付 '+charityMoney(ledger.reservedCents)+' · 余额 '+charityMoney(ledger.balanceCents)),
   cell('p','流水 '+ledger.entries+' 条 · 未分类支出 '+ledger.unclassifiedExpenses+' 条'),
   cell('p','待复核 '+(votes.flagged||0)+' 票 · 复核通过 '+(votes.confirmed||0)+' 票 · 未计入 '+(votes.void||0)+' 票'));
  for(const item of requests){
   body.append(cell('p',charityRequestKinds[item.kind]+' · '+charityStatus[item.status]+' '+item.total+' 条'));
  }
  body.append(button('下载本页报表 JSON',()=>charityDownloadReport(report)),cell('h4','审计事件'));
  if(!events.items.length)body.append(cell('p','暂无审计事件','muted'));
  for(const event of events.items){
   const row=cell('article','','card');
   row.append(cell('p',charityOperations[event.operation]||event.operation),
    cell('p',charityTime(event.createdAt)+' · 记录 '+event.recordId,'muted'));
   if(event.adminId)row.append(cell('p','处理账号 '+event.adminId,'muted'));
   const {reference,from,to,note,purposeCode,verificationReference,created,duplicates}=event.detail;
   if(verificationReference)row.append(cell('p','内部核验工单 '+verificationReference));
   if(created!==undefined)row.append(cell('p','本批发布 '+created+' 条 · 已公示 '+duplicates+' 条'));
   const status=value=>charityBallotStates[value]||charityStatus[value]||value;
   if(reference)row.append(cell('p','凭证 '+reference+(purposeCode?' · '+charityAid[purposeCode]:'')));
   if(from&&to)row.append(cell('p',status(from)+' → '+status(to)));
   if(note)row.append(cell('p','复核依据 '+note));
   body.append(row);
  }
  charityPanelPaging(body,page,events.hasMore,load);
 }
 panel.append(cell('summary',project?'项目审计报表':'公益统计与合规审计'),body);
 panel.addEventListener('toggle',()=>{if(panel.open)load().catch(error=>notify(error.message));});
 return panel;
}
function charityStatementPanel(route){
 const panel=cell('details'),output=cell('div'),source=cell('textarea'),file=cell('input');
 source.setAttribute('aria-label','机构脱敏对账单 JSON');
 source.rows=6;
 file.type='file';file.accept='.json,application/json';file.setAttribute('aria-label','选择脱敏对账单 JSON 文件');
 const download=button('下载导入格式',()=>{
  const template={records:[{kind:'receipt',amountCents:null,reference:'',description:'',evidenceUrl:'',occurredOn:''}]};
  const url=URL.createObjectURL(new Blob([JSON.stringify(template,null,2)],{type:'application/json'}));
  const link=cell('a');link.href=url;link.download='公益对账导入格式.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 });
 let version=0;
 source.addEventListener('input',()=>{version++;output.replaceChildren();});
 file.addEventListener('change',async()=>{
  const selected=file.files?.[0],request=++version;
  file.value='';output.replaceChildren();
  if(!selected)return;
  if(selected.size>32*1024){notify('对账文件须小于 32 KB，请分批导入');return;}
  try{const contents=await selected.text();if(request===version)source.value=contents;}
  catch{notify('无法读取对账文件，请检查文件后重试');}
 });
 const preview=button('预览对账结果',async()=>{
  const request=++version;
  output.replaceChildren();
  const raw=source.value.trim();
  let statement;
  try{statement=JSON.parse(raw);}catch{throw Error('请粘贴有效的对账单 JSON');}
  const data=await api(route+'/statement-preview','POST',statement);
  if(request!==version||!panel.isConnected)return;
  output.append(cell('p','可发布 '+data.created+' 条，已公示 '+(data.items.length-data.created)+' 条'));
  for(const item of data.items){
   output.append(cell('p',(item.kind==='receipt'?'收入':'退款')+' · '+charityMoney(item.amountCents)+' · '+item.occurredOn+
    ' · '+item.reference+(item.receiptReference?' · 原收入 '+item.receiptReference:'')+(item.alreadyPublished?' · 已公示':'')),
    cell('p',item.description+' · '+item.evidenceUrl,'muted'));
  }
  if(data.created)output.append(charityForm([
   ['confirmed','已与机构出具的对账单核对，确认公开编号、资料及链接均已脱敏','checkbox']
  ],'确认发布这一批',confirmation=>api(route+'/statement-publish','POST',{records:statement.records,previewDigest:data.digest,confirmed:confirmation.confirmed})));
 });
 panel.append(cell('summary','机构对账批量公示'),cell('p','复制机构提供并已脱敏的收入和退款流水。每批最多 20 条，金额用分。退款记录填写 receiptReference 关联原收入公示编号。','muted'),
  download,file,source,preview,output);
 return panel;
}
function charityProjectCard(project,requireVerification){
 const article=cell('article','','project-record'),record=cell('details'),heading=cell('summary','','project-summary');
 const title=cell('span','','project-summary-title'),card=cell('div','','project-detail');
 const route=charityRoot+'/projects/'+project.id;
 title.append(cell('strong',project.title),cell('small',project.partner));
 const state=project.publicationPaused?'已暂停公示':project.status==='open'?'进行中':'已结项';
 heading.append(title,cell('span',state,'project-state'),
  cell('span','入账 '+charityMoney(project.receiptCents)+' · 支出 '+charityMoney(project.expenseCents),'project-finance'));
 record.append(heading,card);article.append(record);
 record.open=openCharityProject===project.id||charityQueries.projects.toLowerCase()===project.id;
 record.addEventListener('toggle',()=>{
  if(record.open)openCharityProject=project.id;
  else if(openCharityProject===project.id)openCharityProject='';
 });
 card.append(cell('p','项目编号 '+project.id,'muted'));
 if(project.institutionId)card.append(cell('p','机构编号 '+project.institutionId,'muted'));
 else{
  const link=cell('details');
  link.append(cell('summary','绑定既有项目的合作机构'),charityForm([
   ['institutionId','已核验机构编号'],['confirmed','已核对项目所载机构名称和官方域名','checkbox']
  ],'绑定机构档案',data=>api(route+'/institution','POST',data)));
  card.append(link);
 }
 const publication=cell('details');
 const paused=project.publicationPaused,action=paused?'恢复公示':'暂停公示';
 const publicationLabel=paused?'已暂停公示':project.institutionCurrent===false?'机构已暂停或过期':requireVerification&&!project.verified?'待项目核验':'允许公示';
 publication.append(cell('summary','项目公示 · '+publicationLabel));
 publication.append(cell('p',paused?'复核合作机构及当前公示资料后，可恢复项目与账本。':'暂停后将隐藏项目与公开账本，已提交记录仍可查看和处理。','muted'));
 if(!paused||project.verified||!requireVerification){
  const fields=[['note',paused?'复核情况':'暂停原因','textarea']];
  if(paused)fields.push(['verificationReference','复核工单号']);
  fields.push(['confirmed','确认'+action,'checkbox']);
  publication.append(charityForm(fields,action,data=>api(route+'/publication','POST',{
   ...data,paused:!paused,revision:project.publicationRevision
  })));
 }else publication.append(cell('p','登记项目核验工单后可恢复公示。','muted'));
 card.append(publication);
 const verificationStatus=project.verified?'已登记项目核验工单':
  requireVerification?'待核验，项目及账本暂不公示':'尚未登记项目核验';
 card.append(cell('p',verificationStatus,'muted'));
 if(!project.verified){
  const verification=cell('details');
  verification.append(cell('summary','登记项目核验'),charityForm([
   ['verificationReference','机构资质、合作授权与项目核验工单号'],
   ['confirmed','已核对机构资质、合作授权和项目公示资料','checkbox']
  ],'登记项目核验',data=>api(route+'/verification','POST',data)));
  card.append(verification);
 }
 if(project.status==='open'){
  const volunteer=cell('details');
  volunteer.append(cell('summary','志愿报名 · '+(project.volunteerOpen?'已开放':'未开放')),charityForm([
   ['open','志愿报名状态','select',project.volunteerOpen?{true:'开放报名',false:'暂停报名'}:{false:'暂停报名',true:'开放报名'}],
   ['confirmed','已核对机构的报名、安排和时长核验流程','checkbox']
  ],'更新志愿报名',data=>api(route+'/volunteer-intake','POST',{open:data.open==='true',confirmed:data.confirmed})));
  card.append(volunteer);
 }
 const deadline=project.voteEndsAt?charityTime(project.voteEndsAt):'随项目结项';
 const ballots=Object.values(project.voteTotals).reduce((total,count)=>total+count,0);
 card.append(cell('p',(project.voteOpen?'投票中':'投票已截止')+' · '+ballots+' 票 · 截止 '+deadline));
 card.append(charityBallotPanel(project),charityReportPanel(project));
 if(project.status==='closed'){card.append(cell('p',project.result),charityStatementPanel(route));return article;}
 const ledger=cell('details');
 ledger.append(cell('summary','追加公开流水'),charityForm([
  ['kind','流水类型','select',{receipt:'收入',expense:'支出',commitment:'承诺待拨付',release:'解除承诺',refund:'退款'}],['amount','金额（元）'],['occurredOn','发生日期','date'],
  ['purposeCode?','资金用途分类（仅支出填写）','select',{'':'请选择',...charityAid}],
  ['reference','脱敏后的公开凭证编号'],['description','公开的收支来源或资金用途'],['evidenceUrl','机构官网凭证地址','url'],
  ['relatedReference?','原承诺凭证编号（拨付或解除时填写）'],
  ['receiptReference?','原收入公示编号（退款必填）'],
  ['confirmed','我已核对机构账目、金额及公示资料的脱敏情况','checkbox']
 ],'发布流水',data=>{
  const {amount,...record}=data;
  if(!/^\d{1,9}(\.\d{1,2})?$/.test(amount))throw Error('请输入正确的金额');
  if(record.kind==='expense'&&!record.purposeCode)throw Error('请为支出选择用途分类');
  return api(route+'/ledger','POST',{...record,amountCents:Math.round(Number(amount)*100)});
 }));
 const close=cell('details');
 close.append(cell('summary','结项并公开结果'),charityForm([
  ['result','执行结果与余额去向','textarea'],['resultUrl','机构官网执行结果地址','url'],
  ['confirmed','我已确认项目结果和余额去向真实，公示内容已脱敏','checkbox']
 ],'确认结项',data=>api(route+'/close','POST',data)));
 card.append(ledger,charityStatementPanel(route),close);
 return article;
}
function charityRequestCard(item,after=loadCharityConsole){
 const card=cell('article','','card'),aid=item.kind==='aid';
 const subject=item.details?.title||(item.kind==='proposal'?charityAid[item.purposeCode]:item.projectTitle||'待匹配受理项目');
 card.append(cell('h3',charityRequestKinds[item.kind]+' · '+subject),
  cell('p',(aid?charityAid[item.reason]:item.reason)+' · '+charityStatus[item.status]),
  cell('p','办理编号 '+item.id,'muted'));
 if(item.response)card.append(cell('p',item.response));
 if(item.relatedProjectId||(aid&&item.projectId&&item.details?.title))card.append(cell('p','关联项目：'+item.projectTitle));
 const details=item.details;
 if(details?.feedbackType)card.append(cell('p',({finance:'资金问题反馈',execution:'项目执行反馈',violation:'违规举报',suggestion:'意见建议'})[details.feedbackType]));
 if(details?.contact)card.append(cell('p','申请人自愿提供的联系方式：'+details.contact));
 if(details?.regionName)card.append(cell('p','所在地区：'+details.regionName+' · '+({normal:'普通',week:'紧急（1周内）','three-days':'特急（3天内）'})[details.urgency]),cell('p',details.supportDetail));
 if(details?.aidFor)card.append(cell('p',(details.aidFor==='self'?'本人求助':'经授权代申请')+' · '+({funds:'资金',supplies:'物资',services:'服务'})[details.aidMethod]),cell('p',details.description));
 const mayLink=item.kind==='proposal'&&!item.relatedProjectId;
 const aidOptions={submitted:{supplement_required:'要求补充说明',referred:'登记转介',closed:'结案'},supplement_required:{closed:'结案'},
  referred:{...(item.projectId?{fulfilled:'登记实际交付'}:{referred:'补关联受理项目'}),supplement_required:'要求补充说明',closed:'结案'},delivery_issue:{fulfilled:'重新核对并登记交付',closed:'说明异议处理后结案'}};
 if(item.timeline?.length){
  const history=cell('details');history.append(cell('summary','办理时间线'));
  for(const event of item.timeline)history.append(cell('p',charityTime(event.createdAt)+' · '+charityStatus[event.action]+(event.note?' · '+event.note:'')));
  card.append(history);
 }
 const status=aid?aidOptions[item.status]:
  item.status==='submitted'?(item.kind==='proposal'?{accepted:'采纳',rejected:'未采纳'}:{answered:'已答复'}):
  mayLink&&item.status==='accepted'?{accepted:'关联已登记的项目'}:null;
 if(status){
  const fields=[['status','处理结果','select',status],['response','给申请人的答复与后续办理渠道','textarea']];
  if(aid&&!item.projectId&&status.referred)fields.push(['matchedProjectId?','选择实际受理项目','referral']);
  if(mayLink)fields.push([item.status==='accepted'?'relatedProjectId':'relatedProjectId?','已核验的项目编号。仅在采纳并落实项目时填写']);
  if(aid&&status.fulfilled)fields.push(['confirmed?','我已核对机构实际交付的时间与内容','checkbox']);
  card.append(charityForm(fields,'保存处理结果',data=>{
   if(data.status==='referred'&&item.status==='referred'&&!item.projectId&&!data.matchedProjectId)throw Error('请先选择实际受理项目');
   return api(charityRoot+'/requests/'+item.id+'/review','POST',{...data,revision:item.revision});
  },after));
 }
 card.append(charityReceiptPanel('requests',item.id));
 return card;
}
function charityParticipationCard(item,after=loadCharityConsole){
 const donation=item.kind==='donation',card=cell('article','','card');
 card.append(cell('h3',(donation?'捐助凭证':'志愿服务')+' · '+item.projectTitle),
  cell('p',item.partner+' · '+participationStatus[item.status]),cell('p','办理编号 '+item.id,'muted'),cell('p',item.note));
 if(item.reference)card.append(cell('p','机构凭证编号 '+item.reference));
 if(item.status==='verified')card.append(cell('p',item.occurredOn+' · '+(donation?charityMoney(item.amountCents):item.minutes+' 分钟')));
 if(item.response)card.append(cell('p',item.response));
 const choices=item.status==='submitted'?(donation?{verified:'确认机构凭证',rejected:'未通过'}:{accepted:'接受报名',rejected:'未通过'}):
  item.status==='accepted'?{verified:'确认实际服务时长',rejected:'取消或未完成'}:null;
 if(choices){
  const fields=[['status','处理结果','select',choices],['response','答复及机构查询指引','textarea']];
  if(choices.verified)fields.push(donation?['amount?','机构凭证金额（元）']:['minutes?','实际服务时长（分钟）'],['occurredOn?','捐助或实际服务日期','date'],['confirmed?','我已通过执行机构核验凭证或实际时长','checkbox']);
  card.append(charityForm(fields,'保存记录',({amount,minutes,occurredOn,...data})=>{
   if(data.status==='verified'&&donation&&!/^\d{1,9}(\.\d{1,2})?$/.test(amount||''))throw Error('请填写机构核验金额');
   if(data.status==='verified'&&!donation&&!/^\d{1,6}$/.test(minutes||''))throw Error('请填写实际服务分钟数');
   return api(charityRoot+'/participations/'+item.id+'/review','POST',{...data,revision:item.revision,
    ...(data.status==='verified'?{occurredOn,...(donation?{amountCents:Math.round(Number(amount)*100)}:{minutes:Number(minutes)})}:{})});
  },after));
 }
 card.append(charityReceiptPanel('participations',item.id));
 return card;
}
function charityReceiptPanel(scope,id){
 const session=csrf,details=cell('details'),root=cell('div');
 details.append(cell('summary','操作记录与用户回执'),root);
 let generation=0;
 async function load(page){
  const attempt=++generation,live=()=>session===csrf&&root.isConnected&&generation===attempt;
  workspaceNotice(root,'正在读取公益办理回执…');
  try{
   const data=await api(charityRoot+'/'+scope+'/'+encodeURIComponent(id)+'/receipts?page='+page);
   if(!live())return;
   root.replaceChildren(cell('h4','最近办理记录'));
   policyTable(root,['时间','事项','结果','办理人'],data.history.map(item=>[
    shortDate(item.createdAt),charityOperations[item.operation]||'办理进度',
    (scope==='requests'?charityStatus[item.status]:participationStatus[item.status])||'—',item.actor||'用户或历史记录'
   ]),'暂无办理记录。');
   root.append(cell('h4','用户站内回执'));
   const system=canAdmin('system');
   policyTable(root,['时间','通知','阅读状态',...(system?['操作']:[])],data.items.map(item=>[
    shortDate(item.createdAt),item.title,stateChip(item.readAt?'已读':'未读',item.readAt?'good':'wait'),
    ...(system?[button('核对投递',()=>openMessageReceipt(item.id))]:[])
   ]),'暂无用户通知。');
   followupPages(root,page,data.hasMore,load);
  }catch(error){if(live())workspaceNotice(root,error.message,()=>load(page));}
 }
 details.addEventListener('toggle',()=>{if(details.open)load(1);});
 return details;
}
let charitySelectedRecord='';
function charityListRecord(key,item){
 if(key==='projects')return [
  item.title,item.partner,stateChip(item.publicationPaused?'暂停公示':item.status==='open'?'进行中':'已结项',item.publicationPaused?'wait':'good'),
  charityMoney(item.receiptCents),charityMoney(item.expenseCents)
 ];
 if(key==='institutions')return [item.name,item.officialOrigin,shortDate(item.validUntil)];
 if(key==='requests')return [item.details?.title||item.projectTitle||charityAid[item.purposeCode]||'待匹配受理项目',charityRequestKinds[item.kind],
  recordChip(item.status,charityStatus[item.status]),shortDate(item.createdAt)];
 return [item.projectTitle,item.kind==='donation'?'捐助凭证':'志愿服务',item.partner,recordChip(item.status,participationStatus[item.status])];
}
const charityListColumns={
 projects:['项目名称','合作机构','状态','账本已入账','账本已支出'],
 institutions:['合作机构','官网','核验到期'],
 requests:['项目或办理事项','办理类型','办理状态','提交时间'],
 participations:['关联项目','参与方式','合作机构','核验状态']
};
function charityList(root,key,label,items,hasMore,render){
 root.append(cell('h3',label));
 const requests=key==='requests';
 const fieldLabel=requests?'检索办理记录':key==='institutions'?'机构编号':key==='projects'?'项目编号':'办理编号';
 const form=cell('form','','directory-search'),field=cell('label',fieldLabel),input=cell('input');
 form.dataset.directory=key;
 input.maxLength=requests?60:36;input.value=charityQueries[key]||(requests?charityRequestFilters.keyword:'');
 input.placeholder=requests?'申请名称、地区、项目、机构或编号':'输入完整'+fieldLabel;
 field.append(input);form.append(field);
 const filterKind=requests?policySelect(form,'办理类型',[['','全部类型'],...Object.entries(charityRequestKinds)],charityRequestFilters.kind):null;
 const filterStatus=requests?policySelect(form,'状态',[['','全部状态'],
  ...Object.entries(charityStatus).filter(([value])=>value!=='supplemented')],charityRequestFilters.status):null;
 const search=cell('button','查询');search.type='submit';
 form.append(search,button('查看全部',()=>{
  if(requests)charityRequestFilters={kind:'',status:'',keyword:''};
  charitySelectedRecord='';charityQueries[key]='';charityPages[key]=1;
  return loadCharityConsole();
 }));
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  const value=input.value.trim();
  const exact=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
  if(value&&!exact&&!requests){notify('请输入完整的'+fieldLabel);return;}
  if(requests)charityRequestFilters={kind:filterKind.value,status:filterStatus.value,keyword:exact?'':value};
  charitySelectedRecord='';charityQueries[key]=exact?value:'';charityPages[key]=1;
  try{await loadCharityConsole();}catch(error){notify(error.message);}
 });
 root.append(form);
 if(!items.length)root.append(cell('p','暂无符合条件的记录','muted'));
 const detail=cell('div','','charity-record-detail');
 function show(item,scroll=true){
  charitySelectedRecord=item.id;
  if(key==='projects')openCharityProject=item.id;
  const close=button('关闭详情',()=>{
   charitySelectedRecord='';openCharityProject='';detail.replaceChildren();
  });
  detail.replaceChildren(close,render(item));
  if(scroll)detail.scrollIntoView({block:'nearest'});
 }
 if(items.length)table(root,[...charityListColumns[key],'操作'],items,item=>[
  ...charityListRecord(key,item),button('查看详情',()=>show(item))
 ]);
 root.append(detail);
 const selected=items.find(item=>item.id===charitySelectedRecord||item.id===charityQueries[key].toLowerCase());
 if(selected)show(selected,false);
 const paging=cell('div','','actions');
 if(charityPages[key]>1)paging.append(button('上一页',()=>{charityPages[key]--;return loadCharityConsole();}));
 if(hasMore)paging.append(button('下一页',()=>{charityPages[key]++;return loadCharityConsole();}));
 root.append(paging);
}
function openCharityRecord(scope,id){
 if(charityConsole.hidden||!['requests','participations'].includes(scope))return;
 activeCharitySection=scope;
 if(scope==='requests')charityRequestFilters={kind:'',status:'',keyword:''};
 charitySelectedRecord=id;charityQueries[scope]=id;charityPages[scope]=1;
 activateWorkspace('charity-console',true);
 charityConsole.open=true;
 return loadCharityConsole();
}
function resetCharityConsole(){
 charityVersion++;
 charityOpenBallots=null;
 openCharityProject='';
 charitySelectedRecord='';
 activeCharitySection='projects';
 charityRequestFilters={kind:'',status:'',keyword:''};
 charityPages.projects=charityPages.institutions=charityPages.requests=charityPages.participations=1;
 charityQueries.projects=charityQueries.institutions=charityQueries.requests=charityQueries.participations='';
 charityConsole.hidden=!(currentAdminAccount&&canAdmin('charity'));
 document.getElementById('charity-nav').hidden=charityConsole.hidden;
 charityConsole.open=false;
 document.getElementById('charity-console-body').replaceChildren();
}
async function loadCharityConsole(){
 if(charityConsole.hidden||!charityConsole.open)return;
 const version=++charityVersion,root=document.getElementById('charity-console-body'),key=activeCharitySection;
 const tabs=cell('nav','','workspace-tabs');
 tabs.setAttribute('aria-label','爱心传递业务');
 for(const [id,label] of Object.entries(charitySections)){
  const control=button(label,()=>{
   if(activeCharitySection===id)return;
   activeCharitySection=id;charitySelectedRecord='';
   return loadCharityConsole();
  });
  control.dataset.charitySection=id;
  control.setAttribute('aria-pressed',String(id===key));
  tabs.append(control);
 }
 const content=cell('div','','charity-section-content');
 root.replaceChildren(tabs,content);
 if(key==='audit'){
  const report=charityReportPanel();
  content.append(report);report.open=true;
  return;
 }
 content.append(cell('p','正在读取…','muted'));
 let data;
 try{
  const params=new URLSearchParams({page:charityPages[key],q:charityQueries[key],
   ...(key==='requests'?charityRequestFilters:{})});
  data=await api(charityRoot+'/'+key+'?'+params);
 }catch(error){
  if(version===charityVersion)content.replaceChildren(cell('p',error.message),button('重试',loadCharityConsole));
  return;
 }
 if(version!==charityVersion||charityConsole.hidden)return;
 content.replaceChildren();
 if(key==='requests')return charityList(content,key,'办理记录',data.items,data.hasMore,charityRequestCard);
 if(key==='participations')return charityList(content,key,'参与记录',data.items,data.hasMore,charityParticipationCard);
 if(key==='institutions'){
  const create=cell('details');
  create.append(cell('summary','登记已核验机构'),charityForm([
   ['name','合作公益机构全称'],['officialOrigin','机构官网 HTTPS 站点地址','url'],
   ['verificationReference','机构资质及合作授权核验工单号'],['validUntil','资质与合作授权有效期','date'],
   ['confirmed','已核对机构资质、合作授权及官网归属','checkbox']
  ],'登记机构',data=>api(charityRoot+'/institutions','POST',{...data,validUntil:charityValidUntil(data.validUntil)})));
  content.append(create);
  return charityList(content,key,'合作机构',data.items,data.hasMore,charityInstitutionCard);
 }
 const projects=data;
 content.append(cell('p',projects.enabled?'小程序公益业务已开启，具体入口以项目状态为准。':
  projects.readOnly?'小程序仅公示已核验项目和账本。援助、捐助及其他参与入口暂停。':
  '小程序处于筹备阶段。可先在后台配置机构、项目和账本。','muted'));
 if(projects.fundraisingChannels===0)content.append(cell('p','未配置已核验的募捐渠道，小程序不会展示捐助链接。','muted'));
 const create=cell('details');
 create.append(cell('summary','配置合作机构与公益项目'),charityForm([
  ['title','项目名称'],['purpose','项目用途和受理条件','textarea'],
  ...(projects.institutionRequired?[['institutionId','机构档案编号（在机构档案页查看）']]:[['partner','合作公益机构全称'],['institutionId?','已登记机构编号']]),
  ['source','资金来源说明'],['partnerUrl','机构官网项目或核验信息地址','url'],['donationUrl?','获准接入的官方捐助地址','url'],
  ['categoryCode?','公益分类','select',{'':'请选择',...charityAid}],['coverUrl?','机构同源公开封面地址','url'],
  [projects.requireVerification?'verificationReference':'verificationReference?','机构资质、合作授权与项目核验工单号（内部留存）'],
  ['goal?','机构已公示的筹集目标（元）'],['aidRegion?','开放援助受理的地区'],['confirmed','我已线下核验机构资质、合作授权与公示内容','checkbox']
 ],'登记项目',({goal,...data})=>{
  if(goal&&!/^\d{1,9}(\.\d{1,2})?$/.test(goal))throw Error('请填写有效的目标金额');
  return api(charityRoot+'/projects','POST',{...data,goalCents:goal?Math.round(Number(goal)*100):null});
 }));
 create.insertBefore(cell('p','新登记的项目默认开放七天投票。投票结果供合作机构确定公益用途时参考。','muted'),create.lastElementChild);
 content.append(create);
 charityList(content,'projects','公益项目',projects.items,projects.hasMore,item=>charityProjectCard(item,projects.requireVerification));
}
document.getElementById('charity-nav').addEventListener('click',()=>{if(!charityConsole.hidden)charityConsole.open=true;});
charityConsole.addEventListener('toggle',()=>loadCharityConsole().catch(error=>notify(error.message)));
