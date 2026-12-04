'use strict';

const clock = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const actionLabels={risk:'复核风险',merchant:'核验商家',qualification:'核验房源',industrycredential:'核验资质',
 report:'处理举报',industryreport:'核查举报',memorialreport:'处理争议',appeal:'复核申诉',rewardappeal:'复核申诉',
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
  return [rank,target,item.metadata?.district||'—',clock.format(new Date(item.createdAt)),waiting(item.waitingSeconds),item.assignee||'未认领',
   item.overdue?'已逾期':current||'待处理',button(actionLabels[item.kind]||'审核',()=>openTask(item.kind,item.id))];
 });
}
function queueMetrics(data){
 const root=el('stats');
 if(!data){root.replaceChildren(cell('p','暂时无法读取待办指标','muted'));return;}
 const metrics=[['当前待办','count','','rose'],['高风险','high','high','rose'],['已逾期','overdue','overdue','gold'],['待处理举报','reports','reports','blue']];
 root.replaceChildren(...metrics.map(([label,key,filter,tone])=>{
  const card=button(label,()=>{
   el('task-filters').reset();el('task-focus').value=filter;
   return refreshQueue();
  });
  card.className='card metric-card';card.dataset.tone=tone;
  card.append(cell('span',data.summary[key],'value'));
  return card;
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
 el('task-filters').addEventListener('submit',event=>{event.preventDefault();refreshQueue();});
 el('task-filters').addEventListener('reset',()=>setTimeout(refreshQueue,0));
 el('task-advanced-toggle').addEventListener('click',event=>{
  const expanded=el('task-filters').classList.toggle('advanced-open');
  event.currentTarget.setAttribute('aria-expanded',String(expanded));
 });
 el('workbench-mine').addEventListener('click',()=>{
  el('task-owner').value=el('task-owner').value==='mine'?'':'mine';refreshQueue();
 });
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
  }catch(error){if(session===csrf)workspaceNotice(root,error.message);}
 });
}
