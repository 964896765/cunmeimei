'use strict';

const clock = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const actionLabels={risk:'复核风险',merchant:'核验商家',qualification:'核验房源',industrycredential:'核验资质',
 report:'处理举报',industryreport:'核查举报',memorialreport:'处理争议',memorialcomment:'审核留言',appeal:'复核申诉',rewardappeal:'复核申诉',
 charityrequest:'办理申请',charityparticipation:'核验凭证',memorialauth:'核验授权',memorialhall:'审核内容',memorialpublic:'审核公开',
 homereport:'核对纠错',operations:'查看异常',businesscase:'处理争议',privacy:'办理请求',contact:'查看超时',
 benefit:'核销权益',advertiser:'核验主体',points:'复核积分'};

function taskPermissionFor(kind){
 if(['merchant','qualification','advertiser','industrycredential','memorialauth'].includes(kind))return 'qualification';
 if(['charityrequest','charityparticipation'].includes(kind))return 'charity';
 return kind==='privacy'?'privacy':'operations';
}
const queueFilters={kind:'task-kind',focus:'task-focus',owner:'task-owner',days:'task-days',district:'task-district',sort:'task-sort',q:'task-query'};
function boardParams(){
 const query=new URLSearchParams();
 for(const [key,id] of Object.entries(queueFilters)){
  if(el(id).value.trim())query.set(key,el(id).value.trim());
 }
 return query;
}
function refreshQueue(){
 taskPage=1;
 el('task-detail').replaceChildren();
 return loadTasks();
}
function table(root,columns,items,format){
 const scroller=cell('div','','table-scroll'),grid=cell('table','','admin-table');
 scroller.tabIndex=0;
 scroller.setAttribute('role','region');
 scroller.setAttribute('aria-label',columns.join('、'));
 const head=grid.createTHead().insertRow(),body=grid.createTBody();
 for(const label of columns){
  const th=cell('th',label);th.scope='col';head.append(th);
 }
 for(const item of items){
  const row=body.insertRow();
  for(const value of format(item)){
   const column=row.insertCell();
   if(value instanceof Node)column.append(value);
   else column.textContent=value??'—';
  }
 }
 scroller.append(grid);root.append(scroller);
}
function waiting(seconds){
 const hours=Math.floor(Number(seconds)/3600);
 if(hours>=24)return Math.floor(hours/24)+' 天 '+hours%24+' 小时';
 if(hours>0)return hours+' 小时';
 return Math.max(0,Math.floor(Number(seconds)/60))+' 分钟';
}
function queueRows(root,items){
 table(root,['优先级','事项','区县','提交时间','等待','责任人','状态','操作'],items,item=>{
  const rank=cell('span',item.priority<=1?'高':item.priority===2?'中':'低','priority-tag');
  rank.dataset.level=item.priority<=1?'high':item.priority===2?'medium':'low';
  const target=cell('div');
  target.append(cell('strong',item.title||taskNames[item.kind]),cell('small',taskNames[item.kind],'muted'));
  const current={needs_documents:'待补材料',delivery_issue:'履行异常',in_review:'初审中'}[item.metadata?.status];
  const state=cell('span',item.overdue?'已逾期':current||'待处理','queue-status');
  state.dataset.late=String(item.overdue);
  return [rank,target,item.metadata?.district||'—',clock.format(new Date(item.createdAt)),waiting(item.waitingSeconds),item.assignee||'未认领',
   state,button(actionLabels[item.kind]||'审核',()=>openTask(item.kind,item.id))];
 });
}
const queueViews={all:['',''],mine:['','mine'],high:['high',''],overdue:['overdue','']};
function selectQueueView(focus,owner='',reset=false){
 if(reset)el('task-filters').reset();
 el('task-focus').value=focus;
 el('task-owner').value=owner;
 return refreshQueue();
}
function syncQueueViews(){
 const focus=el('task-focus').value,owner=el('task-owner').value;
 const active=focus==='reports'?'':focus|| (owner==='mine'?'mine':'all');
 for(const key of Object.keys(queueViews))el('workbench-'+key).setAttribute('aria-pressed',String(active===key));
}
function queueMetrics(data){
 const root=el('stats');
 if(!data){root.replaceChildren(cell('p','暂时无法读取待办指标','muted'));el('workbench-updated').textContent='';return;}
 const metrics=[['当前待办','count',''],['高风险','high','high'],['已逾期','overdue','overdue'],['待处理举报','reports','reports']];
 root.replaceChildren(...metrics.map(([label,key,filter])=>{
  const item=button(label,()=>selectQueueView(filter,'',true));
  item.className='metric-item';item.dataset.metric=key;
  item.append(cell('span',data.summary[key],'value'));
  return item;
 }));
 el('workbench-updated').textContent='更新于 '+clock.format(new Date(data.asOf));
}
async function transferReviewTask(root,task){
 const session=csrf,data=await api('/admin/api/accounts');
 if(session!==csrf||!root.isConnected)return;
 root.querySelector('form')?.remove();
 const form=cell('form','','task-coordination'), label=cell('label','责任人'), select=cell('select');
 const eligible=data.items.filter(account=>account.active&&account.id!==task.assigneeId&&(
  account.role==='superadmin'||account.grants.includes(taskPermissionFor(task.kind))||
  ({operator:'operations',verifier:'qualification'}[account.role]===taskPermissionFor(task.kind))));
 if(!eligible.length){notify('当前没有可转交的管理员。');return;}
 for(const account of eligible)select.append(new Option(account.displayName,account.id));
 label.append(select);
 const submit=cell('button','确认转交');submit.type='submit';
 form.append(label,submit,button('取消',()=>form.remove()));root.append(form);
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(session!==csrf||submit.disabled)return;
  submit.disabled=true;
  try{
   await api('/admin/api/workbench/'+task.kind+'/'+task.id+'/assignment','POST',{action:'transfer',
    sourceVersion:task.sourceVersion,assigneeId:select.value,previousAssignee:task.assignee?task.assigneeId:null});
   await loadTasks();await openTask(task.kind,task.id);
  }catch(error){notify(error.message);}
  finally{submit.disabled=false;}
 });
}

function workspaceNotice(root,message,retry){
 root.replaceChildren(cell('p',message,'muted'));
 if(retry)root.append(button('重试',retry));
}
let analyticsRequest,systemRequest;
let projectPage=1,projectRequest;
async function loadProjectCatalog(){
 const root=el('project-catalog'),paging=el('project-catalog-paging'),session=csrf;
 projectRequest?.abort();
 const request=projectRequest=new AbortController();
 const args=new URLSearchParams({page:projectPage,q:el('project-query').value.trim()});
 workspaceNotice(root,'正在读取分类目录…');paging.replaceChildren();
 try{
  const data=await api('/admin/api/trust/classification?'+args,'GET',null,request.signal);
  if(session!==csrf||request.signal.aborted)return;
  root.replaceChildren();
  if(!data.items.length){workspaceNotice(root,'未找到匹配分类。');return;}
  table(root,['编号','项目','行业 / 分组','开放状态','审核要求'],data.items,x=>[
   x.id,x.name,x.categoryName+' / '+x.group,x.readiness?.label,x.publication?.reviewPolicy||x.readiness?.reason]);
  paging.append(cell('span','共 '+data.total+' 项 · 第 '+data.page+' 页'));
  if(projectPage>1)paging.append(button('上一页',()=>{projectPage--;return loadProjectCatalog();}));
  if(projectPage*data.size<data.total)paging.append(button('下一页',()=>{projectPage++;return loadProjectCatalog();}));
 }catch(error){if(session===csrf&&!request.signal.aborted)workspaceNotice(root,error.message,loadProjectCatalog);}
}
const userStates={active:'在用',blocked:'已限制',closed:'已注销'};
async function openAdminUser(id){
 const session=csrf,root=el('admin-user-detail');
 root.dataset.userId=id;
 workspaceNotice(root,'正在读取用户档案…');
 try{
  const {item}=await api('/admin/api/trust/users/'+encodeURIComponent(id));
  if(session!==csrf||root.dataset.userId!==id)return;
  const card=cell('section','','card');
  card.append(cell('h3',item.name||'未设置昵称'),cell('p',item.id,'muted'));
  table(card,['项目','状态'],[['账号状态',userStates[item.status]],['注册时间',clock.format(new Date(item.createdAt))],
   ['微信',item.wechatLinked?'已关联':'未关联'],['手机号',item.phoneVerified?item.maskedPhone:'未验证'],
   ['发布记录',item.publications],['商家申请',item.applications],['本人预约',item.bookings]],row=>row);
  card.append(button('关闭档案',()=>{root.dataset.userId='';root.replaceChildren();}));
  root.replaceChildren(card);root.focus({preventScroll:true});root.scrollIntoView({block:'nearest'});
 }catch(error){if(session===csrf&&root.dataset.userId===id)workspaceNotice(root,error.message,()=>openAdminUser(id));}
}
async function loadAnalytics(){
 if(!canAdmin('analytics'))return;
 analyticsRequest?.abort();
 const request=analyticsRequest=new AbortController(),session=csrf,root=el('analytics-result');
 workspaceNotice(root,'正在查询统计数据…');
 const args=new URLSearchParams({days:el('analytics-days').value,district:el('analytics-district').value.trim()});
 try{
  const data=await api('/admin/api/analytics?'+args,'GET',null,request.signal);
  if(request.signal.aborted||session!==csrf)return;
  const note=cell('p','更新于 '+clock.format(new Date(data.asOf))+' · '+(data.district||'全部区县'),'muted');
  const grid=cell('div','','grid metric-grid');
  const metrics=[['累计有效账号',data.users],['期内登录账号',data.signedInUsers],['已发布内容记录',data.publishedPublications],
   ['有效商家',data.verifiedMerchants],['已发布服务记录',data.listedServices],['发布审核结论数',data.decisions.reviewed],
   ['期内社区与内容举报',data.reports],['期内提交且已办结的处置申诉',data.district?null:data.resolvedAppeals],
   ['发布审核通过率',data.decisions.reviewed?Math.round(data.decisions.approved/data.decisions.reviewed*100)+'%':'—'],
   ['发布至审核平均时长',data.decisions.averageHours==null?'—':data.decisions.averageHours+' 小时']];
  for(const [label,value] of metrics){
   const card=cell('div','','card metric-card');
   card.append(cell('div',label,'muted'),cell('div',value??'未按地区归集','value'));grid.append(card);
  }
  const section=cell('section','','card'),dictionary=cell('details');
  dictionary.append(cell('summary','统计口径'),cell('p','累计有效账号统计在用账号；登录账号按期内仍保留的会话记录去重。账号未绑定服务区县。已发布内容是内容状态存量，公共展示另受地区、资质和审核条件影响。审核结论按普通发布审核流水计数，时长从记录创建到该次结论。每日统计按北京时间自然日，今日截至当前。'));
  const heading=cell('div','','queue-header');
  heading.append(cell('h2','每日业务量'));
  if(currentAdminAccount){
   const download=cell('a','导出统计 CSV','secondary export-link');
   const csvQuery=new URLSearchParams(args);csvQuery.set('format','csv');
   download.href='/admin/api/analytics?'+csvQuery;heading.append(download);
  }
  section.append(heading);
  table(section,['日期','新增在用账号','新增信息','商家申请','新增服务','新建预约'],data.daily,
   x=>[x.date,x.users,x.publications,x.applications,x.services,x.bookings]);
  root.replaceChildren(note,grid,section,dictionary);
 }catch(error){if(session===csrf&&!request.signal.aborted)workspaceNotice(root,error.message,loadAnalytics);}
}

async function loadSystemStatus(){
 if(!canAdmin('system'))return;
 systemRequest?.abort();
 const request=systemRequest=new AbortController(),session=csrf,root=el('system-result');
 workspaceNotice(root,'正在检查系统状态…');
 try{
  const data=await api('/admin/api/system/status','GET',null,request.signal);
  if(request.signal.aborted||session!==csrf)return;
  const checks=cell('section','','card'),features=cell('section','','card'),jobs=cell('section','','card');
  checks.append(cell('h2','第三方服务与系统状态'));
  const state=data.database==='ready'?'就绪':data.database==='unsupported'?'未接入':'检查失败';
  const services={wechat:'微信登录',sms:'阿里云短信',map:'腾讯地图',subscription:'微信订阅'};
  table(checks,['服务','状态'],[['后端 API','就绪'],['PostgreSQL',state],['版本',data.releaseId||data.version],
   ['迁移',data.migration||'无法确认'],...Object.entries(services).map(([key,label])=>[
    label,data.integrations[key]?'已配置 · 待外部实测':'未配置'])],x=>x);
  if(canAdmin('operations')&&data.integrations.map){
   const result=cell('p','','muted');
   checks.append(button('实测襄阳逆地址',async()=>{
    result.textContent='正在请求腾讯位置服务…';
    try{
     const geo=await api('/admin/api/map-locations/geocoder-check','POST',{});
     result.textContent=geo.ok?'实测通过 · '+[geo.cityName,geo.districtName].filter(Boolean).join(' · '):
      '实测未通过 · '+[geo.error,geo.stage,geo.providerStatus].filter(value=>value!=null).join(' · ');
    }catch(error){result.textContent=error.message;}
   }),result);
  }
  features.append(cell('h2','业务开关'));
  const labels={publishing:'正式发布',contact:'公开联系方式',charity:'公益参与',charityDisclosure:'公益只读公示',memorialPublic:'公开纪念馆',devLogin:'本地调试登录'};
  table(features,['配置','状态'],Object.entries(labels).map(([key,label])=>[label,data.gates[key]?'已启用':'关闭']),x=>x);
  jobs.append(cell('h2','维护任务'));
  if(data.maintenance?.jobs.length)table(jobs,['任务','最近成功','连续失败','最近异常'],data.maintenance.jobs,
   x=>[x.name,x.last_success_at?clock.format(new Date(x.last_success_at)):'—',x.failures,x.last_error_code||'—']);
  else jobs.append(cell('p',data.maintenance?'暂无运行记录':'无法读取维护记录','muted'));
  const infrastructure=data.infrastructure,host=cell('section','','card');
  host.append(cell('h2','服务器维护'));
  const snapshot=infrastructure.operatorChecks;
  const format=value=>value?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(value)):'待现场核验';
  table(host,['检查项','最近结果'],[['应用数据盘使用率',infrastructure.diskPercent==null?'待现场核验':infrastructure.diskPercent+'%'],
   ['运维快照',format(snapshot?.checkedAt)],['最近已校验备份',format(snapshot?.backupAt)],
   ['API 证书有效期至',format(snapshot?.apiCertificateUntil)],['管理站证书有效期至',format(snapshot?.adminCertificateUntil)]],x=>x);
  jobs.append(cell('p','真实服务送达与独立恢复演练在发布验收中单独记录。','muted'));
  root.replaceChildren(cell('p','检查于 '+clock.format(new Date(data.asOf)),'muted'),checks,features,jobs,host);
  el('workspace-environment').textContent=data.environment==='production'?'生产':'本地';
 }catch(error){if(session===csrf&&!request.signal.aborted)workspaceNotice(root,error.message,loadSystemStatus);}
}

function setupControlCenter(){
 setupAdminFollowups();
 el('task-filters').addEventListener('submit',event=>{event.preventDefault();refreshQueue();});
 el('task-reset').addEventListener('click',()=>selectQueueView('','',true));
 el('task-advanced-toggle').addEventListener('click',event=>{
  const panel=el('task-advanced');
  panel.hidden=!panel.hidden;
  event.currentTarget.setAttribute('aria-expanded',String(!panel.hidden));
 });
 for(const [key,[focus,owner]] of Object.entries(queueViews)){
  el('workbench-'+key).addEventListener('click',()=>selectQueueView(focus,owner));
 }
 el('analytics-filters').addEventListener('submit',event=>{event.preventDefault();loadAnalytics();});
 el('project-catalog-form').addEventListener('submit',event=>{event.preventDefault();projectPage=1;loadProjectCatalog();});
 el('system-refresh').addEventListener('click',loadSystemStatus);
 el('workspace-search').addEventListener('input',filterWorkspaceMenu);
 el('user-filters').addEventListener('submit',event=>{
  event.preventDefault();
  userFilters={q:el('user-query').value.trim(),status:el('user-status').value};
  trustCursors.users={index:0,cursors:['']};
  el('admin-user-detail').dataset.userId='';
  el('admin-user-detail').replaceChildren();
  loadTrustPage('users',0);
 });
 el('workbench-system').addEventListener('toggle',async()=>{
  if(!el('workbench-system').open||!canAdmin('operations'))return;
  const root=el('workbench-health'),session=csrf;
  try{
   const data=await api('/admin/api/operations/health');
   if(session!==csrf)return;
   root.replaceChildren(...data.alerts.map(item=>cell('p',item.job_name+' · '+item.code)));
   if(!data.alerts.length)workspaceNotice(root,'暂无维护异常。');
  }catch(error){if(session===csrf)workspaceNotice(root,error.message);}
 });
 el('history-filters').addEventListener('submit',async event=>{
  event.preventDefault();
  const session=csrf,root=el('history-list');
  workspaceNotice(root,'正在查询审核记录…');
  try{
   const args=new URLSearchParams({kind:el('history-kind').value,id:el('history-id').value.trim()});
   const data=await api('/admin/api/workbench/history?'+args);
   if(session!==csrf)return;
   root.replaceChildren();
   if(data.items.length)table(root,['时间','动作','操作人'],data.items,
    x=>[clock.format(new Date(x.createdAt)),x.action,x.actor||'历史记录']);
   else workspaceNotice(root,'该事项暂无审核档案。');
   if(currentAdminAccount&&/^[0-9a-f-]{36}$/i.test(args.get('id'))){
    const panel=cell('div','','directory-detail');
    root.append(panel);
    await drawRecheck(panel,args.get('kind'),args.get('id'),loadRechecks);
   }
  }catch(error){if(session===csrf)workspaceNotice(root,error.message);}
 });
}

let recheckPage=1,inboxPage=1;
let recheckGeneration=0,inboxGeneration=0;
function resetAdminFollowups(){
 recheckPage=1;inboxPage=1;recheckGeneration++;inboxGeneration++;
 el('admin-inbox-button').hidden=!currentAdminAccount;
 el('admin-inbox-count').textContent='';
 for(const id of ['admin-inbox-list','recheck-list','recheck-detail','history-list','memorial-comment-list'])el(id).replaceChildren();
}
function inboxCount(unread){
 el('admin-inbox-count').textContent=unread?' '+(unread>99?'99+':unread):'';
}
async function refreshAdminInboxCount(){
 if(!currentAdminAccount)return;
 const session=csrf;
 try{
  const data=await api('/admin/api/notifications?unread=1');
  if(session===csrf)inboxCount(data.unread);
 }catch{if(session===csrf)el('admin-inbox-count').textContent='';}
}
function followupPages(root,page,hasMore,load){
 const actions=cell('div','','actions');
 if(page>1)actions.append(button('上一页',()=>load(page-1)));
 if(hasMore)actions.append(button('下一页',()=>load(page+1)));
 root.append(actions);
}
async function drawRecheck(root,kind,id,after){
 const session=csrf,path='/admin/api/workbench/'+kind+'/'+id+'/recheck';
 workspaceNotice(root,'正在读取复核状态…');
 try{
  const {item,eligible}=await api(path);
  if(session!==csrf||!root.isConnected)return;
  root.replaceChildren();
  if(item){
   root.append(cell('h3',item.status==='open'?'待复核':'复核已办结'),cell('p','重开原因 · '+item.reason),cell('p',item.result));
  }
  if(item?.status!=='open'&&!eligible){
   if(!item)workspaceNotice(root,'该原单当前没有可重开的已审结事项。');
   return;
  }
  const action=item?.status==='open'?'close':'reopen';
  const label=action==='close'?'记录结论并办结':'重开复核';
  root.append(button(label,async()=>{
   const reason=await adminPrompt(action==='close'?'填写本次复核事实、结论和后续处置（至少8字）':'填写重开原因和复核目标（至少8字）');
   if(!reason||session!==csrf||!root.isConnected)return;
   await api(path,'POST',{action,revision:item?.revision||0,reason});
   notify(action==='close'?'复核已办结':'复核工单已重开');
   await drawRecheck(root,kind,id,after);
   await after();
   refreshAdminInboxCount();
  }));
 }catch(error){if(session===csrf&&root.isConnected)workspaceNotice(root,error.message,()=>drawRecheck(root,kind,id,after));}
}
async function openRecheck(kind,id){
 activateWorkspace('review-rechecks',true);
 const root=el('recheck-detail');
 root.replaceChildren(cell('h3',taskNames[kind]||kind),cell('p',id,'muted'));
 const detail=cell('div','','directory-detail');
 root.append(detail,button('查看原审核档案',async()=>{
  activateWorkspace('audit-center',true);
  el('workbench-history').open=true;
  el('history-kind').value=kind;
  el('history-id').value=id;
  el('history-filters').requestSubmit();
  el('workbench-history').scrollIntoView({block:'center'});
 }));
 await drawRecheck(detail,kind,id,()=>loadRechecks());
 if(root.contains(detail)&&activeWorkspace==='review-rechecks')root.focus();
}
async function loadRechecks(page=recheckPage){
 if(!currentAdminAccount)return;
 const generation=++recheckGeneration,session=csrf,root=el('recheck-list');
 recheckPage=page;
 workspaceNotice(root,'正在查询复核工单…');
 try{
  const data=await api('/admin/api/workbench/rechecks?status='+el('recheck-status').value+'&page='+page);
  if(session!==csrf||generation!==recheckGeneration)return;
  if(!data.items.length&&page>1)return loadRechecks(page-1);
  root.replaceChildren();
  if(data.items.length)table(root,['事项','原单编号','重开原因','更新时间','操作'],data.items,
   x=>[taskNames[x.kind],x.targetId,x.reason,clock.format(new Date(x.updatedAt)),button('查看复核',()=>openRecheck(x.kind,x.targetId))]);
  else workspaceNotice(root,'当前没有符合条件的复核工单。');
  followupPages(root,page,data.hasMore,loadRechecks);
 }catch(error){if(session===csrf&&generation===recheckGeneration)workspaceNotice(root,error.message,()=>loadRechecks(page));}
}
async function loadAdminInbox(page=inboxPage){
 if(!currentAdminAccount)return;
 const generation=++inboxGeneration,session=csrf,root=el('admin-inbox-list');
 inboxPage=page;
 workspaceNotice(root,'正在读取管理通知…');
 const unread=el('admin-inbox-unread').checked;
 try{
  const data=await api('/admin/api/notifications?page='+page+(unread?'&unread=1':''));
  if(session!==csrf||generation!==inboxGeneration)return;
  inboxCount(data.unread);
  if(!data.items.length&&page>1)return loadAdminInbox(page-1);
  root.replaceChildren();
  if(!data.items.length)workspaceNotice(root,unread?'暂无未读管理通知。':'暂无管理通知。');
  for(const item of data.items){
   const title=item.event==='review_reopened'?'复核工单已重开':'有待办转交给你';
   const r=row(root,title,(taskNames[item.kind]||item.kind)+' · '+clock.format(new Date(item.createdAt))+' · '+(item.readAt?'已读':'未读'));
   r.append(button('查看事项',async()=>{
    if(!item.readAt)await api('/admin/api/notifications/'+item.id+'/read','POST',{});
    if(session!==csrf)return;
    refreshAdminInboxCount();
    if(item.event==='review_reopened')await openRecheck(item.kind,item.targetId);
    else {
     try{await openTask(item.kind,item.targetId);}
     catch(error){
      if(error.status!==409)throw error;
      activateWorkspace('audit-center',true);
      el('workbench-history').open=true;
      el('history-kind').value=item.kind;
      el('history-id').value=item.targetId;
      el('history-filters').requestSubmit();
     }
    }
   }));
   if(!item.readAt)r.append(button('标记已读',async()=>{
    await api('/admin/api/notifications/'+item.id+'/read','POST',{});
    if(session===csrf)await loadAdminInbox();
   }));
  }
  followupPages(root,page,data.hasMore,loadAdminInbox);
 }catch(error){if(session===csrf&&generation===inboxGeneration)workspaceNotice(root,error.message,()=>loadAdminInbox(page));}
}
function setupAdminFollowups(){
 el('admin-inbox-button').addEventListener('click',()=>activateWorkspace('admin-inbox',true));
 el('admin-inbox-unread').addEventListener('change',()=>loadAdminInbox(1));
 el('recheck-filter').addEventListener('submit',event=>{
  event.preventDefault();el('recheck-detail').replaceChildren();loadRechecks(1);
 });
 el('memorial-comment-filters').addEventListener('submit',event=>{
  event.preventDefault();loadMemorialComments(1);
 });
}
