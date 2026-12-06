'use strict';
function renderLinkedService(root,id,d){
 const l=d.industryLink,p=l.payload||{};
 root.append(cell('h4','核对原项目与可预约服务'));root.append(cell('p','项目 '+l.project_id+' · 原版本 '+l.source_revision+' · '+(l.eligible?'来源当前有效':'来源或资格已失效')));root.append(cell('p',p.title));root.append(cell('p',p.detail));for(const [key,value]of Object.entries(p.fields||{}))root.append(cell('p',key+'：'+value));
 if(!canRole('operator')){root.append(cell('p','请由运营角色独立核对文字、原图和项目范围。'));return;}
 const read=checks(root,[['textReviewed','已独立核对本条服务文字和原条款'],['imagesReviewed','已核对全部原图及使用权'],['scopeReviewed','已核对当前项目资质、负责商家和实际服务范围']]);
 for(const status of ['published','disabled'])root.append(button(status==='published'?'核查后开放预约':'拒绝本次供给',async()=>{const response=await adminPrompt('填写实际审核依据（至少8字）');if(!response)return;await api('/admin/api/industry-services/'+id+'/review','POST',{revision:l.revision,status,response,...read()});root.replaceChildren();await reload();}));
}
function workflowForm(root,fields,submit){const form=document.createElement('form');form.className='home-editor-grid';const values={};for(const f of fields){const input=homeField(form,f.label,f.key,f.value??'',f.type||'text');if(f.type==='checkbox'){input.checked=f.value===true;}values[f.key]=input;}const save=cell('button','保存实际配置');save.type='submit';form.append(save);form.addEventListener('submit',async event=>{event.preventDefault();save.disabled=true;try{const data=Object.fromEntries(Object.entries(values).map(([k,input])=>[k,input.type==='checkbox'?input.checked:input.type==='number'?Number(input.value):input.value]));await submit(data);notify('配置已保存');await loadWorkflowConsole();}catch(e){notify(e.message);}finally{save.disabled=false;}});root.replaceChildren(form);}
function offerEditor(offer){workflowForm(el('benefit-offer-editor'),[{key:'title',label:'真实权益名称',value:offer?.title},{key:'description',label:'实际交付内容',type:'textarea',value:offer?.description},{key:'terms',label:'领取条件、核销方式、72小时期限及售后规则',type:'textarea',value:offer?.terms},{key:'pointsCost',label:'单份积分价格',type:'number',value:offer?.points_cost||10},{key:'stock',label:'当前可兑换库存（不含已占用份数）',type:'number',value:offer?.stock||0},{key:'enabled',label:'已具备实际交付能力，开放兑换',type:'checkbox',value:offer?.enabled||false},{key:'reason',label:'本次实际配置依据（至少8字）'}],v=>api('/admin/api/commerce/offers'+(offer?'/'+offer.id:''),offer?'PUT':'POST',{...v,...(offer?{revision:offer.revision}:{})}));}
function checks(root,labels){const inputs={};for(const [key,label]of labels){const wrapper=cell('label',label),input=document.createElement('input');input.type='checkbox';wrapper.prepend(input);root.append(wrapper);inputs[key]=input;}return ()=>Object.fromEntries(Object.entries(inputs).map(([k,input])=>[k,input.checked]));}
function renderWorkflowTask(root,kind,id,d,refreshRecord){
 const action=(label,url,payload,role='operator')=>{
  if(!canRole(role))return;
  root.append(button(label,async()=>{
   const session=csrf,separateReply=kind==='advertiser'||kind==='promotion';
   const response=await adminPrompt(separateReply?'填写内部核查结果（至少8字，不含证件号）':'填写实际核查结果和用户答复（至少8字）');
   if(!response||session!==csrf||kind==='businesscase'&&!root.isConnected)return;
   const decision=await payload();
   const personalReply=separateReply?await adminPrompt('填写给申请者的答复（至少8字，不含内部材料或个人号码）'):null;
   if(session!==csrf||separateReply&&!personalReply||kind==='businesscase'&&!root.isConnected)return;
   try{
    await api(url,'POST',{revision:d.revision,...decision,response,reason:response,
     ...(personalReply?{publicResponse:personalReply}:{}),...(kind==='businesscase'?{body:response}:{})});
   }catch(error){if(error.status===409&&refreshRecord)await refreshRecord();throw error;}
   if(session!==csrf)return;
   notify('已保存办理结果');
   if(refreshRecord){await refreshRecord({saved:true});await loadTasks();}
   else{root.replaceChildren();await reload();}
  }));
 };
 if(kind==='businesscase'){
  if(!canRole('operator')){root.append(cell('p','双方业务争议仅运营处理角色可读取。'));return;}
  renderBusinessCaseArchive(root,d);
  if(d.status==='disputed'){
   if(!d.allowedOutcomes?.length)root.append(cell('p','当前原单状态无法同步。请先核查原预约。','muted'));
   for(const outcome of d.allowedOutcomes||[])action(outcome==='completed'?'核实后记录完成':'核实后记录取消',
    '/admin/api/business/cases/'+id,async()=>{
     if(!await adminConfirm('确认已核对原单、双方说明和相关证据，并将此结论告知双方？'))throw Error('已取消处理');
     return {outcome,confirmed:true,clientKey:'admin_'+crypto.randomUUID().replaceAll('-','')};
    });
  }
 }else if(kind==='benefit'){
  root.append(cell('p',(d.snapshot?.title||'')+' · '+d.snapshot?.pointsCost+' 分 · '+d.status));root.append(cell('p',d.snapshot?.terms));root.append(cell('p','冻结核销截止：'+d.expires_at+'。只能在实际交付后确认核销。'));
  if(d.response)root.append(cell('p','处理答复：'+d.response));
  if(d.fulfilment)root.append(cell('p','核销凭据：'+d.fulfilment));
  if(d.status!=='pending')return;
  action('实际交付后核销','/admin/api/commerce/orders/'+id,async()=>{const fulfilment=await adminPrompt('填写本人可见的领取/核销凭据（至少8字，不填无关个人资料）');if(!fulfilment)throw Error('请填写实际交付凭据');if(!await adminConfirm('确认已实际交付权益，本次将消费原冻结积分？'))throw Error('已取消核销');return {status:'fulfilled',fulfilment,confirmed:true};});
  action('拒绝并退还积分','/admin/api/commerce/orders/'+id,()=>({status:'rejected'}));
 }else if(kind==='advertiser'||kind==='industrycredential'){
  if(!canRole('verifier')){root.append(cell('p','请由业务核验角色读取材料并执行核验。'));return;}
  const industry=kind==='industrycredential';
  root.append(cell('p',(d.subject||d.name||'')+' · 项目 '+(d.project_id||'广告主体')));root.append(cell('p','实际材料引用：'+d.evidence_reference));if(d.response||d.review_response)root.append(cell('p',d.response||d.review_response));
  if(industry){
   const states={verified:d.current===false?'已到期':'已核验',pending:'待核验',rejected:'未通过',revoked:'已撤销'};
   root.append(cell('p','当前状态 '+states[d.status]+(d.valid_until?' · 材料有效期至 '+directoryTime(d.valid_until):'')));
  }
  const qualificationChecks=publicationReviewFields(root,industry&&d.status==='pending'&&d.reviewRule?{...d.reviewRule,checks:d.reviewRule.checks.slice(0,1)}:null);
  const actions=industry?(d.status==='pending'?['verified','rejected']:d.status==='verified'?['revoked']:[]):['verified','revoked'];
  const url=industry?'/admin/api/industry/credentials/'+id:'/admin/api/home-advertisers/'+id;
  const labels={verified:'记录实际核验通过',rejected:'记录未通过',revoked:'撤销原核验'};
  for(const status of actions)action(labels[status],url,async()=>{
   let validUntil=null;
   if(status==='verified'){
    const date=await adminPrompt('实际材料有效期（YYYY-MM-DD）');
    if(!date||!await adminConfirm('已实际核对主体、项目范围、专项资质与授权，填写的有效期属实？'))throw Error('未确认实际核验');
    if(industry&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date).toJSON()?.slice(0,10)!==date))
     throw Error('请按 YYYY-MM-DD 填写有效日期');
    validUntil=industry?date+'T23:59:59+08:00':date;
   }
   if(status==='revoked'&&!await adminConfirm('已核查本次撤销依据，确认更新主体核验状态？'))throw Error('未确认撤销');
   return {status,validUntil,manuallyVerified:!industry||status==='verified',...qualificationChecks()};
  },'verifier');
 }else if(kind==='promotion'){
  root.append(cell('p',d.title+' · '+d.status));
  if(d.review_response)root.append(cell('p','审核答复：'+d.review_response));
  root.append(cell('p','目标信息：'+d.publication_id+' · 广告主体：'+d.advertiser_id));const image=document.createElement('img');image.src='/admin/api/media/'+d.image_id;image.alt='推广素材原图';image.className='content-preview';root.append(image);if(d.status!=='pending')return;
  const read=checks(root,[['textReviewed','已核对本条文字及所属业务广告规则'],['imagesReviewed','已核对原图、归属和使用权'],['documentsReviewed','已核对本条广告证明及广告主体']]);action('复核通过素材','/admin/api/commerce/campaigns/'+id+'/review',()=>({status:'approved',...read()}));action('拒绝素材','/admin/api/commerce/campaigns/'+id+'/review',()=>({status:'rejected'}));
 }else if(kind==='industry'){
  publicationRecordsButton(root,id);const w=d.workflow;const sectorChecks=publicationReviewFields(root,w?.reviewRule);root.append(cell('p',d.project_id+' · '+d.policy+' · '+d.status));const p=d.payload||{};root.append(cell('h4',p.title));root.append(cell('p',p.detail));for(const [k,v]of Object.entries(p.fields||{}))root.append(cell('p',(w?.fields?.find(f=>f.key===k)?.label||k)+'：'+String(v)));for(const id of p.imageIds||[]){const image=document.createElement('img');image.src='/admin/api/media/'+id;image.className='content-preview';image.alt='本条业务待核查原图';root.append(image);}
  const read=checks(root,[['textReviewed','已核查全部公开文字与业务规则'],['imagesReviewed','已核查本条原图及使用权'],['sourceReviewed','已打开原始来源核对日期、主管主体及引用范围'],['scopeReviewed','已核对该项目当前主体资质与本条业务范围']]);if(d.status==='pending'){action('审核后公开展示','/admin/api/industry/entries/'+id,()=>({status:'published',...read(),...sectorChecks()}));action('驳回并说明','/admin/api/industry/entries/'+id,()=>({status:'rejected'}));}if(d.status==='published'||d.status==='pending')action('结束展示及未结束申请','/admin/api/industry/entries/'+id,()=>({status:'closed'}));
 }else if(kind==='industryreport'){
  renderReportVersions(root,id,'industry',async()=>{
   if(refreshRecord){await refreshRecord({saved:true});await loadTasks();}
   else{root.replaceChildren();await reload();}
  });
 }
}
const caseEventLabels={
 created:'建立业务记录',note:'补充说明',feedback:'提交回访反馈',dispute:'提出争议',resolve_dispute:'平台处理争议',
 propose_schedule:'提议办理时间',accept_schedule:'确认办理时间',reject_schedule:'拒绝时间提议',withdraw_schedule:'撤回时间提议',
 request_completion:'申请确认完成',confirm_completion:'确认完成',reject_completion:'暂不确认完成',
 request_cancel:'申请取消',confirm_cancel:'确认取消',reject_cancel:'拒绝取消'
};
function renderBusinessCaseArchive(root,item){
 const booking=item.source_kind==='booking',source=cell('details');
 const sides={owner:booking?'商家':'发布方',applicant:booking?'预约人':'申请方',platform:'平台'};
 source.open=true;
 source.append(cell('summary','原单与处理结果'));
 const rows=[
  ['办理状态',recordStates[item.status]],
  ['原预约状态',booking?recordStates[item.bookingStatus]||'无法读取':null],
  ['原预约时间',booking&&item.bookingRequestedAt?directoryTime(item.bookingRequestedAt):null],
  ['原始申请',item.snapshot?.request],
  ['原始答复',item.snapshot?.acceptedResponse],
  ['办理结论',item.resolution_outcome?recordStates[item.resolution_outcome]:null],
  ['双方可见答复',item.resolution]
 ];
 policyTable(source,['项目','记录'],rows.filter(([,value])=>Boolean(value)));
 source.append(booking?button('查看原预约',()=>openReceiptRecord({type:'booking',id:item.booking_id})):
  button('查看原发布档案',()=>openReceiptRecord({type:'publication',id:item.publication_id})));
 if(booking&&item.resolution_outcome&&item.bookingStatus&&item.resolution_outcome!==item.bookingStatus)
  source.append(cell('p','历史办理结论与原预约状态有差异，请按原预约核对。','muted'));
 root.append(source);
 const timeline=cell('details');timeline.open=item.status==='disputed';timeline.append(cell('summary','双方办理时间线'));
 policyTable(timeline,['时间','记录人','动作','说明'],(item.events||[]).map(e=>[
  directoryTime(e.created_at),e.adminName||sides[e.actorSide],caseEventLabels[e.action]||'业务记录',e.body
 ]));
 root.append(timeline);
 if(item.receipts?.length){
  const receipt=cell('details');
  receipt.append(cell('summary','双方处理结果回执'));
  const system=canAdmin('system'),columns=['时间','接收方','已读状态'];
  if(system)columns.push('操作');
  policyTable(receipt,columns,item.receipts.map(n=>[
   directoryTime(n.createdAt),sides[n.recipientSide],n.readAt?'已读':'未读',
   ...(system?[button('核对投递',()=>openMessageReceipt(n.id))]:[])
  ]));
  root.append(receipt);
 }
}
const workflowRecordPaths={
 benefit:'/admin/api/commerce/orders/',promotion:'/admin/api/commerce/campaigns/',
 advertiser:'/admin/api/commerce/advertisers/',businesscase:'/admin/api/business/cases/',
 industry:'/admin/api/industry/entries/',industrycredential:'/admin/api/industry/credentials/'
};
const workflowRecordNames={benefit:'积分兑换',promotion:'推广素材',advertiser:'推广主体',businesscase:'双方业务进度',
 industry:'行业发布',industrycredential:'行业主体核验'};
let workflowRecordGeneration=0;
function resetWorkflowRecord(){
 workflowRecordGeneration++;
 el('workflow-record-search').reset();
 el('workflow-record-result').replaceChildren();
}
function recordAllowed(kind){return Object.hasOwn(workflowRecordPaths,kind)&&canAdmin(['advertiser','industrycredential'].includes(kind)?'qualification':'operations');}
function syncWorkflowRecordOptions(){
 const selector=el('workflow-record-search').elements.kind;
 for(const option of selector.options)option.hidden=option.disabled=!recordAllowed(option.value);
 if(!recordAllowed(selector.value))selector.value=[...selector.options].find(option=>!option.disabled)?.value||'';
}
async function openWorkflowRecord(kind,id){
 const root=el('workflow-record-result'),session=csrf,generation=++workflowRecordGeneration;
 const live=()=>session===csrf&&generation===workflowRecordGeneration;
 if(!recordAllowed(kind))return;
 root.replaceChildren();
 if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)){
  root.append(cell('p','请输入完整的办理编号'));return;
 }
 root.append(cell('p','正在查找原单…','muted'));
 try{
  const data=await api(workflowRecordPaths[kind]+encodeURIComponent(id)),item=kind==='industry'?data.entry:data.item;
  if(!live())return;
  root.replaceChildren(cell('h3',workflowRecordNames[kind]),cell('p','办理编号 '+item.id,'muted'));
  renderWorkflowTask(root,kind,item.id,item,()=>{if(live())return openWorkflowRecord(kind,id);});
 }catch(error){if(live())root.replaceChildren(cell('p',error.message),button('重新读取',()=>openWorkflowRecord(kind,id)));}
}
el('workflow-record-search').addEventListener('submit',event=>{
 event.preventDefault();
 const {kind,id}=event.currentTarget.elements;
 return openWorkflowRecord(kind.value,id.value.trim());
});
let workflowGeneration=0;const workflowOffsets={orders:0,campaigns:0,entries:0,credentials:0,reports:0};
async function loadWorkflowConsole(){
 const generation=++workflowGeneration;try{
  syncWorkflowRecordOptions();
  const root=el('workflow-lists');root.replaceChildren();
  if(canRole('operator')){
   offerEditor(null);workflowForm(el('promotion-slot-editor'),[{key:'cityCode',label:'真实城市编码（与公开信息一致）'},{key:'region',label:'已开放服务地区名称'},{key:'startsAt',label:'排期开始，带时区ISO时间'},{key:'endsAt',label:'排期结束，带时区ISO时间'},{key:'pointsCost',label:'排期积分价格',type:'number',value:100},{key:'capacity',label:'可用轮播位置（1–5）',type:'number',value:1},{key:'enabled',label:'确认排期及价格，允许用户预订',type:'checkbox'},{key:'reason',label:'排期依据（至少8字）'}],v=>api('/admin/api/commerce/slots','POST',v));
   const slots=await api('/admin/api/commerce/slots');const slotList=el('promotion-slot-list');slotList.replaceChildren();for(const slot of slots.items){const card=row(slotList,slot.city_code+' · '+slot.region,slot.starts_at+' 至 '+slot.ends_at,slot.points_cost+' 分 · 余 '+slot.remaining+' · '+(slot.enabled?'接受新预订':'已关闭新预订'));card.append(button(slot.enabled?'关闭新预订（保留已确认排期）':'重新开放预订',async()=>{const reason=await adminPrompt('填写实际调整原因（至少8字）');if(reason){await api('/admin/api/commerce/slots/'+slot.id,'POST',{revision:slot.revision,enabled:!slot.enabled,reason});await loadWorkflowConsole();}}));}const offers=await api('/admin/api/commerce/offers');if(generation!==workflowGeneration)return;const list=el('benefit-offer-list');list.replaceChildren();for(const offer of offers.items){const card=row(list,offer.title,offer.points_cost+' 分 · 余 '+offer.stock+' · '+(offer.enabled?'已开放':'未开放'),offer.terms);card.append(button('编辑权益及库存',()=>offerEditor(offer)));}
  }else{el('benefit-offer-editor').replaceChildren(cell('p','权益和排期由运营角色配置。'));el('promotion-slot-editor').replaceChildren();}
  const queues=adminRole==='verifier'?[['credentials','industrycredential','项目主体核验','/admin/api/industry/credentials']]:[['orders','benefit','权益核销','/admin/api/commerce/orders'],['campaigns','promotion','推广素材','/admin/api/commerce/campaigns'],['entries','industry','行业业务','/admin/api/industry/entries'],['reports','industryreport','项目举报','/admin/api/industry/reports']];
  if(adminRole==='superadmin')queues.push(['credentials','industrycredential','项目主体核验','/admin/api/industry/credentials']);
  for(const [key,kind,title,url]of queues){const data=await api(url+'?offset='+workflowOffsets[key]);if(generation!==workflowGeneration)return;const section=cell('section');section.append(cell('h3',title));for(const item of data.items){const holder=cell('div','','item');holder.append(cell('strong',item.payload?.title||item.snapshot?.title||item.title||item.subject||item.reason||title));holder.append(cell('p',item.id+' · '+item.status));holder.append(button('读取并处理记录',()=>{const detail=cell('div');holder.append(detail);renderWorkflowTask(detail,kind,item.id,item);}));section.append(holder);}if(workflowOffsets[key]>0)section.append(button('上一页',()=>{workflowOffsets[key]-=20;return loadWorkflowConsole();}));if(data.hasMore)section.append(button('下一页',()=>{workflowOffsets[key]+=20;return loadWorkflowConsole();}));root.append(section);}
 }catch(e){notify('权益与行业管理读取失败：'+e.message);}
}
if(!el('dashboard').hidden)loadWorkflowConsole();
