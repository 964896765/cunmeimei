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
 const stateNames={needs_documents:'待补材料',delivery_issue:'履行异常',in_review:'初审中',reviewing:'正在办理'};
 const priority=item=>item.priority<=1?['高','high']:item.priority===2?['中','medium']:['低','low'];
 const rank=item=>{
  const [value,level]=priority(item),badge=cell('span',value,'priority-tag');
  badge.dataset.level=level;return badge;
 };
 const state=item=>{
  const badge=cell('span',stateNames[item.metadata?.status]||'待处理','queue-status');
  badge.dataset.late=String(item.overdue);
  if(item.overdue)badge.textContent+=' · 逾期';
  return badge;
 };
 const action=item=>button(actionLabels[item.kind]||'审核',()=>openTask(item.kind,item.id));
 function target(item){
  const node=cell('div','','queue-target');
  node.append(cell('strong',item.title||taskNames[item.kind]));
  const source=taskNames[item.kind]+' · '+item.id.slice(-8);
  const line=cell('small',source+(item.metadata?.summary?' · '+item.metadata.summary:''),'muted');
  line.title=item.id;node.append(line);
  return node;
 }
 const desktop=cell('div','','queue-desktop');
 table(desktop,['优先级','事项 / 来源','区县','提交时间','等待','责任人','状态','操作'],items,item=>[
  rank(item),target(item),item.metadata?.district||'—',clock.format(new Date(item.createdAt)),waiting(item.waitingSeconds),
  item.assignee||'未认领',state(item),action(item)
 ]);
 const mobile=cell('ul','','queue-mobile');
 for(const item of items){
  const row=cell('li'),body=cell('div','','queue-mobile-body'),flags=cell('div','','queue-mobile-flags');
  body.append(target(item),cell('small',[item.metadata?.district,item.assignee||'未认领',waiting(item.waitingSeconds)].filter(Boolean).join(' · '),'muted'));
  flags.append(rank(item),state(item));row.append(body,flags,action(item));mobile.append(row);
 }
 root.append(desktop,mobile);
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
  table(root,['编号','项目','行业 / 分组','开放状态','审核要求','业务记录'],data.items,x=>[
   x.id,x.name,x.categoryName+' / '+x.group,x.readiness?.label,x.publication?.reviewPolicy||x.readiness?.reason,
   button('查看记录',()=>{
    const workspace=x.community?'community-records':'information-records';
    platformRecordSelection={workspace,project:x.id};
    activateWorkspace(workspace,true);
   })]);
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
  const {item,related=[]}=await api('/admin/api/trust/users/'+encodeURIComponent(id));
  if(session!==csrf||root.dataset.userId!==id)return;
  const card=cell('section','','card');
  card.append(cell('h3',item.name||'未设置昵称'),cell('p',item.id,'muted'));
  table(card,['项目','状态'],[['账号状态',userStates[item.status]],['注册时间',clock.format(new Date(item.createdAt))],
   ['微信',item.wechatLinked?'已关联':'未关联'],['手机号',item.phoneVerified?item.maskedPhone:'未验证'],
   ['发布记录',item.publications],['商家申请',item.applications],['本人预约',item.bookings]].filter(([,value])=>value!=null),row=>row);
  const tabs=cell('div','','workspace-tabs'),records=cell('div');
  for(const kind of related)tabs.append(button(platformLabels[kind],()=>{
   for(const control of tabs.children)control.setAttribute('aria-pressed',String(control.textContent===platformLabels[kind]));
   return showPlatformRecords(records,kind,id);
  }));
  card.append(tabs,records,button('关闭档案',()=>{root.dataset.userId='';root.replaceChildren();}));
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
  if(data.charity)metrics.push(['公益项目',data.charity.projects],['期内公益办理',data.charity.requests],['期内公益参与',data.charity.participation]);
  if(data.memorial)metrics.push(['有提交记录的纪念馆',data.memorial.submitted],['通过公开条件的纪念馆',data.memorial.publicApproved],['期内追思留言',data.memorial.comments]);
  metrics.push(['期内登录会话',data.sessions],['期内预约',data.bookings]);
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
  if(data.maintenance?.jobs.length)policyTable(jobs,['任务','执行状态','最近成功','连续失败','最近错误','操作'],
   data.maintenance.jobs.map(x=>[systemJobLabel(x.name),x.finished_at?'已结束':'运行中',shortDate(x.last_success_at),
    x.failures,x.last_error_code||'—',x.failures>0&&currentAdminAccount?button('重试该任务',()=>retrySystemJob(x.name)):'—']));
  else jobs.append(cell('p',data.maintenance?'暂无运行记录':'无法读取维护记录','muted'));
  jobs.append(destination('查看系统告警','system-alerts'));
  const infrastructure=data.infrastructure,host=cell('section','','card');
  const runtime=data.runtime||{},database=data.databaseMetrics,storage=runtime.storage;
  const resources=cell('section','','card');
  const percent=value=>value==null?'待采集':value+'%';
  resources.append(cell('h2','即时资源'));
  table(resources,['项目','实测'],[['CPU 使用率',percent(runtime.cpuPercent)],['主机内存使用率',percent(runtime.memoryPercent)],
   ['应用数据盘使用率',percent(infrastructure.diskPercent)],['Node.js 内存',runtime.processMemoryMiB==null?'待采集':runtime.processMemoryMiB+' MiB'],
   ['PostgreSQL 连接数',database?database.connections+' / '+database.maxConnections:null],['数据库容量',database?Math.round(database.bytes/1048576)+' MiB':null],
   ['数据库探测耗时',database?database.durationMs+' ms':null],['数据库累计死锁',database?.deadlocks],
   ['PostgreSQL 累计事务回滚',database?.rollbacks],['活动慢查询（超过1秒）',database?.slowActive],
   ['主机网络接收',runtime.network?runtime.network.receivedPerSecond+' B/s':null],
   ['主机网络发送',runtime.network?runtime.network.sentPerSecond+' B/s':null],
   ['私有存储服务权限',storage?.readAccess&&storage?.writeAccess?'可读写':'请核对路径和服务权限'],
   ['私有存储可用量',storage?.availableMiB==null?'待采集':storage.availableMiB+' MiB']],x=>x);
  const traffic=cell('section','','card');
  traffic.append(cell('h2','近 '+(data.traffic?.minutes||15)+' 分钟 API 观测'));
  const scopes={admin_login:'管理员登录',public_api:'小程序公开 API',admin_api:'管理 API',wechat:'微信登录接口',sms:'短信验证接口',map:'地图接口',home:'首页数据接口'};
  if(data.traffic?.items.length)table(traffic,['入口','请求','成功率','4xx','5xx','中断','超1秒','平均耗时'],
   data.traffic.items,x=>[scopes[x.scope]||x.scope,x.requests,(100*x.successful/x.requests).toFixed(1)+'%',x.clientErrors,x.errors,x.aborted,x.slow,x.averageMs+' ms']);
  else traffic.append(cell('p','当前进程暂无窗口内请求。','muted'));
  const recent=cell('details');recent.append(cell('summary','最近失败和中断记录'));
  policyTable(recent,['时间','入口','方法','状态','耗时','关联编号'],(data.traffic?.failures||[]).map(x=>[
   shortDate(x.at),scopes[x.scope]||x.scope,x.method,x.status??'中断',x.durationMs+' ms',x.requestId
  ]));
  traffic.append(recent);
  const security=cell('section','','card'),safety=data.traffic?.security;
  security.append(cell('h2','安全与业务监控'));
  const business=data.businessMetrics;
  table(security,['项目','数量'],[['15 分钟登录失败',safety?.loginFailed],['15 分钟授权拒绝',safety?.denied],
   ['15 分钟限流',safety?.throttled],['审核待办',business?.pendingReview],['逾期审核',business?.overdueReview],
   ['超时预约',business?.overdueBookings],['争议业务',business?.disputes]],x=>x);
  traffic.append(cell('p','统计窗口保存于当前 API 进程。短信、微信订阅的供应商结果可在消息管理查看。','muted'));
  host.append(cell('h2','服务器维护'));
  const snapshot=infrastructure.operatorChecks;
  const format=value=>value?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(value)):'待现场核验';
  const probe=value=>value==='pass'?'上次检查通过':value==='fail'?'上次检查失败':'待采集';
  table(host,['检查项','最近结果'],[
   ['运维快照',format(snapshot?.checkedAt)+(snapshot?.stale?' · 已过期':'')],['Nginx 状态和配置',probe(snapshot?.nginx)],
   ['API 本机 HTTPS 代理',probe(snapshot?.apiProxy)],['管理站本机 HTTPS 代理',probe(snapshot?.adminProxy)],
   ['最近已校验备份',format(snapshot?.backupAt)],['最近隔离恢复完成时间',format(snapshot?.restoredAt)],
   ['API 证书有效期至',format(snapshot?.apiCertificateUntil)],['管理站证书有效期至',format(snapshot?.adminCertificateUntil)]],x=>x);
  const operations=cell('section','','card');
  operations.append(cell('h2','备份与恢复演练'));
  const indicators=cell('div','','metric-strip system-indicators');
  const metrics=[['CPU 使用率',percent(runtime.cpuPercent)],['内存使用率',percent(runtime.memoryPercent)],
   ['数据盘使用率',percent(infrastructure.diskPercent??storage?.filesystemPercent)],
   ['数据库',state],['待处理告警',data.alertSummary?.open??'待采集'],['严重告警',data.alertSummary?.critical??'待采集']];
  for(const [label,value] of metrics){
   const metric=cell('div',label,'metric-item');metric.append(cell('strong',value,'value'));indicators.append(metric);
  }
  const panels=cell('div','','system-status-layout');
  panels.append(resources,checks,traffic,security,jobs,host,operations,features);
  root.replaceChildren(cell('p','检查于 '+clock.format(new Date(data.asOf)),'muted'),indicators,panels);
  loadSystemRequests(operations,1,session);
  el('workspace-environment').textContent=data.environment==='production'?'生产':'本地';
 }catch(error){if(session===csrf&&!request.signal.aborted)workspaceNotice(root,error.message,loadSystemStatus);}
}

function setupControlCenter(){
 setupAdminFollowups();
 el('platform-search-button').addEventListener('click',openPlatformSearch);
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
   const system=item.kind==='systemalert';
   const title=system?(item.event==='system_alert_opened'?'系统告警':'系统已恢复'):item.event==='review_reopened'?'复核工单已重开':'有待办转交给你';
   const r=row(root,title,(system?systemJobLabel(item.job):taskNames[item.kind]||item.kind)+' · '+clock.format(new Date(item.createdAt))+' · '+(item.readAt?'已读':'未读'));
   r.append(button('查看事项',async()=>{
    if(!item.readAt)await api('/admin/api/notifications/'+item.id+'/read','POST',{});
    if(session!==csrf)return;
    refreshAdminInboxCount();
    if(system)return openSystemAlert(item.targetId);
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

const platformDirectories={
 'information-records':'information','community-records':'community','merchant-register':'merchants',
 'service-records':'services','booking-records':'bookings','case-records':'cases','memorial-register':'memorials'
};
const platformLabels={information:'发布信息',community:'社区内容',merchants:'认证门店',services:'服务项目',
 bookings:'预约记录',cases:'业务办理',reports:'举报记录',qualifications:'资质记录',memorials:'纪念馆'};
const recordStates={active:'在用',suspended:'已暂停',draft:'草稿',pending:'待审核',published:'已发布',rejected:'未通过',closed:'已关闭',
 pending_review:'待审核',disabled:'已停用',pending_confirm:'待确认',confirmed:'已确认',declined:'未受理',completed:'已完成',
 cancelled:'已取消',expired:'已过期',open:'办理中',scheduled:'已约定',completion_pending:'待确认完成',cancel_pending:'待确认取消',
 disputed:'争议中',resolved:'已处理',revoked:'已撤销',verified:'已核验',dismissed:'未采纳',removed:'已下架',
 hidden:'已隐藏',none:'未申请',approved:'已通过',};
const statuses={
 information:['draft','pending','published','rejected','closed'],community:['draft','pending','published','rejected','closed'],
 merchants:['active','suspended'],services:['draft','pending_review','published','disabled'],
 bookings:['pending_confirm','confirmed','completed','declined','cancelled','expired'],
 cases:['open','scheduled','completion_pending','cancel_pending','completed','cancelled','disputed','resolved'],
 reports:['pending','rejected','resolved','dismissed','removed'],qualifications:['pending','verified','rejected','revoked'],
 memorials:['draft','pending_review','published','rejected','hidden']
};
const shortDate=value=>value?clock.format(new Date(value)):'—';
function destination(label,key){
 return button(label,()=>activateWorkspace(key,true));
}
function showUserProfile(id){
 activateWorkspace('trust-users',true);
 return openAdminUser(id);
}
function showPublicationArchive(root,id){
 const session=csrf,block=cell('div');
 root.append(block);
 return api('/admin/api/publication-records/'+encodeURIComponent(id)).then(records=>{
  if(session===csrf&&block.isConnected)renderPublicationRecords(block,records);
 }).catch(error=>{if(session===csrf&&block.isConnected)workspaceNotice(block,error.message);});
}
function renderTaskContext(root,task){
 const x=task.context;
 if(!x)return;
 const context=cell('div','','review-context'),facts=[
  ['事项编号',task.id],['来源',taskNames[task.kind]],['区县',x.district],
  ['行业项目',x.project?[x.project.category,x.project.name,x.project.id].join(' · '):null],
  [x.publisher?.role||'发布人',x.publisher?x.publisher.name||x.publisher.id:null],['关联商家',x.merchant?.name]
 ];
 for(const [label,value] of facts)if(value)context.append(cell('p',label+' · '+value,'muted'));
 const actions=cell('div','','actions');
 if(x.publisher)actions.append(button('查看用户档案',()=>showUserProfile(x.publisher.id)));
 if(x.merchant?.applicationId)actions.append(button('查看入驻档案',()=>openMerchantIntake(x.merchant.applicationId)));
 actions.append(button('审核历史',()=>{
  el('workbench-history').open=true;el('history-kind').value=task.kind;el('history-id').value=task.id;
  el('history-filters').requestSubmit();el('workbench-history').scrollIntoView({block:'center'});
 }));
 context.append(actions);
 const p=x.preview;
 if(p){
  const preview=cell('details','','mini-review'),frame=cell('section','','mini-review-frame');
  frame.append(cell('p','村美美', 'mini-review-header'),cell('h3',p.title));
  const meta=[p.placement==='ad'?'广告':null,p.district,p.price,p.source].filter(Boolean);
  if(meta.length)frame.append(cell('p',meta.join(' · '),'muted'));
  if(p.text)frame.append(cell('p',p.text,'mini-review-text'));
  for(const id of p.imageIds){
   const image=cell('img');image.src='/admin/api/media/'+encodeURIComponent(id);image.alt='待审内容图片';image.loading='lazy';
   frame.append(image);
  }
  preview.append(cell('summary','小程序内容预览'),frame);
  context.append(preview);
 }
 root.append(context);
}

function viewPlatformRecord(root,item,kind,refresh){
 const session=csrf,m=item.metadata,actions=cell('div','','actions');
 root.replaceChildren(cell('h3',item.title||platformLabels[kind]),cell('p','编号 · '+item.id,'muted'));
 const facts=[
  ['办理状态',recordStates[item.status]||item.status],['区县',item.district],['分类编号',item.project],
  ['商家',m.merchant],['预约时间',m.requestedAt?shortDate(m.requestedAt):null],
  ['取消原因',m.cancellation==='industry_source_unavailable'?'原服务暂停':m.cancellation],
  ['资质状态',m.current===undefined?null:m.current?'有效':'暂停或待补核'],
  ['有效期至',m.validUntil?shortDate(m.validUntil):null],
  ['展示状态',m.public===undefined?null:m.public?'可展示':'未展示'],
  ['成员授权',m.members],['待审留言',m.comments],['待处理争议',m.reports],
  ['公开审核',m.publicState===undefined?null:recordStates[m.publicState]||m.publicState]
 ].filter(([,value])=>value!==null&&value!==undefined&&value!=='');
 table(root,['项目','当前记录'],facts,row=>row);
 if(item.userId)actions.append(button(kind==='reports'?'查看提交人档案':'查看用户档案',()=>showUserProfile(item.userId)));
 if(m.applicationId)actions.append(button('入驻与资质档案',()=>openMerchantIntake(m.applicationId)));
 if(['information','community','services'].includes(kind))actions.append(button('发布及处理档案',()=>showPublicationArchive(root,item.id)));
 if(item.status==='pending'&&['publication','industry'].includes(item.source)||item.status==='pending_review'&&item.source==='service')
  actions.append(button('进入审核管理',()=>openTask(item.source,item.id)));
 if(['information','community'].includes(kind)&&item.status==='published')actions.append(button('下架信息',async()=>{
  const reason=await adminPrompt('填写已核实的下架原因，至少8字，勿填写证件号码或手机号');
  if(!reason||csrf!==session||!root.isConnected||!await adminConfirm('确认下架当前版本，并通知发布人查看办理结果？'))return;
  await api('/admin/api/emergency-remove','POST',{id:item.id,reason,revision:item.revision});
  notify('已下架信息');
  await refresh();
 },true));
 if(kind==='services'&&m.entryId)actions.append(button('关联行业原单',async()=>{
  activateWorkspace('workflow-console',true);await openWorkflowRecord('industry',m.entryId);
 }));
 if(kind==='services'&&item.status==='published'&&m.merchantId&&!m.entryId&&currentAdminAccount)actions.append(button('暂停服务展示',async()=>{
  const reason=await adminPrompt('填写暂停展示原因，至少8字，勿填写证件或手机号');
  if(!reason||csrf!==session||!root.isConnected||!await adminConfirm('暂停后取消公开展示；恢复展示需要按原流程重新提交和审核。确认暂停？'))return;
  await api('/admin/api/platform/services/'+encodeURIComponent(item.id)+'/pause','POST',{reason,revision:item.revision});
  notify('服务已暂停展示');
  await refresh();
 },true));
 if(kind==='bookings'){
  if(m.serviceId)actions.append(button('预约对应服务档案',()=>showPublicationArchive(root,m.serviceId)));
  const timeline=cell('details'),history=cell('div');
  timeline.append(cell('summary','预约通知记录'),history);
  timeline.addEventListener('toggle',async()=>{
   if(!timeline.open)return;
   workspaceNotice(history,'正在读取通知…');
   try{
    const data=await api('/admin/api/platform/bookings/'+encodeURIComponent(item.id)+'/history');
    if(csrf!==session||!history.isConnected)return;
    history.replaceChildren();
    if(data.items.length)table(history,['时间','通知','内容'],data.items,x=>[shortDate(x.createdAt),x.title,x.body]);
    else workspaceNotice(history,'此预约尚无保留的通知记录。');
   }catch(error){if(csrf===session&&history.isConnected)workspaceNotice(history,error.message);}
  });
  root.append(timeline);
 }
 if(kind==='cases'||m.caseId)actions.append(button('查看办理过程',async()=>{
  activateWorkspace('workflow-console',true);await openWorkflowRecord('businesscase',m.caseId||item.id);
 }));
 if(kind==='reports')actions.append(button('打开举报原单',()=>reportDirectory.open(item.id)));
 if(kind==='qualifications'&&item.source==='industrycredential')actions.append(button('核验档案',async()=>{
  activateWorkspace('workflow-console',true);await openWorkflowRecord('industrycredential',item.id);
 }));
 if(kind==='memorials'){
  const detail=cell('div');
  actions.append(button('查看提交资料与审核记录',()=>memorialDetail(detail,item.id,false,refresh)));
  root.append(detail);
 }
 root.append(actions);
}
function showPlatformRecords(root,kind,userId='',selection={}){
 const session=csrf,path='/admin/api/platform/records/'+kind;
 const form=cell('form','','task-filters'),output=cell('div'),detail=cell('div','','directory-detail');
 const qField=accountField(form,'搜索',cell('input'));qField.type='search';qField.placeholder='名称或完整编号';qField.maxLength=80;qField.value=selection.q||'';
 const state=accountField(form,'状态',cell('select'));
 state.append(new Option('全部状态',''));
 for(const key of statuses[kind])state.append(new Option(recordStates[key],key));
 const hasClassification=['information','community','services','cases','qualifications'].includes(kind);
 let project;
 if(hasClassification){
  project=accountField(form,'分类编号',cell('input'));project.maxLength=16;project.placeholder='全部分类';project.value=selection.project||'';
 }
 const submit=cell('button','查询');submit.type='submit';form.append(submit);
 root.replaceChildren(form,output,detail);
 let generation=0;
 async function load(page){
  const version=++generation,live=()=>csrf===session&&root.isConnected&&version===generation;
  const params=new URLSearchParams({q:qField.value.trim(),status:state.value,page});
  if(project?.value.trim())params.set('project',project.value.trim().toUpperCase());
  if(userId)params.set('userId',userId);
  detail.replaceChildren();workspaceNotice(output,'正在查询…');
  try{
   const data=await api(path+'?'+params);
   if(!live())return;
   if(page>1&&!data.items.length)return load(page-1);
   output.replaceChildren();
   if(data.items.length)table(output,['名称','编号','区县 / 分类','状态','创建时间','操作'],data.items,x=>[
    x.title||platformLabels[kind],x.id,[x.district,x.project].filter(Boolean).join(' · '),
    (recordStates[x.status]||x.status)+(x.metadata.expired&&x.status==='published'?' · 已到期':''),
    shortDate(x.createdAt),button('详情',()=>{
     viewPlatformRecord(detail,x,kind,()=>load(page));detail.scrollIntoView({block:'nearest'});
    })
   ]);
   else workspaceNotice(output,'暂无符合条件的'+platformLabels[kind]+'。');
   followupPages(output,page,data.hasMore,load);
  }catch(error){if(live())workspaceNotice(output,error.message,()=>load(page));}
 }
 form.addEventListener('submit',event=>{event.preventDefault();load(1);});
 return load(1);
}

let overviewGeneration=0,overviewChartObserver;
async function loadPlatformOverview(){
 overviewChartObserver?.disconnect();
 const root=el('platform-overview'),session=csrf,version=++overviewGeneration;
 workspaceNotice(root,'正在读取平台数据…');
 const [analytics,queue,system,visits]=await Promise.allSettled([
  canAdmin('analytics')?api('/admin/api/analytics?days=7'):null,api('/admin/api/workbench?size=1'),
  canAdmin('system')?api('/admin/api/system/status'):null,
  canAdmin('analytics')?api('/admin/api/governance/visits?overview=1'):null
 ]);
 if(csrf!==session||version!==overviewGeneration)return;
 const cards=cell('section','','metric-strip platform-metrics'),stats=analytics.value,tasks=queue.value;
 const values=[
  ['注册用户',stats?.registeredUsers,'trust-users'],['有效商家',stats?.verifiedMerchants,'merchant-intake'],
  ['发布信息',stats?.publishedPublications,'information-records'],['近7日预约',stats?.bookings,'booking-records'],
  ['待处理事项',tasks?.summary.count,'audit-center'],['高风险',tasks?.summary.high,'audit-center'],
  ['公益项目',stats?.charity?.projects,'charity-console'],['已提交纪念馆',stats?.memorial?.submitted,'memorial-register'],
  ['近7日页面访问',visits.value?.pv,'governance-visits'],['近7日独立访客',visits.value?.uv,'governance-visits']
 ];
 for(const [label,value,target] of values){
  const permitted=!!document.querySelector('[data-workspace-link="'+target+'"]:not([hidden])');
  if(!permitted&&value==null)continue;
  const action=()=>{
   activateWorkspace(target,true);
   if(label==='高风险')return selectQueueView('high','',true);
  };
  const item=permitted?button(label,action):cell('div',label);
  item.className='metric-item';item.append(cell('span',value??'待核对','value'));cards.append(item);
 }
 root.replaceChildren(cards);
 if(analytics.status==='rejected')root.append(cell('p','平台统计读取失败，请刷新后重试。','muted'));
 if(stats){
  const trend=cell('section','','card'),records=cell('details'),chart=cell('canvas','','platform-trend');
  chart.setAttribute('role','img');chart.setAttribute('aria-label','最近七天登录会话、预约、商家申请次数');
  const series=[['登录会话','sessions','#81364d'],['预约记录','bookings','#327374'],['商家申请','applications','#af7b37']];
  const legend=cell('p','','platform-legend');
  for(const [label,key] of series){const entry=cell('span',label);entry.dataset.series=key;legend.append(entry);}
  records.append(cell('summary','查看每日明细'));
  table(records,['日期','登录会话','发布信息','商家申请','预约'],stats.daily,row=>[row.date,row.sessions,row.publications,row.applications,row.bookings]);
  trend.append(cell('h2','近7日业务趋势'),legend,chart,records);
  root.append(trend);
  drawPlatformTrend(chart,stats.daily,series);
  if(typeof ResizeObserver==='function'){
   overviewChartObserver=new ResizeObserver(()=>drawPlatformTrend(chart,stats.daily,series));
   overviewChartObserver.observe(trend);
  }
 }
 const summary=cell('div','','platform-summary');
 const review=cell('section','','card'),health=cell('section','','card');
 review.append(cell('h2','业务待办'));
 if(tasks){
  const groups=[
   ['发布与内容',['publication','industry','homecontent','service']],['商家及资质',['merchant','qualification','industrycredential']],
   ['公益申请',['charityrequest','charityparticipation']],['纪念馆审核',['memorialauth','memorialhall','memorialpublic','memorialcomment']],
   ['举报与申诉',['report','industryreport','memorialreport','homereport','appeal','rewardappeal']]
  ];
  for(const [label,kinds] of groups){
   const allowed=kinds.filter(kind=>canAdmin(taskPermissionFor(kind)));
   if(!allowed.length)continue;
   const count=allowed.reduce((sum,kind)=>sum+(tasks.counts[kind]||0),0);
   review.append(cell('p',label+' · '+count));
  }
 }else review.append(cell('p','暂时无法读取当前待办。'));
 review.append(destination('进入审核管理','audit-center'));
 health.append(cell('h2','系统运行'));
 if(system.value){
  const x=system.value;
  const provider=key=>x.integrations[key]?'已配置':'未配置';
  for(const [label,value] of [['后端 API','已响应'],['数据库',x.database==='ready'?'就绪':'待核对'],
   ['微信登录',provider('wechat')],['阿里云短信',provider('sms')],['腾讯地图',provider('map')],
   ['待处理系统告警',x.alertSummary?.open??'待核对'],['严重告警',x.alertSummary?.critical??'待核对']])health.append(cell('p',label+' · '+value));
  health.append(destination('处理系统告警','system-alerts'),destination('查看系统状态','system-status'));
 }else health.append(cell('p',system.status==='rejected'?'运行状态读取失败。':'已连接管理后台。'));
 summary.append(review,health);root.append(summary);
 const modules=cell('section','','card'),shortcuts=cell('div','','platform-shortcuts');
 for(const [label,key] of [['用户','trust-users'],['商家','merchant-intake'],['信息','information-records'],['社区','community-records'],
  ['服务','service-records'],['公益','charity-console'],['悼念','memorial-console'],['地图','map-directory']]){
  if(document.querySelector('[data-workspace-link="'+key+'"]:not([hidden])'))shortcuts.append(destination(label,key));
 }
 modules.append(cell('h2','平台业务概况'),shortcuts);
 if(shortcuts.children.length)root.append(modules);
}
function drawPlatformTrend(canvas,rows,series){
 if(!canvas.getContext||!rows.length)return;
 const width=Math.max(280,canvas.clientWidth),height=172,scale=Math.min(window.devicePixelRatio||1,2);
 canvas.width=width*scale;canvas.height=height*scale;
 const ctx=canvas.getContext('2d');
 if(!ctx)return;
 ctx.scale(scale,scale);
 const padding={left:34,right:20,top:12,bottom:28},bottom=height-padding.bottom;
 const max=Math.max(4,...rows.flatMap(row=>series.map(([,key])=>Number(row[key])||0)));
 const step=Math.ceil(max/4),ceiling=step*4;
 const time=index=>padding.left+(width-padding.left-padding.right)*(rows.length>1?index/(rows.length-1):0.5);
 const level=value=>bottom-(bottom-padding.top)*value/ceiling;
 ctx.font='11px system-ui';ctx.textBaseline='middle';
 for(let i=0;i<=4;i++){
  const y=level(i*step);
  ctx.strokeStyle='#e4e6ea';ctx.beginPath();ctx.moveTo(padding.left,y);ctx.lineTo(width-padding.right,y);ctx.stroke();
  ctx.fillStyle='#646972';ctx.textAlign='right';ctx.fillText(i*step,padding.left-7,y);
 }
 ctx.textAlign='center';
 const interval=Math.ceil(rows.length/8);
 rows.forEach((row,i)=>{if(i%interval===0)ctx.fillText((row.date||row.day).slice(5),time(i),bottom+16);});
 for(const [,key,color] of series){
  ctx.strokeStyle=color;ctx.lineWidth=2;ctx.beginPath();
  rows.forEach((row,i)=>{
   const args=[time(i),level(Number(row[key])||0)];
   if(i)ctx.lineTo(...args);else ctx.moveTo(...args);
  });
  ctx.stroke();ctx.fillStyle=color;
  rows.forEach((row,i)=>{ctx.beginPath();ctx.arc(time(i),level(Number(row[key])||0),3,0,Math.PI*2);ctx.fill();});
 }
}
async function loadMessageOverview(){
 const root=el('message-overview-body'),session=csrf;
 workspaceNotice(root,'正在读取消息统计…');
 try{
  const data=await api('/admin/api/platform/messages');
  if(session!==csrf)return;
  const note=cell('p','最近 '+data.days+' 日 · 微信订阅 '+(data.integrations.wechat?'已配置':'未配置')+' · 阿里云短信 '+(data.integrations.sms?'已配置':'未配置'),'muted');
  root.replaceChildren(note);
  if(data.items.length)table(root,['消息来源','站内记录','已读','微信接口接受','微信接口拒绝','发送中或未知'],data.items,
   x=>[x.kind,x.inbox,x.read,x.sent,x.rejected,x.pending]);
  else root.append(cell('p','统计周期内暂无消息记录。','muted'));
  root.append(cell('p','微信接口接受表示服务已受理。手机端实际收到的结果以真机验收为准。','muted'),cell('h2','短信验证码办理记录'));
  const purposes={signin:'登录验证',bind:'绑定验证',change_old:'换号前验证'};
  const delivery={sending:'请求中',sent:'供应商接受',unknown:'结果未知',failed:'请求失败',superseded:'已替换',consumed:'已核销',locked:'校验次数已满'};
  if(data.sms.length)table(root,['用途','目前状态','数量'],data.sms,x=>[purposes[x.purpose]||x.purpose,delivery[x.state]||x.state,x.total]);
  else root.append(cell('p','统计周期内暂无短信验证记录。','muted'));
 }catch(error){if(session===csrf)workspaceNotice(root,error.message,loadMessageOverview);}
}
function loadPlatformAudit(){
 const session=csrf,root=el('system-audit-body'),form=cell('form','','task-filters'),output=cell('div');
 const q=accountField(form,'检索操作',cell('input'));q.type='search';q.placeholder='动作或完整对象编号';q.maxLength=80;
 const submit=cell('button','查询');submit.type='submit';form.append(submit);root.replaceChildren(form,output);
 let generation=0;
 async function load(page){
  const version=++generation;
  workspaceNotice(output,'正在读取操作记录…');
  try{
   const data=await api('/admin/api/platform/audit?'+new URLSearchParams({q:q.value.trim(),page}));
   if(session!==csrf||version!==generation||!output.isConnected)return;
   output.replaceChildren();
   if(data.items.length)table(output,['时间','事件','对象','编号','管理员'],data.items,x=>[
    shortDate(x.createdAt),x.action,x.kind,x.targetId,x.actor||'系统或历史记录']);
   else workspaceNotice(output,'当前没有符合条件的操作记录。');
   followupPages(output,page,data.hasMore,load);
  }catch(error){if(session===csrf&&version===generation)workspaceNotice(output,error.message,()=>load(page));}
 }
 form.addEventListener('submit',event=>{event.preventDefault();load(1);});
 return load(1);
}
let platformRecordSelection;
function loadPlatformWorkspace(key){
 if(key==='system-alerts')return loadSystemAlerts();
 if(key.startsWith('governance-'))return loadGovernance(key.slice(11));
 if(key==='platform-home')return loadPlatformOverview();
 if(key==='platform-settings')return loadPlatformSettings();
 if(key==='message-overview')return loadMessageOverview();
 if(key==='system-audit')return loadPlatformAudit();
 if(Object.hasOwn(platformDirectories,key)){
  const selection=platformRecordSelection?.workspace===key?platformRecordSelection:undefined;
  platformRecordSelection=undefined;
  return showPlatformRecords(el(key+'-body'),platformDirectories[key],'',selection);
 }
}

const platformSettingLabels={
 homeNotice:'小程序首页公告',pausePublications:'暂停普通信息提交',pauseIndustry:'暂停行业项目提交',
 pauseBookings:'暂停新预约',pauseMerchantIntake:'暂停新商家入驻',pauseMerchantServices:'暂停商家服务提交',
 pauseMemorialSubmissions:'暂停纪念馆送审',pauseCharityAid:'暂停公益援助登记',pausedProjects:'暂停提交的分类编号',publicationDays:'普通信息默认有效期（天）',
 dailyPublicationLimit:'普通账号每天新建信息上限',industryDailyLimit:'每天新建行业记录上限',
 reviewHighHours:'高优先级时限（小时）',reviewMediumHours:'中优先级时限（小时）',reviewLowHours:'低优先级时限（小时）'
};
let platformSettingsGeneration=0;
async function loadPlatformSettings(){
 const root=el('platform-settings-body'),session=csrf,version=++platformSettingsGeneration;
 const live=()=>session===csrf&&version===platformSettingsGeneration;
 workspaceNotice(root,'正在读取平台配置…');
 try{
  const current=await api('/admin/api/settings');
  if(!live())return;
  const section=cell('section','','card'),form=cell('form','','editor-form'),controls={};
  section.append(cell('h2','当前配置 · 版本 '+current.revision),form);
  for(const [key,label] of Object.entries(platformSettingLabels)){
   const value=current.settings[key],control=cell(['homeNotice','pausedProjects'].includes(key)?'textarea':'input');
   controls[key]=accountField(form,label,control);
   if(typeof value==='boolean'){control.type='checkbox';control.checked=value;}
   else if(typeof value==='number'){
    control.type='number';control.min=current.limits[key][0];control.max=current.limits[key][1];control.required=true;control.value=value;
   }else{
    control.value=Array.isArray(value)?value.join(' '):value;
    control.maxLength=key==='homeNotice'?160:4200;
    control.placeholder=key==='homeNotice'?'填写公告，清空后隐藏':'输入完整项目编号，以空格分隔';
   }
  }
  const submit=cell('button','保存并生效');submit.type='submit';form.append(submit);
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(submit.disabled||!live())return;
   const settings=Object.fromEntries(Object.entries(controls).map(([key,control])=>[
    key,control.type==='checkbox'?control.checked:control.type==='number'?Number(control.value):
     key==='pausedProjects'?control.value.trim().toUpperCase().split(/[\s,，、]+/).filter(Boolean):control.value
   ]));
   submit.disabled=true;
   try{
    const reason=await adminPrompt('填写本次配置修改依据和适用范围（至少8字）');
    if(!reason||!live()||!await adminConfirm('配置保存后立即生效。请核对暂停范围、时限及首页公告。')||!live())return;
    const saved=await api('/admin/api/settings','POST',{revision:current.revision,settings,reason});
    notify(saved.revision===current.revision?'配置内容一致':'已保存配置版本 '+saved.revision);
    await loadPlatformSettings();
   }catch(error){if(live())notify(error.message);}
   finally{submit.disabled=false;}
  });
  const history=cell('section','','card'),results=cell('div');
  history.append(cell('h2','配置版本记录'),results);
  root.replaceChildren(section,history);
  function restore(revision){
   return button('恢复版本 '+revision,async()=>{
    const reason=await adminPrompt('填写恢复此配置版本的原因和核对结果（至少8字）');
    if(!reason||!live()||!await adminConfirm('恢复后生成一个新版本，并立即应用当时整套配置。')||!live())return;
    await api('/admin/api/settings','POST',{revision:current.revision,restoreRevision:revision,reason});
    notify('历史配置已恢复');await loadPlatformSettings();
   });
  }
  if(current.revision>1)history.append(restore(1));
  let sequence=0;
  async function loadHistory(page){
   const request=++sequence,active=()=>live()&&request===sequence;
   workspaceNotice(results,'正在查询版本记录…');
   try{
    const data=await api('/admin/api/settings/history?page='+page);
    if(!active())return;
    results.replaceChildren();
    if(!data.items.length)workspaceNotice(results,'暂无配置变更。');
    for(const entry of data.items){
     const record=cell('details'),fields=cell('div','','settings-history-fields');
     record.append(cell('summary','版本 '+entry.revision+' · '+entry.actor+' · '+shortDate(entry.createdAt)),
      cell('p',entry.reason),fields);
     if(entry.restoredFrom)record.append(cell('p','恢复自版本 '+entry.restoredFrom,'muted'));
     for(const [key,value] of Object.entries(entry.settings))fields.append(cell('p',
      platformSettingLabels[key]+' · '+(typeof value==='boolean'?(value?'是':'否'):Array.isArray(value)?value.join('、')||'无':value||'无')));
     if(entry.revision<current.revision)record.append(restore(entry.revision));
     results.append(record);
    }
    followupPages(results,page,data.hasMore,loadHistory);
   }catch(error){if(active())workspaceNotice(results,error.message,()=>loadHistory(page));}
  }
  await loadHistory(1);
 }catch(error){if(live())workspaceNotice(root,error.message,loadPlatformSettings);}
}

function openPlatformSearch(){
 if(document.getElementById('platform-search-dialog'))return;
 const session=csrf,previous=document.activeElement,dialog=cell('dialog','','review-dialog'),output=cell('div');
 dialog.id='platform-search-dialog';
 const heading=cell('h2','查找业务记录'),form=cell('form','','task-filters');
 heading.id='platform-search-title';dialog.setAttribute('aria-labelledby',heading.id);
 const query=accountField(form,'名称或完整业务编号',cell('input'));
 query.type='search';query.required=true;query.minLength=2;query.maxLength=80;
 const submit=cell('button','搜索');submit.type='submit';
 form.append(submit,button('关闭',()=>dialog.close()));dialog.append(heading,form,output);
 let request;
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  request?.abort();
  const attempt=request=new AbortController(),live=()=>!attempt.signal.aborted&&dialog.open&&session===csrf;
  workspaceNotice(output,'正在检索有权限的业务记录…');
  try{
   const data=await api('/admin/api/platform/search?'+new URLSearchParams({q:query.value.trim()}),'GET',null,attempt.signal);
   if(!live())return;
   output.replaceChildren();
   if(!data.groups.length)workspaceNotice(output,'没有符合条件的业务记录。');
   for(const group of data.groups){
    const workspace=Object.keys(platformDirectories).find(key=>platformDirectories[key]===group.kind);
    output.append(cell('h3',platformLabels[group.kind]));
    for(const item of group.items){
     const control=button(item.title||platformLabels[group.kind],()=>{
      platformRecordSelection={workspace,q:item.id};
      const unchanged=activeWorkspace===workspace;
      activateWorkspace(workspace,true);
      if(unchanged)loadPlatformWorkspace(workspace);
      dialog.close();
     });
     const row=cell('div','','item');
     row.append(control,cell('p',[recordStates[item.status],item.district,item.project].filter(Boolean).join(' · '),'muted'));
     output.append(row);
    }
   }
  }catch(error){if(live())workspaceNotice(output,error.message);}
 });
 dialog.addEventListener('close',()=>{request?.abort();dialog.remove();previous?.focus();});
 document.body.append(dialog);dialog.showModal();query.focus();
}

const governancePath='/admin/api/governance/';
const governanceDelivery={pending:'待投递',sending:'发送中',sent:'渠道已接受',rejected:'拒绝或已取消',unknown:'结果未知'};
const governanceAgreements={terms:'用户协议',privacy:'隐私政策',publication:'发布须知',memorial:'纪念馆资料处理说明'};
let governanceRead=0;
async function refreshPlatformBrand(){
 if(!document.querySelectorAll)return;
 try{
  const brand=await api('/admin/api/brand');
  for(const node of document.querySelectorAll('[data-brand-name]'))node.textContent=brand.name;
  for(const node of document.querySelectorAll('[data-brand-subtitle]'))node.textContent=brand.subtitle;
  for(const node of document.querySelectorAll('[data-brand-heading]'))node.textContent=brand.name+brand.subtitle;
  for(const logo of document.querySelectorAll('.brand-mark'))logo.src=brand.customLogo?'/admin/api/brand/logo?v='+brand.revision:'/admin/brand-butterfly.png';
 }catch{}
}
function policyEditor(root,label,save){
 const form=cell('form','','editor-form'),submit=cell('button',label);
 submit.type='submit';
 root.append(form);
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(submit.disabled)return;
  submit.disabled=true;
  try{await save();}catch(error){notify(error.message);}finally{submit.disabled=false;}
 });
 return {form,submit};
}
function policyField(form,label,type,value,max){
 const input=cell(type==='textarea'?'textarea':'input');
 if(type!=='textarea')input.type=type;
 if(type==='checkbox')input.checked=value===true;
 else input.value=value??'';
 if(max)input.maxLength=max;
 return accountField(form,label,input);
}
function policySelect(form,label,options,selected){
 const input=cell('select');
 for(const [value,name] of options)input.append(new Option(name,value));
 input.value=selected;
 return accountField(form,label,input);
}
function policyTable(root,headers,rows,empty='暂无记录'){
 if(!rows.length){root.append(cell('p',empty,'muted'));return;}
 const wrap=cell('div','','governance-table'),table=cell('table'),head=cell('thead'),title=cell('tr'),body=cell('tbody');
 for(const label of headers){const th=cell('th',label);th.scope='col';title.append(th);}
 head.append(title);
 for(const values of rows){
  const tr=cell('tr');
  for(const value of values){const td=cell('td');if(value instanceof Node)td.append(value);else td.textContent=value??'—';tr.append(td);}
  body.append(tr);
 }
 table.append(head,body);wrap.append(table);root.append(wrap);
}
async function loadGovernance(kind,state={}){
 const root=el('governance-'+kind+'-body'),session=csrf,seq=++governanceRead;
 const live=()=>session===csrf&&seq===governanceRead;
 const reload=next=>loadGovernance(kind,{...state,...next});
 const page=state.page||1,params=new URLSearchParams({page});
 if(kind==='agreements')params.set('kind',state.agreement||'terms');
 if(kind==='materials'){if(state.project)params.set('project',state.project);else params.set('q',state.q||'');}
 if(kind==='visits')for(const key of ['days','route','region'])if(state[key])params.set(key,state[key]);
 const path=governancePath+kind;
 root.replaceChildren(cell('p','正在读取…','muted'));
 try{
  const data=await api(path+'?'+params);
  if(!live())return;
  root.replaceChildren();
  const save=async value=>{
   await api(path,'POST',value);
   if(!live())return;
   notify('已保存');
   if(kind==='brand')await refreshPlatformBrand();
   await reload();
  };
  if(kind==='brand')drawBrandPolicy(root,data,save);
  if(kind==='agreements')drawLegalPolicy(root,data,state.agreement||'terms',page,reload,save);
  if(kind==='materials')drawMaterialPolicy(root,data,state,page,reload,save);
  if(kind==='wechat')drawWechatPolicy(root,data,page,reload,save);
  if(kind==='visits')drawVisitReport(root,data,state,reload);
 }catch(error){if(live())workspaceNotice(root,error.message,()=>reload());}
}
function drawBrandPolicy(root,data,save){
 let name,subtitle,logo,reset;
 const {form,submit}=policyEditor(root,'保存品牌配置',async()=>{
  const file=logo.files[0];
  if(file&&(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>19000))throw Error('请选择小于 19KB 的 PNG、JPEG 或 WebP。');
  const image=file?await new Promise((resolve,reject)=>{
   const reader=new FileReader();
   reader.onload=()=>resolve(reader.result);
   reader.onerror=()=>reject(Error('读取图标失败'));
   reader.readAsDataURL(file);
  }):undefined;
  await save({name:name.value,subtitle:subtitle.value,revision:data.revision,logo:image,resetLogo:reset.checked});
 });
 const preview=cell('img');preview.className='brand-mark';preview.alt='当前品牌图标';
 preview.src=data.customLogo?'/admin/api/brand/logo?v='+data.revision:'/admin/brand-butterfly.png';
 const previewRow=cell('div','','brand-preview');previewRow.append(preview,cell('span','当前图标','muted'));
 form.append(previewRow);
 name=policyField(form,'平台名称','text',data.name,40);name.required=true;
 subtitle=policyField(form,'后台副标题','text',data.subtitle,60);subtitle.required=true;
 logo=policyField(form,'替换图标（最多 19KB）','file');logo.accept='image/png,image/jpeg,image/webp';
 reset=policyField(form,'恢复默认蝴蝶标识','checkbox',false);
 form.append(submit);
}
function drawLegalPolicy(root,data,kind,page,reload,save){
 const tabs=cell('div','','workspace-tabs');
 tabs.setAttribute('aria-label','协议类型');
 for(const [key,label] of Object.entries(governanceAgreements)){
  const item=button(label,()=>reload({agreement:key,page:1}));item.setAttribute('aria-pressed',String(kind===key));tabs.append(item);
 }
 root.append(tabs,cell('p','生效版本 '+data.active.version,'muted'));
 let content,reason,confirmed;
 const {form,submit}=policyEditor(root,'确认并发布新版本',()=>save({kind,expectedVersion:data.active.version,
  content:content.value,reason:reason.value,confirmed:confirmed.checked}));
 content=policyField(form,'协议正文','textarea',data.active.content);
 content.required=true;content.rows=12;
 reason=policyField(form,'发布依据','text','',500);reason.required=true;reason.minLength=8;
 confirmed=policyField(form,'我已核准正文、适用范围和生效条件','checkbox',false);confirmed.required=true;
 form.append(submit);
 root.append(cell('h3','历史版本'));
 const entries=data.items.map(item=>{
  const detail=cell('details');detail.append(cell('summary','查看正文'),cell('pre',item.content,'governance-document'));
  detail.append(button('复制到编辑框',()=>{content.value=item.content;content.focus();}));
  return [item.version,shortDate(item.publishedAt),item.actor,item.reason,detail];
 });
 policyTable(root,['版本','发布时间','管理员','发布依据','正文'],entries);
 followupPages(root,page,data.hasMore,p=>reload({page:p}));
 root.append(cell('h3','确认记录汇总'));
 policyTable(root,['版本','确认次数','最近确认'],data.confirmations.map(x=>[x.version,x.count,shortDate(x.lastAt)]));
}
function drawMaterialPolicy(root,data,state,page,reload,save){
 if(data.project){
  root.append(button('返回分类检索',()=>reload({project:''})),cell('h3',[data.project.category,data.project.group,data.project.name].join(' · ')));
  let conditions,materials,required,reason;
  const item=data.item||{};
  const {form,submit}=policyEditor(root,'保存材料规则',()=>save({projectId:data.project.id,revision:item.revision||0,
   conditions:conditions.value,materials:materials.value,requireEvidence:required.checked,reason:reason.value}));
  conditions=policyField(form,'申请条件','textarea',item.conditions,1000);
  materials=policyField(form,'所需材料与提交方式','textarea',item.materials,1000);
  required=policyField(form,'提交及通过审核前必须完成本项目专项资质核验','checkbox',item.requireEvidence);
  reason=policyField(form,'变更依据','text','',500);reason.required=true;reason.minLength=8;
  form.append(submit);
  return;
 }
 let query;
 const {form,submit}=policyEditor(root,'查询',()=>reload({q:query.value.trim(),page:1}));
 form.className='task-filters';
 query=policyField(form,'分类名称、行业、分组或编号','search',state.q,80);form.append(submit);
 policyTable(root,['项目','行业','分组','操作'],data.items.map(x=>[x.name,x.category,x.group,button('材料规则',()=>reload({project:x.id}))]));
 followupPages(root,page,data.hasMore,p=>reload({page:p}));
}
function drawWechatPolicy(root,data,page,reload,save){
 root.append(cell('p','模板由微信审核并在服务端绑定。订阅需由用户确认，关闭后清除尚未使用的本地订阅授权。','muted'));
 policyTable(root,['触发场景','绑定模板','状态','操作'],data.topics.map(x=>[x.label,x.templateId||'等待外部授权',
  x.enabled?'已启用':'已停用',x.templateId?button(x.enabled?'停用':'启用',async()=>{
   const reason=await adminPrompt('填写渠道状态变更依据（至少8字）');
   if(reason)await save({topic:x.topic,enabled:!x.enabled,revision:x.revision,reason});
  }):'—']));
 root.append(cell('h3','投递记录'));
 policyTable(root,['场景','投递状态','微信返回码','重试次数','发起时间','完成时间'],data.items.map(x=>[
  data.topics.find(t=>t.topic===x.topic)?.label,governanceDelivery[x.state],x.providerCode,x.retryCount,shortDate(x.claimedAt),shortDate(x.finishedAt)
 ]));
 followupPages(root,page,data.hasMore,p=>reload({page:p}));
}
const visitNames={home:'首页',discover:'发现',publish:'发布',messages:'消息',me:'我的',regions:'地区选择',detail:'信息详情',
 booking:'服务预约','my-posts':'我的发布','my-bookings':'我的预约',merchant:'商家入驻',chat:'联系会话',
 'merchant-services':'商家服务','merchant-bookings':'商家预约','merchant-team':'商家成员',search:'搜索',categories:'行业分类',
 map:'地图','publish-form':'发布表单',drafts:'发布草稿',verification:'身份核验',information:'便民资讯',commerce:'权益与商业',
 industry:'行业业务',login:'登录',legal:'协议',business:'业务办理',memorial:'悼念专区',reports:'举报与反馈',charity:'爱心传递'};
const visitPageLabel=route=>visitNames[route.split('/').at(-2)]||'行业分类入口';
function drawVisitReport(root,data,state,reload){
 let days,route,region;
 const {form,submit}=policyEditor(root,'查询',()=>reload({days:days.value,route:route.value,region:region.value}));
 form.className='task-filters';
 days=policySelect(form,'统计期间',[7,30,90,365].map(days=>[days,'最近 '+days+' 日']),state.days||30);
 route=policySelect(form,'页面',[['','全部页面'],...data.filters.pages.map(x=>[x,visitPageLabel(x)])],state.route||'');
 region=policySelect(form,'地区',[['','全部地区'],...data.filters.regions.map(x=>[x.code,x.name])],state.region||'');
 form.append(submit);
 root.append(cell('p','按北京时间统计已同意的访问。UV 按设备标识去重，活跃用户按已登录账号去重。','muted'));
 const t=data.totals;
 policyTable(root,['页面访问量（PV）','独立访客（UV）','活跃账号'],[[t.pv,t.uv,t.active]]);
 root.append(cell('h3','访问趋势'));
 if(data.trend.length){
  const chart=cell('canvas','','platform-trend');chart.setAttribute('aria-label','访问统计趋势');
  root.append(chart);drawPlatformTrend(chart,data.trend,[['浏览','pv','#81364d'],['访客','uv','#327374']]);
 }
 policyTable(root,['日期','PV','UV','活跃账号'],data.trend.map(x=>[x.day,x.pv,x.uv,x.active]),'当前条件下暂无访问数据');
 root.append(cell('h3','页面访问'));
 policyTable(root,['页面','PV','UV','活跃账号'],data.pages.map(x=>[visitPageLabel(x.page),x.pv,x.uv,x.active]));
 root.append(cell('h3','地区分布'));
 policyTable(root,['地区','PV','UV','活跃账号'],data.regions.map(x=>[x.label,x.pv,x.uv,x.active]));
 root.append(cell('h3','次日留存'));
 policyTable(root,['期内首访日期','首访设备','次日再次访问','次日留存率'],data.retention.map(x=>[
  x.day,x.visitors,x.returned,(100*x.returned/x.visitors).toFixed(1)+'%'
 ]));
}

const systemJobs={
 backend_process:'后端进程与就绪探测',api_request_health:'API 错误率',operations_snapshot_health:'代理、证书与备份',security_activity:'异常访问',
 storage_capacity:'文件存储',business_sla:'业务办理时限',contribution_rewards:'贡献积分',expired_benefits:'过期权益',
 expired_industry:'过期行业记录',expired_bookings:'未确认预约',unavailable_industry_bookings:'已下线服务预约',
 expired_points_holds:'积分冻结超时',expired_ads:'到期推广',expired_sms:'短信记录清理',expired_wechat_notices:'订阅记录清理',
 expired_visits:'访问记录清理',points_reconciliation:'积分账本核对',wechat_subscription:'微信订阅消息',backup_integrity:'备份完整性',
 operations_recovery:'恢复演练'
};
const systemJobLabel=value=>systemJobs[value]||value||'运行检查';
const systemAlertStates={pending:'待处理',resolved:'已恢复',archived:'已归档',all:'全部'};
const systemEventLabels={imported:'既有记录',opened:'触发',changed:'错误变化',acknowledged:'已确认',assigned:'已认领',processing:'处理中',recovered:'监测恢复',reviewed:'恢复已复核',archived:'已归档'};
const systemOperationLabels={snapshot:'采集运维快照',backup:'生成完整备份',verify_backup:'校验最近备份',restore_drill:'隔离恢复演练'};
const systemOperationStates={pending:'排队中',running:'执行中',passed:'已通过',failed:'失败'};
const systemAlertLabel=item=>item.archivedAt?'已归档':item.reviewedAt?'已复核':item.recoveredAt?'已恢复':item.processingAt?'处理中':item.assignedTo?'已认领':item.acknowledgedAt?'已确认':'待确认';

async function retrySystemJob(job){
 const reason=await adminPrompt('填写本次重试的依据（至少8字）');
 if(!reason)return;
 const result=await api('/admin/api/operations/run','POST',{job,reason});
 notify(result.skipped?'任务正在执行，请稍后查看结果':result.ok?'所选任务执行成功':'任务仍有异常 '+(result.code||''));
 await loadSystemStatus();
}

let systemAlertTarget,systemAlertGeneration=0;
function openSystemAlert(id){
 if(!canAdmin('system'))return;
 systemAlertTarget=id;
 if(activeWorkspace==='system-alerts')return loadSystemAlerts();
 activateWorkspace('system-alerts',true);
}
function loadSystemAlerts(){
 const session=csrf,version=++systemAlertGeneration,root=el('system-alerts-body');
 if(!canAdmin('system')||!root)return;
 const live=()=>session===csrf&&version===systemAlertGeneration;
 let status,severity;
 const detail=cell('div','','directory-detail'),listing=cell('div');
 root.replaceChildren();
 const {form,submit}=policyEditor(root,'查询',()=>loadPage(1));
 form.className='task-filters';
 status=policySelect(form,'告警状态',Object.entries(systemAlertStates),'pending');
 severity=policySelect(form,'级别',[['','全部级别'],['critical','严重'],['warning','警告']],'');
 form.append(submit);
 root.append(listing,detail);

 async function loadPage(page){
  workspaceNotice(listing,'正在读取告警…');
  try{
   const result=await api('/admin/api/system/alerts?'+new URLSearchParams({status:status.value,severity:severity.value,page}));
   if(!live())return;
   listing.replaceChildren();
   policyTable(listing,['事项','级别','办理状态','首次出现','异常码','操作'],result.items.map(item=>[
    systemJobLabel(item.job),item.severity==='critical'?'严重':'警告',systemAlertLabel(item),shortDate(item.openedAt),
    item.code,button('查看详情',()=>loadDetail(item.id,1,page))
   ]),'当前条件下暂无告警。');
   followupPages(listing,page,result.hasMore,loadPage);
  }catch(error){if(live())workspaceNotice(listing,error.message,()=>loadPage(page));}
 }
 let detailSequence=0;
 async function loadDetail(id,eventPage=1,listPage=1){
  const seq=++detailSequence,current=()=>live()&&seq===detailSequence;
  workspaceNotice(detail,'正在读取原告警…');
  try{
   const {item,events,hasMore}=await api('/admin/api/system/alerts/'+encodeURIComponent(id)+'?page='+eventPage);
   if(!current())return;
   detail.replaceChildren(cell('h3',systemJobLabel(item.job)),
    cell('p',systemAlertLabel(item)+' · '+item.code+' · 第 '+item.occurrence+' 次发生','muted'));
   let operation;
   if(item.status==='pending'){
    if(!item.acknowledgedAt)operation=['acknowledge','确认告警'];
    else if(!item.assignedTo)operation=['claim','认领告警'];
    else if(!item.processingAt&&(canRole('superadmin')||item.assignedTo===currentAdminAccount?.id))operation=['process','记录处理'];
   }else if(!item.archivedAt)operation=item.reviewedAt?['archive','归档']:['review','复核恢复'];
   if(currentAdminAccount&&operation)detail.append(button(operation[1],async()=>{
    const reason=await adminPrompt('填写'+operation[1]+'的依据（至少8字）');
    if(!reason||!current())return;
    try{
     await api('/admin/api/system/alerts/'+id,'POST',{action:operation[0],revision:item.revision,reason});
     if(current()){await loadPage(listPage);await loadDetail(id,1,listPage);}
    }catch(error){if(error.status===409&&current())await loadDetail(id,1,listPage);throw error;}
   }));
   policyTable(detail,['时间','事件','发生轮次','错误码','处理人','记录'],events.map(x=>[
    shortDate(x.recordedAt),systemEventLabels[x.event],x.occurrence,x.code,x.actor,x.note
   ]));
   followupPages(detail,eventPage,hasMore,p=>loadDetail(id,p,listPage));
  }catch(error){if(current())workspaceNotice(detail,error.message,()=>loadDetail(id,eventPage,listPage));}
 }
 if(systemAlertTarget){
  const id=systemAlertTarget;
  systemAlertTarget=null;
  loadDetail(id);
 }
 return loadPage(1);
}

async function loadSystemRequests(section,page,session){
 const live=()=>session===csrf&&section.isConnected;
 try{
  const data=await api('/admin/api/system/requests?page='+page);
  if(!live())return;
  section.replaceChildren(cell('h2','备份与恢复演练'));
  const bar=cell('div','','actions');
  bar.append(button('刷新任务',()=>loadSystemRequests(section,page,session)));
  if(!data.workerReady)section.append(cell('p','服务器维护任务进程尚未就绪。','muted'));
  else if(canRole('superadmin')&&currentAdminAccount){
   for(const [action,label] of Object.entries(systemOperationLabels))bar.append(button(label,async()=>{
    if(action==='backup'&&!await adminConfirm('完整备份期间 API 会短暂停止。确认安排在维护窗口？'))return;
    const reason=await adminPrompt('填写'+label+'的依据（至少8字）');
    if(!reason||!live())return;
    await api('/admin/api/system/requests','POST',{action,reason,confirmed:true});
    notify('已加入维护队列');
    await loadSystemRequests(section,1,session);
   }));
  }
  section.append(bar);
  policyTable(section,['任务','办理状态','申请时间','开始时间','结束时间','结果'],data.items.map(item=>[
   systemOperationLabels[item.action],systemOperationStates[item.status],shortDate(item.createdAt),shortDate(item.startedAt),
   shortDate(item.finishedAt),item.resultCode
  ]),'暂无维护请求。');
  followupPages(section,page,data.hasMore,p=>loadSystemRequests(section,p,session));
 }catch(error){if(live())workspaceNotice(section,error.message,()=>loadSystemRequests(section,page,session));}
}
