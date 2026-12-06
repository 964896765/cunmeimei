'use strict';
let taskPage=1,taskGeneration=0;
const taskNames={businesscase:'业务争议',publication:'内容审核',risk:'风险及重复信息',qualification:'特殊资质',merchant:'商家核验',report:'举报',appeal:'申诉',privacy:'数据权利',contact:'联系超时',service:'服务审核',operations:'系统异常',points:'贡献积分复核',rewardappeal:'积分申诉',homecontent:'首页内容审核',homereport:'首页内容纠错',benefit:'权益核销',promotion:'推广素材',advertiser:'广告主体',industry:'行业业务',industrycredential:'项目主体资质',industryreport:'行业举报',memorialauth:'纪念馆授权',memorialhall:'纪念馆内容',memorialpublic:'纪念馆公开审核',memorialreport:'纪念馆争议',memorialcomment:'纪念馆留言',charityrequest:'公益申请与监督',charityparticipation:'公益参与'};
const signalNames={duplicate_content:'重复正文',duplicate_image:'重复图片',image_manual_review_required:'图片需人工检查',contact_in_content:'正文含联系方式',external_contact:'外部联系引导',transfer_request:'资金转账风险',credential_request:'验证码或密码风险',same_phone:'互动双方绑定同一号码',shared_phone_history:'双方存在近期共用号码历史',reciprocal_interaction:'双方相互互动',new_account_burst:'新账号短时跨作者互动',account_restricted:'账号仍有严重行为限制',account_risk:'账号风险待核对',publication_risk:'信息风险待复核',recipient_unverified:'贡献作者号码未验证',actor_unverified:'互动账号号码未验证',insufficient_reversal_balance:'余额不足，待冲正'};
let taskRequest,taskDetailGeneration=0;
async function loadTasks(){
 const generation=++taskGeneration, session=csrf;
 taskRequest?.abort();
 const request=taskRequest=new AbortController();
 const list=el('task-list'), paging=el('task-paging');
 const filter=el('task-kind'), history=el('history-kind');
 for(const select of [filter,history]){
  const value=select.value;
  select.replaceChildren();
  if(select===filter)select.append(new Option('全部类型',''));
  for(const [kind,label] of Object.entries(taskNames)){
   if(canAdmin(taskPermissionFor(kind)))select.append(new Option(label,kind));
  }
  if([...select.options].some(option=>option.value===value))select.value=value;
 }
 el('workbench-mine').disabled=!currentAdminAccount;
 syncQueueViews();
 if(!list.children.length)workspaceNotice(list,'正在读取待办…');
 try{
  const query=boardParams();
  const hasFilters=query.size>0;
  query.set('page',taskPage);
  const [items,metrics]=await Promise.allSettled([
   api('/admin/api/workbench?'+query,'GET',null,request.signal),
   hasFilters?api('/admin/api/workbench?size=1','GET',null,request.signal):null
  ]);
  if(generation!==taskGeneration||session!==csrf)return;
  if(items.status==='rejected')throw items.reason;
  const data=items.value;
  if(taskPage>1&&!data.items.length){taskPage--;return loadTasks();}
  queueMetrics(hasFilters?metrics.value:data);
  list.replaceChildren();paging.replaceChildren();
  if(data.items.length)queueRows(list,data.items);
  else workspaceNotice(list,'当前筛选没有待处理事项。');
  if(data.total)paging.append(cell('span','共 '+data.total+' 项 · 第 '+data.page+' 页'));
  if(taskPage>1)paging.append(button('上一页',()=>{taskPage--;return loadTasks();}));
  if(taskPage*data.size<data.total)paging.append(button('下一页',()=>{taskPage++;return loadTasks();}));
 }catch(error){
  if(generation!==taskGeneration||session!==csrf||request.signal.aborted)return;
  queueMetrics(null);paging.replaceChildren();
  workspaceNotice(list,'待办读取失败。'+error.message,loadTasks);
 }
}
async function openTask(kind,id){
 const session=csrf,generation=++taskDetailGeneration;
 const task=await api('/admin/api/workbench/'+kind+'/'+id),root=el('task-detail');
 if(session!==csrf||generation!==taskDetailGeneration)return;
 if(activeWorkspace!=='audit-center')activateWorkspace('audit-center',true);
 root.replaceChildren();
 const heading=cell('div','','task-detail-heading');
 heading.append(cell('h3',taskNames[kind]+' · '+task.title),button('关闭',()=>root.replaceChildren()));
 const coordination=cell('div','','task-coordination');
 coordination.append(cell('span','责任人 '+(task.assignee||'未认领'),'muted'));
 if(currentAdminAccount&&(!task.assignee||task.assigneeId===currentAdminAccount.id||canRole('superadmin'))){
  const action=task.assignee?'release':'claim';
  coordination.append(button(action==='claim'?'认领待办':'解除认领',async()=>{
   await api('/admin/api/workbench/'+kind+'/'+id+'/assignment','POST',{action,sourceVersion:task.sourceVersion});
   await loadTasks();await openTask(kind,id);
  }));
 }
 if(currentAdminAccount&&canRole('superadmin'))coordination.append(button('转交待办',()=>transferReviewTask(coordination,task)));
 root.append(heading,coordination);
 renderTaskContext(root,task);
 root.focus?.({preventScroll:true});
 if(window.innerWidth<1200)root.scrollIntoView({block:'start'});
 const d=task.detail||{};
 if(['memorialauth','memorialhall','memorialpublic'].includes(kind)){
  const specialty=cell('div');root.append(specialty);
  await memorialDetail(specialty,id,kind==='memorialauth',async()=>{root.replaceChildren();await reload();});
  return;
 }
 if(kind==='memorialcomment'){
  renderMemorialComment(root,d,async()=>{root.replaceChildren();await reload();});
  return;
 }
 if(kind==='memorialreport'){
  renderMemorialReport(root,d,async()=>{root.replaceChildren();await reload();});
  return;
 }
 if(kind==='charityrequest'||kind==='charityparticipation'){
  const result=await api('/admin/api/charity/'+(kind==='charityrequest'?'requests':'participations')+'?q='+encodeURIComponent(id));
  if(session!==csrf||generation!==taskDetailGeneration)return;
  if(!result.items.length){root.append(cell('p','事项已变更，请刷新待办。'));return;}
  root.append((kind==='charityrequest'?charityRequestCard:charityParticipationCard)(result.items[0],async()=>{root.replaceChildren();await reload();}));
  return;
 }
 if(['businesscase','benefit','promotion','advertiser','industry','industrycredential','industryreport'].includes(kind)){renderWorkflowTask(root,kind,id,d);return;}
 if(d.description||d.reason)root.append(cell('p',d.description||d.reason));
 const actions=cell('div','','actions');root.append(actions);
 for(const imageId of d.imageIds||[]){const image=document.createElement('img');image.src='/admin/api/media/'+imageId;image.alt='本次待审原图';image.loading='lazy';image.className='content-preview';root.append(image);}
 const finish=async(url,payload,label)=>{if(await process(url,payload,label))root.replaceChildren();};
 if(['homecontent','homereport'].includes(kind)&&typeof renderHomeTask==='function')renderHomeTask(root,kind,id,d);
 if(kind==='rewardappeal'){
  actions.append(button('读取相关账户账本（审计）',async()=>{const data=await api('/admin/api/points/users/'+task.userId);root.append(cell('p','可用 '+data.account.available+'；冻结 '+data.account.held));for(const item of data.items)root.append(cell('p',item.kind+' · '+item.amount+' · '+item.reason));}));
  root.append(cell('p','当前贡献：'+d.rewardStatus+'；积分：'+d.amount+'；原处理版本：'+d.source_reward_revision));
  for(const report of d.reports||[]){const panel=cell('div');panel.append(cell('p','相关已处置举报：'+report.id+' · '+report.reason));if(canAdmin('evidence'))panel.append(button('读取举报证据（审计）',async()=>{const evidence=await api('/admin/api/reports/'+report.id+'/evidence');panel.append(cell('p',evidence.body||evidence.description||'暂无文字证据'));}));root.append(panel);}
  if(canRole('operator'))for(const status of (d.sourceChanged?['rejected']:['accepted','rejected']))actions.append(button(d.sourceChanged?'归档旧版本申诉':status==='accepted'?'核实后申诉成立':'维持原处理',async()=>{const response=await adminPrompt('填写已核查的事实、处理依据和用户答复（至少8字）');if(!response)return;const historical=['reversed','reversal_pending'].includes(d.rewardStatus);if(status==='accepted'&&historical&&!await adminConfirm('已逐项核查所列举报，并确认该笔贡献当时有效；恢复只影响本笔积分，不恢复公开内容或撤销其他处置。'))return;const result=await api('/admin/api/points/appeals/'+id+'/review','POST',{status,revision:d.revision,rewardRevision:d.rewardRevision,confirmed:true,response,historicalContributionConfirmed:historical,reviewedReportIds:(d.reports||[]).map(x=>x.id)});notify(result.status==='superseded'?'贡献状态已变化，旧申诉归档，请用户按最新状态申请':'申诉处理完成：'+result.resolution);root.replaceChildren();await reload();}));
 }
 if(kind==='points'){

  root.append(cell('p','规则：'+d.ruleCode+'；积分：'+d.amount+'；状态：'+d.status+'；信息版本：'+d.publicationRevision));
  root.append(cell('p',(d.signals||[]).map(x=>signalNames[x]||x).join('、'),'muted'));
  actions.append(button('读取账户与账本（审计）',async()=>{const data=await api('/admin/api/points/users/'+task.userId);root.append(cell('p','可用 '+data.account.available+'；冻结 '+data.account.held+'；待结算 '+data.account.pending));for(const item of data.items)root.append(cell('p',item.kind+' · '+item.amount+' · '+item.reason));}));
  if(canRole('operator')&&d.status==='review')for(const decision of ['approve','reject'])actions.append(button(decision==='approve'?'核实后允许结算':'拒绝本次奖励',async()=>{const reason=await adminPrompt('填写核实依据或拒绝原因（至少8字，保留证据引用，不写敏感号码）');if(reason)await finish('/admin/api/points/rewards/'+id+'/review',{decision,revision:d.revision,confirmed:true,reason},decision==='approve'?'核实风险后允许按原观察期结算':'拒绝本次贡献奖励');}));
  if(d.openAppealId)actions.append(button('查看关联积分申诉',()=>openTask('rewardappeal',d.openAppealId)));
  if(canRole('operator')&&d.status==='reversal_pending'&&!d.openAppealId)actions.append(button('重试账本冲正',async()=>{const reason=await adminPrompt('填写已核实的重试原因');if(reason)await finish('/admin/api/points/rewards/'+id+'/reverse',{revision:d.revision,confirmed:true,reason},'重试贡献冲正；余额不足仍保留待办');}));
 }
 if(['publication','service'].includes(kind))publicationRecordsButton(root,id);
 if(kind==='publication'){
  const sectorChecks=publicationReviewFields(root,d.reviewRule);

  const textCheck=document.createElement('input'),imageCheck=document.createElement('input');textCheck.type=imageCheck.type='checkbox';
  for(const [input,label] of [[textCheck,'已检查正文和业务规则'],[imageCheck,'已逐张检查原图']]){const l=cell('label');l.append(input,document.createTextNode(label));root.append(l);}
  actions.append(button('审核通过',async()=>{if(!textCheck.checked||d.imageIds?.length&&!imageCheck.checked)throw Error('请先实际完成文字与图片检查');await finish('/admin/api/review',{target:'publication',id,status:'published',expectedRevision:d.revision,textReviewed:true,imagesReviewed:imageCheck.checked,...sectorChecks()},'审核通过');}));
  actions.append(button('退回并说明',async()=>{const reason=await adminPrompt('填写修改原因');if(reason)await finish('/admin/api/review',{target:'publication',id,status:'rejected',expectedRevision:d.revision,reason},'退回信息');}));
  actions.append(button('紧急下架',async()=>{const reason=await adminPrompt('填写已核实的下架原因（至少8字）');if(reason)await finish('/admin/api/emergency-remove',{id,reason,revision:d.revision},'紧急下架');},true));
 }
 if(kind==='risk'){
  if(canAdmin('evidence'))actions.append(button('读取证据（审计）',async()=>{const e=await api('/admin/api/trust/risks/'+id+'/evidence');root.append(cell('p',e.body||e.title||'无文字证据'));}));
  actions.append(button('记录复核结论',async()=>{const reason=await adminPrompt('填写核查结论，违规内容请先下架；结案不会自动公开内容');if(reason)await finish('/admin/api/trust/risks/'+id,{reason},'风险结案');}));
 }
 if(kind==='report'){
  if(canAdmin('evidence'))actions.append(button('读取证据（审计）',async()=>{const e=await api('/admin/api/reports/'+id+'/evidence');if(session===csrf)root.append(cell('p',e.body||e.description||'暂无文字证据'));}));
  const target=task.metadata.targetType;
  const label={user:'确认用户举报并记录答复',message:'移除违规消息并答复',publication:'下架违规信息并答复',service:'停止服务展示并答复'}[target]||'核实违规并记录答复';
  for(const decision of ['removed','dismissed'])actions.append(button(decision==='removed'?label:'记录不予处理',async()=>{
   const note=await adminPrompt('填写已核实的处理说明，答复对举报人可见');
   if(note&&session===csrf)await finish('/admin/api/review-report',{id,decision,note},decision==='removed'?label:'记录不予处理');
  },decision==='removed'));
 }
 if(kind==='appeal')actions.append(button('查看原处置并复核',()=>openReceiptRecord({type:'trust-appeal',id,userId:task.userId})));
 if(kind==='privacy')actions.append(button('打开个人数据办理',()=>privacyDirectory?.open(id)));
 if(kind==='service'&&d.industryLink){renderLinkedService(root,id,d);return;}
 if(kind==='service')renderServiceReviewActions(actions,{id,reviewRevision:d.reviewRevision},finish);
 if(kind==='qualification'||kind==='merchant'){
  root.append(cell('p','账号：'+task.userId+' · '+(task.metadata.scope||'商家申请：'+id),'muted'));
  if(kind==='merchant'&&currentAdminAccount){
   actions.append(button('打开商家入驻办理',()=>openMerchantIntake(id)));
   root.scrollIntoView({behavior:'smooth',block:'start'});
   return;
  }
  if(!canRole('verifier'))root.append(cell('p','请使用业务资质核验账号处理此任务，当前账号不能读取私有材料或确认核验。'));
  else if(kind==='qualification')actions.append(button('核验本条材料',async()=>{
   const reference=await adminPrompt('填写已实际核验的外部材料工单编号'),reason=await adminPrompt('填写材料核查依据和授权范围'),validUntil=await adminPrompt('材料实际有效期 YYYY-MM-DD');
   if(reference&&reason&&validUntil)await finish('/admin/api/trust/users/'+task.userId+'/qualification',{scope:task.metadata.scope,reference,reason,validUntil,status:'verified',revision:d.qualificationRevision,manuallyVerified:true},'确认本条材料核验');
  }));
  else {
   root.append(cell('p','主体：'+(d.licenseHolder||'未提交')+'；登记编号：'+(d.registrationCode||'未提交')+'；材料引用：'+(d.evidenceReference||'未提交')));
   if(d.licenseFileId){const link=cell('a','查看私有证照材料（审计）');link.href='/admin/api/licenses/'+d.licenseFileId;link.target='_blank';link.rel='noopener';root.append(link);}
   if(canAdmin('operations'))for(const status of ['in_review','needs_documents','rejected'])actions.append(button({in_review:'标记初审',needs_documents:'要求补材料',rejected:'拒绝申请'}[status],async()=>{const reason=await adminPrompt('填写给申请人看的审核答复');if(reason)await finish('/admin/api/review',{target:'merchant',id,status,reason},'处理商家材料');}));
   if(currentAdminAccount)root.append(offlineEvidenceEditor({...d,id},()=>openTask(kind,id)));
   if(d.status==='in_review'&&d.registrationCode&&d.licenseHolder&&d.evidenceReference&&(!currentAdminAccount||d.offlineEvidenceId))actions.append(button('人工核验后开通',async()=>{const note=await adminPrompt('记录实际完成的主体与业务资质核验依据');if(note)await finish('/admin/api/approve-merchant',{id,note,manuallyVerified:true,evidenceId:d.offlineEvidenceId||null},'人工确认开通');}));
  }
 }
 root.scrollIntoView({behavior:'smooth',block:'start'});
}
let csrf='',adminRole='operator',adminPermissions=[];
function canRole(role){return adminRole===role||adminRole==='superadmin';}
function canAdmin(permission){return adminPermissions.includes(permission);}
const el=id=>document.getElementById(id);
let noticeTimer;
function notify(message){
 const status=el('message');
 status.textContent=message;
 globalThis.clearTimeout?.(noticeTimer);
 noticeTimer=globalThis.setTimeout?.(()=>{status.textContent='';},6500);
}
async function api(url,method='GET',payload,signal){
 let response;
 try{response=await fetch(url,{method,signal,headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},credentials:'same-origin',
  body:payload?JSON.stringify(payload):undefined});}
 catch(error){if(error.name==='AbortError')throw error;throw Error('无法连接后台服务，请检查网络后重试。');}
 const data=await response.json().catch(()=>({}));
 if(!response.ok){
  const requestId=response.headers?.get('x-request-id');
  const hint={401:'请重新登录。',403:'请核对管理员权限。',409:'记录已变化，请刷新后重试。'}[response.status];
  if(response.status===401&&csrf&&!url.endsWith('/session')&&!url.endsWith('/login'))connected().catch(()=>{});
  throw Object.assign(Error([data.message||'请求失败。',hint,requestId?'关联编号 '+requestId:''].filter(Boolean).join(' ')),
   {status:response.status,code:data.error});
 }
 return data;
}
function cell(tag,t,cls){const e=document.createElement(tag);e.textContent=t==null?'':String(t);if(cls)e.className=cls;return e;}
function button(label,callback,danger=false){const b=cell('button',label,danger?'danger':'secondary');b.type='button';b.addEventListener('click',async()=>{b.disabled=true;try{await callback();}catch(e){notify(e.message);}finally{b.disabled=false;}});return b;}
function row(root,title,subtitle,details){const card=cell('div','','item');card.append(cell('strong',title));card.append(cell('p',subtitle,'muted'));if(details)card.append(cell('p',details));root.append(card);return card;}
function renderItems(rootId,entries,render){const root=el(rootId);root.replaceChildren();if(!entries.length){root.append(cell('p','暂无待处理记录','muted'));return;}entries.forEach(x=>render(root,x));}
const defaultWorkspace='platform-home';
let activeWorkspace='';
const workspaceAliases={
 'review-workbench':'audit-center','charity':'charity-console','publication-record-search':'publications','services':'publications',
 'merchant-renewals':'trust-qualifications','trust-appeals':'report-directory','points-rules':'workflow-console'
};
function toggleWorkspaceMenu(open,explicit=false){
 if(!document.querySelectorAll)return;
 if(!window.matchMedia('(max-width:790px)').matches){
  if(explicit){const collapsed=el('dashboard').classList.toggle('nav-compact');el('nav-toggle').setAttribute('aria-expanded',String(!collapsed));el('nav-toggle').setAttribute('aria-label',collapsed?'展开导航':'折叠导航');}
  return;
 }
 el('dashboard').classList.toggle('nav-open',open);
 el('nav-scrim').hidden=!open;
 el('nav-toggle').setAttribute('aria-expanded',String(open));
 el('nav-toggle').setAttribute('aria-label',open?'关闭导航':'打开导航');
}
function activateWorkspace(requested,navigate=false){
 if(!document.querySelectorAll||el('dashboard').hidden)return;
 const key=workspaceAliases[requested]||requested;
 const links=[...document.querySelectorAll('[data-workspace-link]')];
 const selected=links.find(link=>link.dataset.workspaceLink===key&&!link.hidden)||
  links.find(link=>link.dataset.workspaceLink===defaultWorkspace);
 if(!selected)return;
 const target=selected.dataset.workspaceLink,panelKey=selected.dataset.sharedWorkspace||target,changed=activeWorkspace!==target;
 activeWorkspace=target;
 for(const link of links){
  if(link===selected)link.setAttribute('aria-current','page');
  else link.removeAttribute('aria-current');
 }
 const group=selected.dataset.workspaceParent;
 const tabs=links.filter(link=>link.dataset.workspaceParent===group&&!link.hidden);
 const subnav=el('workspace-subnav');
 subnav.hidden=tabs.length<2;
 for(const link of links)link.dataset.currentGroup=String(link.dataset.workspaceParent===group);
 for(const primary of document.querySelectorAll('[data-workspace-group]')){
  if(primary.dataset.workspaceGroup===group)primary.setAttribute('aria-current','page');
  else primary.removeAttribute('aria-current');
 }
 const panels=[...document.querySelectorAll('[data-workspace]')];
 for(const panel of panels)panel.hidden=panel.dataset.workspace!==panelKey;
 el('workbench-title').textContent='审核管理';
 if(changed&&target==='audit-center')el('stats').hidden=false;
 el('workbench-history').hidden=target!=='audit-center';
 if(changed&&target==='data-center')loadAnalytics();
 if(changed&&target==='system-status')loadSystemStatus();
 if(changed&&['categories','classification'].includes(target))loadProjectCatalog();
 if(changed&&target==='home-console')loadHomeConsole();
 if(changed&&target==='workflow-console')loadWorkflowConsole();
 if(changed&&target==='memorial-console')loadMemorialConsole();
 if(changed&&target==='memorial-comments')loadMemorialComments();
 if(changed&&target==='review-rechecks')loadRechecks();
 if(changed&&target==='admin-inbox')loadAdminInbox();
 if(changed){
  renderWorkspaceChrome(group,target);
  loadPlatformWorkspace(target);
 }
 el('workspace-name').textContent=document.querySelector('[data-workspace-group][aria-current]')?.getAttribute('aria-label')||selected.textContent.trim();
 const primary=el(panelKey)||el(target);
 if(primary?.tagName==='DETAILS'&&!primary.hidden)primary.open=true;
 if(navigate&&changed&&window.location.hash!=='#'+target)window.history.pushState(null,'','#'+target);
 toggleWorkspaceMenu(false);
 if(changed){
  window.scrollTo(0,0);
  if(navigate)panels.find(panel=>!panel.hidden)?.querySelector('h1')?.focus({preventScroll:true});
 }
}
function filterWorkspaceMenu(){
 const query=el('workspace-search').value.trim().toLowerCase();
 const links=[...document.querySelectorAll('[data-workspace-link]')].filter(link=>!link.hidden);
 for(const group of document.querySelectorAll('[data-workspace-group]')){
  const children=links.filter(link=>link.dataset.workspaceParent===group.dataset.workspaceGroup);
  group.hidden=!children.length;
  const groupLabel=group.getAttribute('aria-label');
  const match=children.find(link=>link.textContent.toLowerCase().includes(query));
  group.dataset.menuMatch=String(!query||groupLabel.toLowerCase().includes(query)||!!match);
  if(children.length)group.href=(query&&match?match:children[0]).getAttribute('href');
 }
}
function syncWorkspacePermissions(){
 if(!document.querySelectorAll)return;
 for(const link of document.querySelectorAll('[data-workspace-link]')){
  const required=link.dataset.permissions;
  link.hidden=!!required&&!required.split(' ').some(permission=>permission==='accounts'?!!currentAdminAccount&&canRole('superadmin'):permission==='personal'?!!currentAdminAccount:canAdmin(permission));
 }
 for(const panel of document.querySelectorAll('[data-section-permissions]')){
  panel.hidden=!panel.dataset.sectionPermissions.split(' ').some(canAdmin);
 }
 filterWorkspaceMenu();
}
function setupWorkspaceNavigation(){
 if(!document.querySelectorAll)return;
 const fromLocation=()=>activateWorkspace(window.location.hash.slice(1));
 for(const link of document.querySelectorAll('[data-workspace-link]')){
  link.addEventListener('click',event=>{
   if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
   event.preventDefault();activateWorkspace(link.dataset.workspaceLink,true);
  });
 }
 for(const link of document.querySelectorAll('[data-workspace-group]')){
  link.addEventListener('click',event=>{
   if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
   event.preventDefault();activateWorkspace(link.hash.slice(1),true);
  });
 }
 const navToggle=el('nav-toggle');
 navToggle.addEventListener('click',()=>toggleWorkspaceMenu(el('nav-scrim').hidden,true));
 setupControlCenter();
 el('nav-scrim').addEventListener('click',()=>{toggleWorkspaceMenu(false);navToggle.focus();});
 document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!el('nav-scrim').hidden){toggleWorkspaceMenu(false);navToggle.focus();}
 });
 window.addEventListener('hashchange',fromLocation);
 window.addEventListener('popstate',fromLocation);
 el('workbench-date').textContent=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'long',day:'numeric',weekday:'short'}).format();
}
function operatorDirectory(id,{path,permission,drawRow,drawDetail,paging,columns,cells}){
 const root=el(id);
 if(!root?.querySelector)return null;
 const form=root.querySelector('form'),list=root.querySelector('.directory-list'),detail=root.querySelector('.directory-detail'),pages=root.querySelector('.directory-pages');
 if(!form||!list||!detail||!pages)return null;
 const link=el(id+'-nav');
 link?.addEventListener('click',()=>{if(!root.hidden)root.open=true;});
 let generation=0,detailGeneration=0,filters={},position=1,selection=null;
 const initial=()=>paging==='cursor'?null:1;
 async function load(page=initial()){
  if(root.hidden)return;
  const seq=++generation,params=new URLSearchParams(filters);
  if(paging==='cursor')params.set('limit','20');
  if(page)params.set(paging==='cursor'?'cursor':'page',page);
  list.replaceChildren(cell('p','正在查找…','muted'));pages.replaceChildren();
  try{
   const data=await api(path+'?'+params);
   if(seq!==generation)return;
   position=page;
   list.replaceChildren();
   if(!data.items.length)list.append(cell('p','没有找到符合条件的记录','muted'));
   if(columns&&data.items.length)table(list,columns,data.items,item=>cells(item,()=>open(item.id,data.city)));
   else for(const item of data.items)drawRow(list,item,()=>open(item.id,data.city));
   if(paging==='cursor'){
    if(page)pages.append(button('返回第一页',()=>load()));
    if(data.nextCursor)pages.append(button('下一页',()=>load(data.nextCursor)));
   }else{
    if(page>1)pages.append(button('上一页',()=>load(page-1)));
    if(data.hasMore)pages.append(button('下一页',()=>load(page+1)));
   }
  }catch(error){
   if(seq===generation)list.replaceChildren(cell('p',error.message,'muted'),button('重新读取',()=>load(page)));
  }
 }
 async function open(recordId,city,scroll=true){
  if(root.hidden)return;
  selection={recordId,city};
  const seq=++detailGeneration;
  detail.replaceChildren(cell('p','正在读取记录…','muted'));
  if(scroll)detail.scrollIntoView?.({block:'nearest'});
  try{
   const data=await api(path+'/'+encodeURIComponent(recordId));
   if(seq!==detailGeneration)return;
   detail.replaceChildren();
   const live=()=>seq===detailGeneration;
   const refresh=async()=>{
    if(!live())return;
    const session=csrf;
    await open(recordId,city);
    if(session===csrf&&!root.hidden)await load(position);
   };
   detail.append(button('关闭详情',()=>{
    detailGeneration++;selection=null;detail.replaceChildren();
   }));
   drawDetail(detail,data,{recordId,city,refresh,live});
  }catch(error){
   if(seq===detailGeneration)detail.replaceChildren(cell('p',error.message,'muted'),button('重新读取',()=>open(recordId,city)));
  }
 }
 form.addEventListener('submit',event=>{
  event.preventDefault();detailGeneration++;selection=null;detail.replaceChildren();
  filters=Object.fromEntries(new FormData(form));filters.q=filters.q.trim();load();
 });
 root.addEventListener('toggle',()=>{if(root.open&&!root.hidden&&!list.childNodes.length)load();});
 return {
  open(recordId){activateWorkspace(id,true);root.open=true;return open(recordId);},
  async sync(){
   if(root.hidden||!root.open)return;
   const active=selection;
   await Promise.all([load(position),active?open(active.recordId,active.city,false):undefined]);
  },
  reset(){
   generation++;detailGeneration++;filters={};position=initial();selection=null;
   form.reset();list.replaceChildren();pages.replaceChildren();detail.replaceChildren();root.open=false;
   root.hidden=!permission();
   if(link)link.hidden=root.hidden;
  }
 };
}
const merchantStates={pending:'待初审',in_review:'人工核验中',needs_documents:'待补充材料',approved:'已通过',rejected:'未通过'};
const directoryTime=value=>value?new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'';
function requestReceipts(path,ctx){
 const panel=cell('details'),results=cell('div'),cursors=[''];
 panel.append(cell('summary','申请通知与回执'),results);
 let generation=0;
 async function load(page){
  const attempt=++generation;
  const live=()=>ctx.live()&&panel.isConnected&&attempt===generation;
  const params=new URLSearchParams();
  if(cursors[page-1])params.set('cursor',cursors[page-1]);
  workspaceNotice(results,'正在查询申请回执…');
  try{
   const data=await api(path+'/receipts?'+params);
   if(!live())return;
   results.replaceChildren();
   const mayInspectDelivery=canAdmin('system');
   policyTable(results,['时间','通知','阅读状态',...(mayInspectDelivery?['操作']:[])],data.items.map(notice=>[
    directoryTime(notice.createdAt),notice.title,stateChip(notice.readAt?'已读':'未读',notice.readAt?'good':'wait'),
    ...(mayInspectDelivery?[button('核对投递',()=>openMessageReceipt(notice.id))]:[])
   ]),'此申请暂无站内通知。');
   cursors[page]=data.nextCursor;
   followupPages(results,page,data.hasMore,load);
  }catch(error){if(live())workspaceNotice(results,error.message,()=>load(page));}
 }
 panel.addEventListener('toggle',()=>{if(panel.open)load(1);});
 return panel;
}
function merchantArchive(root,{item},ctx){
 root.append(cell('h3',item.name),cell('p',item.category+' · '+item.district+' · '+merchantStates[item.status]),
  cell('p','申请编号 '+item.id+' · 更新于 '+directoryTime(item.updatedAt),'muted'));
 if(item.reply)root.append(cell('p','给申请人的审核答复'),cell('p',item.reply,'directory-note'));
 if(item.timeline.length){
  const labels={...merchantStates,merchant_offline_evidence_recorded:'已登记线下核验材料',merchant_approved:'已确认开通',
   merchant_qualification_renewed:'续核已登记',merchant_qualification_revoked:'资质已撤销',merchant_qualification_reinstated:'资质已恢复'};
  const history=cell('details');history.append(cell('summary','办理记录'));
  for(const event of item.timeline)history.append(cell('p',directoryTime(event.createdAt)+' · '+labels[event.action]+
   (event.actor?' · '+event.actor:'')));
  root.append(history);
 }
 if(currentAdminAccount)root.append(requestReceipts('/admin/api/merchant-applications/'+encodeURIComponent(item.id),ctx));
 const pending=['pending','in_review','needs_documents'].includes(item.status);
 const actions=cell('div','','actions');root.append(actions);
 if(canAdmin('operations')&&pending){
  for(const [status,label] of [['in_review','进入人工核验'],['needs_documents','要求补材料'],['rejected','退回申请']]){
   actions.append(button(label,async()=>{
    const reply=await adminPrompt('填写给申请人看的审核答复');
    if(!reply||!ctx.live())return;
    await api('/admin/api/review','POST',{id:item.id,target:'merchant',status,reason:reply,version:item.version});
    if(!ctx.live())return;
    notify('审核答复已保存');await ctx.refresh();await loadTasks();
   },status==='rejected'));
  }
 }
 if(!canAdmin('qualification'))return;
 root.append(cell('p','经营主体 '+(item.licenseHolder||'未登记')+' · 登记编号 '+(item.registrationCode||'未登记')),
  cell('p','核验工单 '+(item.evidenceReference||'未登记'),'muted'));
 if(item.licenseFileId&&/^[a-f0-9-]{36}$/i.test(item.licenseFileId)){
  const link=cell('a','下载私有证照材料');link.href='/admin/api/licenses/'+item.licenseFileId;link.rel='noopener';root.append(link);
 }
 if(pending&&currentAdminAccount)root.append(offlineEvidenceEditor(item,ctx.refresh));
 if(item.status==='approved'&&item.merchantActive&&currentAdminAccount){
  root.append(cell('h4','经营主体资质'));
  renderMerchantQualification(root,item,async()=>{await ctx.refresh();await loadMerchantRenewals();});
 }
 if(item.status==='in_review'&&item.offlineEvidenceId){
  actions.append(button('人工核验后开通',async()=>{
   const note=await adminPrompt('填写实际核验的依据');
   if(!note||!ctx.live()||!await adminConfirm('确认已核实经营主体和适用资质？')||!ctx.live())return;
   await api('/admin/api/approve-merchant','POST',{id:item.id,note,manuallyVerified:true,evidenceId:item.offlineEvidenceId});
   if(!ctx.live())return;
   notify('商家已开通');await ctx.refresh();await loadTasks();
  }));
 }
}
function mapLocationEditor(root,{target,point,source,city},ctx){
 const id=ctx.recordId;
 root.append(cell('h3',target?.title||source?.title||'原内容已停止公开'),cell('p','记录编号 '+id,'muted'));
 if(point){
  const state=point.approved?(target?'已登记公开点位':'原内容已隐藏，点位登记仍保留'):'点位已撤下';
  root.append(cell('p',state+' · '+directoryTime(point.updatedAt)));
 }
 if(point?.approved)root.append(button('撤下点位',async()=>{
  const note=await adminPrompt('填写撤下点位的原因');
  if(!note||!ctx.live()||!await adminConfirm('确认从小程序地图撤下此点位？')||!ctx.live())return;
  await api('/admin/api/map-locations/'+id+'/withdraw','POST',{note,version:point.version});
  notify('点位已撤下');await ctx.refresh();
 },true));
 if(!target){
  root.append(cell('p','原商家或服务已停止公开。恢复原业务公开状态后可重新登记点位。','muted'));
  return;
 }
 city=city||ctx.city;
 if(!city){
  root.append(cell('p','当前无法读取区县，请刷新后重试。','muted'));
  return;
 }
 const form=cell('form',null,'editor-form');
 root.append(form);
 const field=(name,control)=>accountField(form,name,control);
 const district=field(city.name+'区县',cell('select'));
 for(const row of city.districts){
  const option=cell('option',row.name);option.value=row.code;district.append(option);
 }
 const matched=city.districts.find(row=>row.name===target.district);
 district.value=matched?.code||point?.districtCode||'';
 district.required=true;district.disabled=!!matched;
 const longitude=field('腾讯地图经度（GCJ‑02）',cell('input'));
 const latitude=field('腾讯地图纬度（GCJ‑02）',cell('input'));
 for(const [input,value,min,max] of [[longitude,point?.longitude,-180,180],[latitude,point?.latitude,-90,90]]){
  input.type='number';input.step='any';input.min=min;input.max=max;input.required=true;input.value=value??'';
 }
 const precision=field('公开精度',cell('select'));
 for(const [value,label] of [['approximate','仅公开附近范围（保留两位小数）'],['public_business','公开经营场所的准确点位']]){
  const option=cell('option',label);option.value=value;precision.append(option);
 }
 precision.value=point?.precision||'approximate';
 const note=field('核验依据',cell('textarea'));note.required=true;note.minLength=8;note.maxLength=500;
 const verified=field('已核对坐标对应实际公开经营场所',cell('input'));verified.type='checkbox';verified.required=true;
 const save=cell('button','保存并公开点位');save.type='submit';form.append(save);
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(save.disabled||!ctx.live())return;save.disabled=true;
  try{
   await api('/admin/api/map-locations/'+id,'PUT',{kind:target.kind,cityCode:city.code,districtCode:district.value,
    longitude:longitude.value,latitude:latitude.value,precision:precision.value,categoryId:point?.categoryId||target.categoryId||'',
    approved:verified.checked,verificationNote:note.value.trim(),version:point?.version||null});
   if(ctx.live()){notify('公开点位已保存');await ctx.refresh();}
  }catch(error){if(ctx.live())notify(error.message);}
  finally{save.disabled=false;}
 });
}
const reportSources={content:'信息、服务与会话',industry:'行业项目',home:'同城资讯',memorial:'纪念馆'};
const reportStates={pending:'待核查',handled:'已处理',dismissed:'未采纳'};
const reportKinds={publication:'内容',service:'预约服务',user:'会话用户',message:'站内消息',impersonation:'冒用',privacy:'隐私',rights:'权利',other:'其他'};
const reportReasons={false_info:'信息失实',spam:'垃圾广告',unsafe:'安全风险',other:'其他'};
function reportArchive(root,{item},ctx){
 const {id,source,kind,status,reason,description,reply,targetId,targetTitle,targetStatus,createdAt,reviewedAt,revision}=item;
 const card=row(root,reportSources[source]+' · '+reportStates[status],id);
 card.append(cell('p','提交时间 '+directoryTime(createdAt),'muted'));
 if(reviewedAt)card.append(cell('p','处理时间 '+directoryTime(reviewedAt),'muted'));
 if(Object.hasOwn(reportKinds,kind))card.append(cell('p','核查对象 '+reportKinds[kind]));
 if(reason)card.append(cell('p','问题分类 '+(reportReasons[reason]||reason)));
 if(targetTitle)card.append(cell('p',targetTitle+(targetStatus&&recordStates[targetStatus]?' · '+recordStates[targetStatus]:'')));
 if(targetId)card.append(cell('p','关联记录 '+targetId,'muted'));
 if(description)card.append(cell('p',description));
 if(reply)card.append(cell('p','用户收到的答复：'+reply));
 const actions=cell('div','','actions');card.append(actions);
 actions.append(button('刷新本条',ctx.refresh));
 if(status!=='pending'&&canAdmin('system'))actions.append(button('核对消息回执',()=>openMessageReceipt(id)));
 if(targetId&&(source==='industry'||source==='content'&&['publication','service'].includes(kind)))
  actions.append(button('查看关联发布档案',()=>showPublicationArchive(card,targetId)));
 if(source==='memorial'){
  if(Number.isInteger(item.targetRevision))actions.append(button('核对纪念馆资料',
   ()=>openReceiptRecord({type:'memorial',id:targetId})));
  if(status==='pending')memorialReportActions(actions,item,ctx.refresh);
 }else if(['home','industry'].includes(source)){
  const context=cell('details'),contents=cell('div');
  context.append(cell('summary',source==='home'?'核对资讯原文':'核对行业业务原文'),contents);card.append(context);
  context.addEventListener('toggle',()=>{if(context.open&&!contents.hasChildNodes())renderReportVersions(contents,id,source,async()=>{
   await ctx.refresh();await loadTasks();
  });});
 }else if(status==='pending'){
  actions.append(button('进入待办处理',async()=>{await openTask('report',id);if(ctx.live())el('task-detail').scrollIntoView({behavior:'smooth',block:'start'});}));
 }
}
const privacyKinds={access:'数据访问',correction:'数据更正',deletion:'数据删除',closure:'账号注销'};
const privacyStates={pending:'待受理',reviewing:'处理中',responded:'已答复',rejected:'未受理',cancelled:'已撤回'};
const privacyHistoryLabels={privacy_request_reviewing:'受理请求',privacy_request_responded:'答复请求',
 privacy_request_rejected:'不予受理',privacy_request_closure_executed:'执行账号注销'};
function privacyArchive(root,{item},ctx){
 const {id,kind,status,reason,response,revision,updatedAt}=item;
 const card=row(root,privacyKinds[kind]+' · '+privacyStates[status],id);
 if(updatedAt)card.append(cell('p','更新于 '+directoryTime(updatedAt),'muted'));
 if(reason)card.append(cell('p',reason));
 if(response)card.append(cell('p','给用户的答复 '+response));
 if(item.accountClosed)card.append(cell('p','账号已注销，后续答复仅归入办理档案。','muted'));
 if(item.history?.length){
  const history=cell('details');
  history.append(cell('summary','办理记录与核验依据'));
  for(const event of item.history){
   const entry=cell('div','','item');
   const actor={operator:'运营角色',superadmin:'超级管理员角色'}[event.actor]||event.actor||'历史记录';
   entry.append(cell('strong',privacyHistoryLabels[event.action]),
    cell('p',directoryTime(event.createdAt)+' · '+actor,'muted'));
   if(event.scope)entry.append(cell('p','处理范围 '+event.scope));
   if(event.internalNote)entry.append(cell('p','核验依据 '+event.internalNote));
   history.append(entry);
  }
  card.append(history);
 }
 if(currentAdminAccount)card.append(requestReceipts('/admin/api/privacy-requests/'+encodeURIComponent(id),ctx));
 if(!['pending','reviewing'].includes(status))return;
 const actions=cell('div','','actions');
 const processing=cell('details');
 processing.append(cell('summary','处理范围与内部备注'));
 const scope=accountField(processing,'经核实的处理范围',cell('input'));
 scope.maxLength=300;scope.placeholder='例如更正昵称，保留依法留存的审计';
 const note=accountField(processing,'内部核验依据',cell('textarea'));
 note.maxLength=500;note.placeholder='仅记核验依据及工单编号，勿填证件号';
 card.append(processing);
 for(const next of [...(status==='pending'?['reviewing']:[]),...(kind==='closure'?[]:['responded']),'rejected']){
  const label={reviewing:'标记处理中',responded:'记录答复',rejected:'说明不予受理'}[next];
  actions.append(button(label,async()=>{
   const answer=await adminPrompt('填写实际处理范围及答复，用户可见，至少8字');
   if(!answer||!ctx.live())return;
   await api('/admin/api/privacy-requests/'+id,'POST',{status:next,response:answer,revision,scope:scope.value.trim(),internalNote:note.value.trim()});
   if(ctx.live()){notify('已保存办理答复');await ctx.refresh();await loadTasks();}
  },next==='rejected'));
 }
 if(kind==='closure'&&canRole('operator'))actions.append(closureButton(id,item));
 card.append(actions);
}
let merchantIntake,mapDirectory,reportDirectory,privacyDirectory;
function resetOperationsDirectories(){
 merchantIntake?.reset();mapDirectory?.reset();reportDirectory?.reset();privacyDirectory?.reset();
 el('task-detail')?.replaceChildren();
 const geoCheck=el('geocoder-check');if(geoCheck)geoCheck.disabled=false;
 const geoResult=el('geocoder-result');if(geoResult)geoResult.textContent='';
 el('publication-record-search')?.reset();
 el('publication-record-result')?.replaceChildren();
 if(typeof resetWorkflowRecord==='function')resetWorkflowRecord();
}
function openMerchantIntake(id){return merchantIntake?.open(id);}
async function process(url,data,description){
 const session=csrf;
 if(!await adminConfirm('确定执行“'+description+'”？')||session!==csrf)return false;
 await api(url,'POST',data);
 if(session!==csrf)return false;
 notify('处理成功');await reload();return session===csrf;
}
function renderServiceReviewActions(root,service,submit){
 for(const [status,label] of [['published','上架服务'],['disabled','驳回服务']])root.append(button(label,async()=>{
  const session=csrf,response=status==='disabled'?await adminPrompt('填写商家可见的审核结果和原因（至少8字）'):'';
  if(status==='disabled'&&!response||session!==csrf)return;
  await submit('/admin/api/review-service',{id:service.id,status,expectedRevision:service.reviewRevision,response},label);
 },status==='disabled'));
}
function offlineEvidenceEditor(merchant,onSaved,{renewal=false}={}){
 const details=cell('details'),form=cell('form',null,'editor-form');
 const reinstatement=renewal&&!!merchant.revokedAt;
 const title=reinstatement?'重新核验并恢复资质':renewal?'登记续核结果':merchant.offlineEvidenceId?'更新线下核验记录':'登记线下核验结果';
 details.append(cell('summary',title),form);
 const fields=[
  ['registrationCode','经营主体登记编号',merchant.registrationCode,40],
  ['licenseHolder','登记主体名称',merchant.licenseHolder,120],
  ['evidenceReference','外部核验工单编号',renewal?'':merchant.evidenceReference,160],
  ['summary','已核对的材料范围和结论','',500]
 ];
 const controls=Object.fromEntries(fields.map(([key,label,value,maxLength])=>{
  const control=accountField(form,label,cell('input'));
  control.value=value||'';control.required=true;control.maxLength=maxLength;
  control.readOnly=renewal&&!!value&&['registrationCode','licenseHolder'].includes(key);
  return [key,control];
 }));
 const source=accountField(form,'核验来源',cell('select'));
 for(const [value,label] of Object.entries({original_document:'线下核对证照原件',official_registry:'主管部门官方登记查询',issuer_confirmation:'签发机构核实'})){
  const option=cell('option',label);option.value=value;source.append(option);
 }
 const expiry=accountField(form,'核验有效期至',cell('input'));expiry.type='date';expiry.required=true;
 const save=cell('button','保存核验记录');save.type='submit';form.append(save);
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(save.disabled)return;save.disabled=true;
  try{
   const confirmation=reinstatement?'确认新的线下材料支持恢复同一经营主体的资质。恢复后，仍在上架状态的服务将重新公开并接受预约。':'确认已完成线下核验，并已核对主体、材料来源及有效期。';
   const session=csrf;
   if(!await adminConfirm(confirmation)||session!==csrf||form.isConnected===false)return;
   const values=Object.fromEntries(Object.entries(controls).map(([key,control])=>[key,control.value.trim()]));
   const action=reinstatement?'qualification-reinstatement':renewal?'renewal':'offline-evidence';
   await api('/admin/api/merchant-applications/'+merchant.id+'/'+action,'POST',{...values,
    source:source.value,validUntil:expiry.value+'T23:59:59+08:00',previousEvidenceId:merchant.offlineEvidenceId||null,verified:true});
   notify(reinstatement?'商家资质已恢复':renewal?'商家续核已保存':'线下核验记录已保存，待确认开通');
   if(renewal)await onSaved();
   else {await reload();if(onSaved)await onSaved();}
  }catch(error){notify(error.message);}finally{save.disabled=false;}
 });
 return details;
}
async function revokeMerchantQualification(merchant,refresh,live){
 const note=await adminPrompt('填写已核对的资质撤销依据及工单引用');
 if(!note||!live()||!await adminConfirm('确认撤销「'+merchant.name+'」的主体资质。门店和可预约服务将停止公开，商家仍可处理已确认预约。')||!live())return;
 try{
  await api('/admin/api/merchant-applications/'+merchant.id+'/qualification-revocation','POST',{
   previousEvidenceId:merchant.offlineEvidenceId||null,note,confirmed:true
  });
 }catch(error){if(error.status===409&&live())await refresh();throw error;}
 if(!live())return;
 notify('商家资质已撤销');
 await refresh(true);
}
function renderMerchantQualification(root,item,refresh){
 const session=csrf,live=()=>session===csrf&&root.isConnected;
 const expiry=item.validUntil&&new Date(item.validUntil);
 const date=expiry?expiry.toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}):'';
 const validity=item.revokedAt?'已撤销 '+directoryTime(item.revokedAt):date?(expiry<=new Date()?'已到期 '+date:'有效期至 '+date):'待补录有效期';
 root.append(cell('p',validity),offlineEvidenceEditor(item,()=>live()&&refresh(),{renewal:true}));
 if(!item.revokedAt)root.append(button('撤销资质',()=>revokeMerchantQualification(item,refresh,live),true));
}
let merchantRenewalGeneration=0;
async function loadMerchantRenewals(cursor=''){
 const section=el('merchant-renewals');
 if(!section)return;
 const generation=++merchantRenewalGeneration;
 const paging=el('merchant-renewal-paging'),list=el('merchant-renewal-list'),scope=el('merchant-qualification-scope');
 section.hidden=!(canRole('verifier')&&currentAdminAccount);
 paging.replaceChildren();list.replaceChildren();
 if(section.hidden){scope.value='due';return;}
 try{
  const data=await api('/admin/api/merchant-renewals?scope='+scope.value+(cursor?'&cursor='+encodeURIComponent(cursor):''));
  if(generation!==merchantRenewalGeneration)return;
  renderItems('merchant-renewal-list',data.items,(root,item)=>{
   const card=row(root,item.name,item.district);
   card.append(button('打开原入驻申请',()=>openMerchantIntake(item.id)));
   renderMerchantQualification(card,item,revoked=>{
    if(revoked&&scope.value==='due')scope.value='revoked';
    return loadMerchantRenewals();
   });
  });
  if(cursor)paging.append(button('返回第一页',()=>loadMerchantRenewals()));
  if(data.hasMore)paging.append(button('下一页',()=>loadMerchantRenewals(data.nextCursor)));
 }catch(error){
  if(generation!==merchantRenewalGeneration)return;
  list.append(cell('p',error.message));
  paging.append(button('重试',()=>loadMerchantRenewals(cursor)));
 }
}
async function reload(){
 const specialty={categories:()=>loadProjectCatalog(), 'data-center':()=>loadAnalytics(), 'system-status':()=>loadSystemStatus(),
  'home-console':()=>loadHomeConsole(), 'workflow-console':()=>loadWorkflowConsole(), 'memorial-console':()=>loadMemorialConsole(),
  'memorial-comments':()=>loadMemorialComments(), 'review-rechecks':()=>loadRechecks(), 'admin-inbox':()=>loadAdminInbox()};
 refreshAdminInboxCount();
 const workspace=document.querySelector('[data-workspace-link][aria-current=page]');
 if(workspace)renderWorkspaceChrome(workspace.dataset.workspaceParent,activeWorkspace);
 const results=await Promise.allSettled([loadTasks(),reloadBusinessSections(),specialty[activeWorkspace]?.(),loadPlatformWorkspace(activeWorkspace)]);
 if(results[1].status==='rejected')notify(results[1].reason.message);
}
async function reloadBusinessSections(){
 await Promise.all([reportDirectory?.sync(),privacyDirectory?.sync()]);
 await loadMerchantRenewals();
 if(canAdmin('operations'))await loadPointsRules();else el('points-rules').replaceChildren();
 const [queue,config,comments,trust]=await Promise.all([api('/admin/api/queue'),api('/admin/api/catalog'),canAdmin('operations')?api('/admin/api/comments'):Promise.resolve({items:[]}),api('/admin/api/trust?limit=20')]);
 const availability=el('publishing-availability');
 if(availability)availability.textContent=config.publishingApproved===false?'正式发布总开关未开启。请先核对微信服务类目和运营准入。':'正式发布总开关已开启。各项目仍须满足分类、资质及审核条件。';
 renderTrust(trust);
 if(Object.values(userFilters).some(Boolean))await loadTrustPage('users',0);
 renderItems('regions',config.regions||[],(root,x)=>{
  const r=row(root,x.name,x.enabled?'已启用 · '+(config.publishingApproved===false?'等待总开关':'可按发布规则受理'):'已停用 · 不接收新发布'),actions=cell('div','','actions');
  if(canAdmin('operations'))actions.append(button(x.enabled?'停用':'启用',()=>process('/admin/api/regions/status',{name:x.name,enabled:!x.enabled},x.enabled?'停用地区':'启用地区'),x.enabled));r.append(actions);
 });
 renderItems('categories',config.categories||[],(root,x)=>{
  const r=row(root,x.name,x.restricted?'受限业务 · 不可由后台解锁':(x.enabled?(config.publishingApproved===false?'分类启用 · 等待总开关':'允许按规则提交'):'暂停新业务')),actions=cell('div','','actions');
  if(canAdmin('operations')&&!x.restricted)actions.append(button(x.enabled?'暂停':'恢复',()=>process('/admin/api/categories/status',{id:x.id,enabled:!x.enabled},x.enabled?'暂停分类':'恢复分类'),x.enabled));
  r.append(actions);
 });
 el('admin-districts').replaceChildren(...(config.regions||[]).filter(x=>x.enabled).map(x=>new Option(x.name,x.name)));
 renderItems('publications',queue.publications||[],(root,x)=>{
  const r=row(root,x.title,({used:'二手闲置',housing:'房屋信息',community:'邻里社区',service:'服务需求'}[x.type]||x.type)+' · '+x.district,x.description||x.detail),actions=cell('div','','actions');
  if(canRole('verifier')&&x.type==='housing')actions.append(button('核验本条房源材料',async()=>{const reference=await adminPrompt('已实际核验的外部材料工单编号'),reason=await adminPrompt('房源产权或授权核验过程'),validUntil=await adminPrompt('材料真实有效期 YYYY-MM-DD');if(!reference||!reason||!validUntil)return;const scope='publication:'+x.id,prior=(await api('/admin/api/trust/users/'+x.userId+'/qualification?scope='+encodeURIComponent(scope))).qualification;await process('/admin/api/trust/users/'+x.userId+'/qualification',{scope,reference,reason,validUntil,status:'verified',revision:prior?.revision||0,manuallyVerified:true},'核验此条房源材料');}));
  if(x.attributes)r.append(cell('p',Object.values(x.attributes).filter(Boolean).join(' · '),'muted'));
  for(const id of x.imageIds||[]){if(!/^[a-f0-9-]{36}$/i.test(id))continue;const image=document.createElement('img');image.src='/admin/api/media/'+id+'?size=thumb';image.alt='待审核内容图片';image.className='content-preview';r.append(image);}
  if(canAdmin('operations'))actions.append(button('读取并逐项审核',()=>openTask('publication',x.id)));
  if(canAdmin('operations'))publicationRecordsButton(r,x.id);
  r.append(actions);
 });
 renderItems('merchants',queue.merchantApplications||[],(root,x)=>{
  if(currentAdminAccount){
   row(root,x.name,x.category+' · '+x.district+' · '+(merchantStates[x.status]||x.status),x.id).append(button('打开商家入驻办理',()=>openMerchantIntake(x.id)));
   return;
  }
  const r=row(root,x.name,x.category+' · '+x.district+' · '+x.status,x.evidenceRestricted?'商家敏感材料仅供业务核验角色读取。':`主体名称：${x.licenseHolder||'未提交'} ；登记编号：${x.registrationCode||'未提交'} ；线下核验编号：${x.evidenceReference||'未提交'}`),actions=cell('div','','actions');
  if(x.licenseFileId&&/^[a-f0-9-]{36}$/i.test(x.licenseFileId)){
   const link=cell('a','下载私有证照图片（仅管理员）');link.href='/admin/api/licenses/'+x.licenseFileId;link.rel='noopener';r.append(link);
  }
  if(canAdmin('operations'))for(const [status,label] of [['in_review','标记初审'],['needs_documents','需要补充资料'],['rejected','拒绝申请']])actions.append(button(label,async()=>{const reason=await adminPrompt('填写给申请人看的审核答复');if(reason)await process('/admin/api/review',{target:'merchant',id:x.id,status,reason,version:x.version},label);},status==='rejected'));
  if(canRole('verifier')&&currentAdminAccount)r.append(offlineEvidenceEditor(x));
  if(canRole('verifier')&&x.status==='in_review'&&x.registrationCode&&x.licenseHolder&&x.evidenceReference&&(!currentAdminAccount||x.offlineEvidenceId)){
   actions.append(button('人工核验后开通',async()=>{
    const note=await adminPrompt('填写线下核验依据（不少于 8 字，不得只凭编号自动开通）');if(!note)return;
    if(!await adminConfirm('我已在平台外人工检查经营主体证照和适用资质，确认真实性，并愿意留存审计记录。'))return;
    await api('/admin/api/approve-merchant','POST',{id:x.id,note,manuallyVerified:true,evidenceId:x.offlineEvidenceId||null});notify('商家已通过人工确认');await reload();
   }));
  }r.append(actions);
 });
 renderItems('services',queue.services||[],(root,x)=>{
  const r=row(root,x.title,'参考价 '+x.price+' · '+x.district,x.description),actions=cell('div','','actions');
  for(const id of x.imageIds||[]){if(!/^[a-f0-9-]{36}$/i.test(id))continue;const image=document.createElement('img');image.src='/admin/api/media/'+id+'?size=thumb';image.alt='待审核服务图片';image.className='content-preview';r.append(image);}
  if(x.industryLink){actions.append(button('读取项目范围并审核',()=>openTask('service',x.id)));return;}
  renderServiceReviewActions(actions,x,process);
  r.append(actions);
 });
 renderItems('comments',comments.items||[],(root,x)=>{
  const r=row(root,x.title,'历史留言待处理',x.body),actions=cell('div','','actions');
  for(const [status,label] of [['rejected','拒绝历史留言']])actions.append(button(label,async()=>{const reason=await adminPrompt('审核说明')||'';await process('/admin/api/comments/review',{id:x.id,status,reason},label);},status==='rejected'));r.append(actions);
 });
 renderItems('reports',queue.reports||[],(root,x)=>{
  const r=row(root,`举报：${x.reason}`,x.targetType+' · '+x.targetId,x.description),actions=cell('div','','actions');
  if(canAdmin('evidence')&&x.targetType==='message')actions.append(button('读取被举报消息（记录审计）',async()=>{const evidence=await api('/admin/api/reports/'+x.id+'/evidence');r.append(cell('p',evidence.body||'消息不可用'));}));for(const [decision,label] of [['dismissed','不予处理'],['removed',x.targetType==='user'?'确认用户举报（另行处置）':'确认违规并移除']])actions.append(button(label,async()=>{const note=await adminPrompt('处理说明（不少于 5 字）');if(!note)return;await process('/admin/api/review-report',{id:x.id,decision,note},label);},decision==='removed'));
  r.append(actions);
 });
}
let personalLogin=true,currentAdminAccount=null;
async function connected(){
 let result;
 try{result=await api('/admin/api/session');}
 catch(error){
  csrf='';adminRole='';adminPermissions=[];currentAdminAccount=null;taskGeneration++;taskDetailGeneration++;activeWorkspace='';
  taskRequest?.abort();analyticsRequest?.abort();systemRequest?.abort();projectRequest?.abort();el('workspace-environment').hidden=true;
  toggleWorkspaceMenu(false);resetCharityConsole();resetOperationsDirectories();
  for(const id of ['dashboard','refresh','logout','current-admin','admin-accounts','platform-search-button'])el(id).hidden=true;
  await loadMerchantRenewals();
  el('admin-accounts-body').replaceChildren();
  resetAdminFollowups();
  el('current-admin').textContent='';
  el('login').hidden=false;
  if(error.status!==401){notify(error.message);return;}
  try{
   personalLogin=(await api('/admin/api/login-mode')).personalAccounts===true;
   el('personal-login').hidden=!personalLogin;el('legacy-login').hidden=personalLogin;
   el('admin-username').required=personalLogin;el('admin-username').disabled=!personalLogin;
  }catch(modeError){notify(modeError.message);}
  return;
 }
 userFilters={};el('user-filters').reset();el('admin-user-detail').replaceChildren();
 csrf=result.csrf;adminRole=result.role;adminPermissions=result.permissions||[];currentAdminAccount=result.account;resetCharityConsole();resetOperationsDirectories();
 taskPage=1;el('task-kind').value='';el('workspace-environment').textContent=result.environment==='production'?'生产':'本地';el('workspace-environment').hidden=false;el('region-form').hidden=!canAdmin('operations');el('login').hidden=true;
 for(const id of ['dashboard','refresh','logout','platform-search-button'])el(id).hidden=false;
 el('current-admin').textContent=result.account?.displayName||'';el('current-admin').hidden=!result.account;
 el('admin-accounts').hidden=!(result.account&&result.role==='superadmin');
 resetAdminFollowups();
 syncWorkspacePermissions();
 refreshAdminInboxCount();
 activateWorkspace(globalThis.location?.hash.slice(1)||defaultWorkspace);
 if(!el('admin-accounts').hidden){try{await loadAdminAccounts(result.account.id);}catch(error){notify(error.message);}}
 try{await reload();}catch(error){notify(error.message);}
}
el('login-form').addEventListener('submit',async e=>{
 e.preventDefault();const submit=el('login-submit');
 if(submit.disabled)return;submit.disabled=true;
 const password=el('password').value;
 el('password').value='';
 try{
  const credential=personalLogin?{username:el('admin-username').value.trim()}:{role:el('admin-role').value};
  await api('/admin/api/login','POST',{...credential,password});notify('登录成功');await connected();
 }catch(error){notify(error.message);}finally{submit.disabled=false;}
});
merchantIntake=operatorDirectory('merchant-intake',{path:'/admin/api/merchant-applications',paging:'cursor',
 permission:()=>canAdmin('operations')||canAdmin('qualification'),
 columns:['商家名称','行业','地区','审核状态','更新时间','操作'],
 cells:(item,open)=>[item.name,item.category,item.district,recordChip(item.status,merchantStates[item.status]),
  shortDate(item.updatedAt),button('查看办理记录',open)],drawDetail:merchantArchive});
mapDirectory=operatorDirectory('map-directory',{path:'/admin/api/map-locations',paging:'page',permission:()=>canAdmin('operations'),
 columns:['点位名称','类别','地区','公开状态','更新时间','操作'],
 cells(item,open){
  const label={published:'已公开',withdrawn:'已撤下',awaiting:'待登记',detached:'原内容已停止公开'}[item.status];
  return [item.title,item.kind==='merchant'?'商家':'预约服务',item.district,
   stateChip(label,item.status==='published'?'good':item.status==='detached'?'bad':'wait'),
   shortDate(item.updatedAt),button('查看点位',open)];
 },drawDetail:mapLocationEditor});
el('geocoder-check').addEventListener('click',async()=>{
 const control=el('geocoder-check'),output=el('geocoder-result'),session=csrf;
 if(control.disabled||!canAdmin('operations'))return;
 control.disabled=true;output.textContent='正在测试襄阳定位解析…';
 try{
  const result=await api('/admin/api/map-locations/geocoder-check','POST',{});
  if(session!==csrf)return;
  const stage={timeout:'腾讯地图响应超时',connection:'连接腾讯地图失败',http:'腾讯地图 HTTP 请求失败',response:'腾讯地图响应内容异常',provider:'腾讯地图拒绝本次解析'};
  const detail=Number.isInteger(result.providerStatus)?'，腾讯状态码 '+result.providerStatus:
   Number.isInteger(result.httpStatus)?'，HTTP '+result.httpStatus:'';
  output.textContent=result.ok?'定位解析正常 · '+[result.cityName,result.districtName].filter(Boolean).join(' · '):
   result.error==='GEOCODER_NOT_CONFIGURED'?'服务器尚未配置腾讯地图服务':
   (stage[result.stage]||'测试坐标未解析到襄阳')+detail;
 }catch(error){if(session===csrf)output.textContent=error.message;}
 finally{if(session===csrf)control.disabled=false;}
});
reportDirectory=operatorDirectory('report-directory',{path:'/admin/api/report-records',paging:'cursor',permission:()=>canAdmin('operations'),
 columns:['举报编号','举报对象','来源','状态','提交时间','处理时间','操作'],
 cells:(item,open)=>[shortId(item.id),item.targetTitle||reportKinds[item.kind]||'—',reportSources[item.source],stateChip(reportStates[item.status],item.status==='pending'?'wait':item.status==='handled'?'good':'info'),
  shortDate(item.createdAt),shortDate(item.reviewedAt),button('查看举报记录',open)],drawDetail:reportArchive});
privacyDirectory=operatorDirectory('privacy-directory',{path:'/admin/api/privacy-requests',paging:'cursor',permission:()=>canAdmin('privacy'),
 drawRow(root,item,open){row(root,privacyKinds[item.kind]+' · '+privacyStates[item.status],directoryTime(item.createdAt),item.id).append(button('读取办理记录',open));},
 drawDetail:privacyArchive});
el('refresh').addEventListener('click',async()=>{
 const control=el('refresh');
 control.disabled=true;
 try{await reload();notify('已刷新');}
 catch(error){notify(error.message);}
 finally{control.disabled=false;}
});
setupWorkspaceNavigation();
refreshPlatformBrand();
connected();
el('merchant-qualification-scope')?.addEventListener('change',()=>loadMerchantRenewals());

el('region-form').addEventListener('submit',async e=>{e.preventDefault();const name=el('region-name').value.trim();try{await api('/admin/api/regions','POST',{name});el('region-name').value='';notify('地区已创建');await reload();}catch(err){notify(err.message);}});

el('logout').addEventListener('click',async()=>{
 const control=el('logout');
 control.disabled=true;
 try{
  await api('/admin/api/logout','POST',{});
  if(globalThis.location?.replace){globalThis.location.replace(globalThis.location.pathname);return;}
  csrf='';
  await connected();
 }catch(error){notify(error.message);}
 finally{control.disabled=false;}
});

function until(days){return new Date(Date.now()+days*86400e3).toISOString();}
let trustView={},trustCursors={},trustGenerations={},userFilters={};
async function loadTrustPage(section,delta){const state=trustCursors[section]||{index:0,cursors:['']},index=state.index+delta;if(index<0)return;const cursor=delta>0?trustView.pagination?.[section]?.nextCursor:state.cursors[index];if(delta>0&&!cursor)return;const session=csrf,generation=trustGenerations[section]=(trustGenerations[section]||0)+1;try{const result=await api('/admin/api/trust?limit=20&section='+encodeURIComponent(section)+(section==='users'?'&'+new URLSearchParams(userFilters):'')+(cursor?'&cursor='+encodeURIComponent(cursor):''));if(session!==csrf||generation!==trustGenerations[section])return;const cursors=state.cursors.slice();cursors[index]=cursor||'';trustCursors[section]={index,cursors};renderTrust({...trustView,[section]:result[section],pagination:{...trustView.pagination,...result.pagination}},true);}catch(e){notify('列表读取失败：'+e.message);}}
function adminUserActions(x){
 const actions=cell('div','','actions'),session=csrf;
 if(canRole('verifier'))actions.append(button('核验房源或分类授权',async()=>{
  const scope=await adminPrompt('填写适用范围：housing（分类发布资格）、具体分类 ID，或 publication:信息ID（仅本条材料）');if(!scope)return;
  const reference=await adminPrompt('填写实际已核验的外部材料工单编号（字母开头，不含身份证/手机号）');if(!reference)return;
  const reason=await adminPrompt('记录核验过程、授权范围及依据，不填写证件号码');if(!reason)return;const validUntil=await adminPrompt('材料实际有效期，填写 YYYY-MM-DD，不能晚于材料到期时间');if(!validUntil||session!==csrf)return;
  const old=(await api('/admin/api/trust/users/'+x.id+'/qualification?scope='+encodeURIComponent(scope))).qualification;
  if(session!==csrf)return;
  await process('/admin/api/trust/users/'+x.id+'/qualification',{scope,reference,reason,status:'verified',validUntil,revision:old?.revision||0,manuallyVerified:true},'确认已完成业务材料核验');
 }));
 return actions;
}
function renderTrust(trust,preserve=false){
 if(!preserve){trustCursors={};trustGenerations={};}trustView=trust;
 adminRole=trust.role;
 const users=el('trust-users');
 users.replaceChildren();
 if(trust.users?.length)table(users,['用户','账号编号','手机号','账号状态','注册时间','操作'],trust.users,x=>{
  const label=cell('span','','identity-cell');
  label.append(userInitial(x.name),cell('span',x.name||'未设置昵称'));
  const phone=x.phoneVerified&&x.maskedPhone?x.maskedPhone:stateChip(x.phoneVerified?'已验证':'未验证',x.phoneVerified?'good':'info');
  return [label,shortId(x.id),phone,recordChip(x.status,userStates[x.status]||'待核对'),
   shortDate(x.createdAt),button('查看档案',()=>openAdminUser(x.id))];
 });
 else workspaceNotice(users,'暂无符合条件的用户。');
 renderItems('trust-qualifications',trust.qualifications||[],(root,x)=>{const r=row(root,x.scope,x.userId,`${x.status} · 到期 ${x.validUntil}`);if(canRole('verifier')&&x.status==='verified')r.append(button('撤销此项核验',async()=>{const reference=await adminPrompt('材料处理工单编号'),reason=await adminPrompt('撤销原因');if(reference&&reason)await process('/admin/api/trust/users/'+x.userId+'/qualification',{scope:x.scope,reference,reason,status:'revoked',revision:x.revision,validUntil:until(1),manuallyVerified:true},'撤销业务核验');},true));});
 renderItems('trust-risks',trust.risks||[],(root,x)=>{const r=row(root,x.targetType+' · '+x.targetId,x.userId,(x.signals||[]).join(' · ')),actions=cell('div','','actions');if(canAdmin('evidence'))actions.append(button('读取相关材料（记录审计）',async()=>{const evidence=await api('/admin/api/trust/risks/'+x.id+'/evidence');r.append(cell('p',evidence.body||'无可读文字'));for(const id of evidence.imageIds||[]){const img=document.createElement('img');img.src='/admin/api/media/'+id+'?size=thumb';img.className='content-preview';img.alt='需复核的图片';r.append(img);}}));actions.append(button('记录复核结果',async()=>{const reason=await adminPrompt('复核结论：说明实际检查内容和处置');if(!reason)return;await process('/admin/api/trust/risks/'+x.id,{reason},'记录人工复核');}));if(x.targetType==='message')actions.append(button('核实后放行暂缓消息',async()=>{const reason=await adminPrompt('说明实际检查消息内容后的放行依据');if(reason)await process('/admin/api/trust/risks/'+x.id,{reason,releaseMessage:true},'放行消息');}));r.append(actions);});
 renderItems('trust-appeals',trust.appeals||[],(root,x)=>{
  const item=row(root,x.userId,accountAppealLabels[x.status],x.reason);
  item.append(button('查看原处置并复核',()=>openReceiptRecord({type:'trust-appeal',id:x.id,userId:x.userId})));
 });
 renderItems('trust-audit',trust.audit||[],(root,x)=>row(root,x.action,x.userId+' · '+x.actorRole,x.reason));
 for(const section of ['users','qualifications','risks','appeals','audit']){if(['risks','appeals','audit'].includes(section)&&!canAdmin('operations'))continue;const root=el('trust-'+section),meta=trust.pagination?.[section],state=trustCursors[section];if((state?.index||0)>0)root.append(button('上一页',()=>loadTrustPage(section,-1)));if(meta?.hasMore)root.append(button('下一页',()=>loadTrustPage(section,1)));}
}

el('task-kind').addEventListener('change',()=>{taskPage=1;el('task-detail').replaceChildren();loadTasks();});

function closureButton(id,detail){return button('执行账号注销',async()=>{const reason=await adminPrompt('填写本人申请核验依据和执行说明（至少8字，不含敏感号码）');if(!reason)return;await process('/admin/api/privacy-requests/'+id+'/execute-closure',{revision:detail.revision,confirmed:true,reason},'注销账号：撤销登录、手机号、公开内容和联系能力；清理个人资料、草稿与收藏，保留必要账本和审计。此操作无法从后台恢复');},true);}

const ruleNames={publication_approved:'信息首次审核通过',publication_valid_7d:'信息持续有效满7天',publication_valid_30d:'信息持续有效满30天',valid_favorite:'获得有效收藏',accepted_contact:'有效联系被接受'};
async function loadPointsRules(){
 try{
  const data=await api('/admin/api/points/rules');
  renderItems('points-rules',data.items,(root,r)=>{
   const card=row(root,ruleNames[r.code]||r.code,(r.enabled?'已启用':'已关闭')+' · 版本 '+r.revision),fields={};
   for(const [key,label,value] of [['amount','每次积分',r.amount],['dailyLimit','该规则每日上限',r.dailyLimit],['publicationDailyLimit','每条信息每日上限',r.publicationDailyLimit],['settlementHours','观察期（小时）',r.settlementHours]]){const l=cell('label',label),input=document.createElement('input');input.type='number';input.min=key==='settlementHours'?24:0;input.max=key==='settlementHours'?72:20;input.value=value;input.disabled=!canRole('operator');l.append(input);card.append(l);fields[key]=input;}
   if(canRole('operator'))for(const enabled of [true,false])card.append(button(enabled?'保存并启用':'保存并关闭',async()=>{const reason=await adminPrompt('记录规则变更依据（至少8字）；旧事件保留原规则快照');if(!reason)return;const values=Object.fromEntries(Object.entries(fields).map(([k,input])=>[k,Number(input.value)]));await process('/admin/api/points/rules/'+r.code,{...values,enabled,revision:r.revision,reason},enabled?'保存并启用此贡献规则':'保存并关闭新事件采集');}));
  });
 }catch(e){el('points-rules').replaceChildren(cell('p','积分规则读取失败：'+e.message));}
}
