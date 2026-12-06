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
  const values=format(item);
  for(const [index,value] of values.entries()){
   const column=row.insertCell();
   column.dataset.label=columns[index];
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
function shortId(value){
 const label=cell('span',value.length>12?value.slice(0,8)+'…':value,'short-id');
 label.title=value;
 return label;
}
function userInitial(name,large=false){
 const initial=cell('span',Array.from(name||'用户')[0],large?'identity-initial user-profile-mark':'identity-initial');
 initial.setAttribute('aria-hidden','true');
 return initial;
}
async function openAdminUser(id,view='',focusAppeal=null){
 const session=csrf,root=el('admin-user-detail'),previous=document.activeElement;
 const close=()=>{
  root.replaceChildren();
  if(previous?.isConnected)previous.focus({preventScroll:true});
 };
 const bar=cell('header','','user-detail-bar');
 const live=()=>session===csrf&&root.firstElementChild===bar;
 bar.append(cell('h3','用户详情'),button('关闭',close));
 root.replaceChildren(bar,cell('p','正在读取用户档案…','muted'));
 try{
  const {item,related=[]}=await api('/admin/api/trust/users/'+encodeURIComponent(id));
  if(!live())return;
  const info=cell('div','','user-detail-header'),identity=cell('div'),name=cell('h3',item.name||'未设置昵称');
  name.append(' ',recordChip(item.status,userStates[item.status]||'待核对'));
  identity.append(name,cell('p','编号 '+item.id,'muted'));
  info.append(userInitial(item.name,true),identity);
  const facts=cell('div'),stats=cell('div','','detail-metrics'),records=cell('div');
  table(facts,['基本信息','当前记录'],[
   ['注册时间',shortDate(item.createdAt)],['微信',item.wechatLinked?'已关联':'未关联'],
   ['已验证手机号',item.phoneVerified?item.maskedPhone:'未验证'],
   ['内部风险',item.riskLevel?({normal:'正常',suspicious:'可疑',severe:'严重'}[item.riskLevel]||item.riskLevel):null]
  ].filter(([,value])=>value!=null),row=>row);
  for(const [label,value] of [['发布记录',item.publications],['商家申请',item.applications],['本人预约',item.bookings]]){
   if(value==null)continue;
   const metric=cell('div');metric.append(cell('strong',value),cell('span',label));stats.append(metric);
  }
  const tabs=cell('div','','workspace-tabs');
  tabs.setAttribute('role','group');tabs.setAttribute('aria-label','用户档案视图');
  function select(selected,kind){
   for(const control of tabs.children)control.setAttribute('aria-pressed',String(control===selected));
   facts.hidden=Boolean(kind);stats.hidden=Boolean(kind);records.hidden=!kind;
   if(kind==='actions'||kind==='appeals')return showAccountGovernance(records,item,kind,focus=>openAdminUser(id,kind,focus),focusAppeal);
   if(kind)return showPlatformRecords(records,kind,id);
   records.replaceChildren();
  }
  const basic=button('基本信息',()=>select(basic));
  basic.setAttribute('aria-pressed','true');tabs.append(basic);
  for(const kind of related){
   const tab=button(platformLabels[kind],()=>select(tab,kind));
   tab.setAttribute('aria-pressed','false');tabs.append(tab);
  }
  let selected;
  if(canAdmin('operations'))for(const [kind,label] of [['actions','处置记录'],['appeals','申诉记录']]){
   const tab=button(label,()=>select(tab,kind));
   tab.setAttribute('aria-pressed','false');tabs.append(tab);
   if(view===kind)selected=[tab,kind];
  }
  const actions=adminUserActions(item);
  root.replaceChildren(bar,info,tabs,facts,stats,records);
  if(actions.children.length)root.append(actions);
  if(selected){await select(...selected);focusAppeal=null;}
  if(!live())return;
  root.focus({preventScroll:true});
  if(window.innerWidth<1200)root.scrollIntoView({block:'nearest'});
 }catch(error){
  if(live())root.replaceChildren(bar,cell('p',error.message,'muted'),button('重试',()=>openAdminUser(id)));
 }
}

const accountRiskLabels={normal:'正常',suspicious:'可疑观察',severe:'严重限制'};
const accountActionLabels={risk_normal:'解除风险限制',risk_suspicious:'标记可疑观察',risk_severe:'执行严重限制',
 identity_revoked:'撤销身份核验',qualification_revoked:'撤销业务材料核验'};
const accountAppealLabels={pending:'待复核',accepted:'已支持',rejected:'未支持'};
const accountAppealEffects={lifted:'已解除原行为处置',already_ended:'原行为处置已结束',different_action:'另有有效处置，继续按对应原单执行',reverification_required:'转原业务重新核验',upheld:'维持原处置'};

async function showAccountGovernance(root,user,view,refresh,focusAppeal){
 const session=csrf,path='/admin/api/trust/users/'+encodeURIComponent(user.id),list=cell('div'),detail=cell('div','','directory-detail');
 const appeals=view==='appeals';
 const section=cell('section');
 root.replaceChildren(section);
 const live=()=>session===csrf&&section.isConnected;
 let status='',generation=0;
 if(appeals){
  const form=cell('form','','task-filters');
  const input=policySelect(form,'申诉状态',[['','全部状态'],...Object.entries(accountAppealLabels)],'');
  const submit=cell('button','查询');submit.type='submit';form.append(submit);section.append(form);
  form.addEventListener('submit',event=>{
   event.preventDefault();status=input.value;detail.replaceChildren();load();
  });
 }else{
  const active=Date.parse(user.riskUntil)>Date.now();
  const restricted=[user.restrictPublish?'发布':null,user.restrictContact?'联系':null].filter(Boolean).join('、');
  section.append(cell('p','当前：'+(accountRiskLabels[user.riskLevel]||'正常')+(active?' · 至 '+directoryTime(user.riskUntil):''),
   'muted'));
  if(restricted)section.append(cell('p','受限操作：'+restricted));
  if(user.status!=='closed'){
   const editor=cell('details');editor.append(cell('summary','调整行为限制'));section.append(editor);
   const {form,submit}=policyEditor(editor,'确认处置',async()=>{
    const value=level.value;
    const confirmed=await adminConfirm(value==='severe'?'确认已完成人工核查，并对发布和联系限制 7 天？'+(remove.checked?' 本次将停止相关信息公开，并结束未办结行业申请及关联会话。':''):'确认按所选等级更新此账号的行为处置？');
    if(!confirmed||!live())return;
    try{
     const result=await api(path+'/risk','POST',{level:value,reason:reason.value.trim(),revision:user.revision||0,
      until:until(7),confirmed,restrictPublish:value==='severe',restrictContact:value==='severe',removePublished:remove.checked});
     if(live()){notify('行为处置已保存，结果已通知用户');await refresh(result.id);}
    }catch(error){if(error.status===409&&live())await refresh();throw error;}
   });
   const level=policySelect(form,'处置等级',Object.entries(accountRiskLabels),user.riskLevel);
   const reason=policyField(form,'核查事实与处置理由（用户可见）','textarea','',500);
   reason.required=true;reason.minLength=8;
   const remove=policyField(form,'同时下架该账号现有公开信息','checkbox',false);
   function syncLevel(){
    remove.closest('label').hidden=level.value!=='severe';
    if(level.value!=='severe')remove.checked=false;
   }
   level.addEventListener('change',syncLevel);syncLevel();
   form.append(submit);
  }
 }
 section.append(list,detail);

 function openAction(item){
  const card=cell('section');detail.replaceChildren(card);
  card.append(button('关闭详情',()=>detail.replaceChildren()),cell('h4','处置原单'));
  const effect=item.effect;
  const scopes=effect&&[effect.restrictPublish?'发布':'',effect.restrictContact?'联系':''].filter(Boolean).join('、');
  policyTable(card,['项目','记录'],[
   ['处置',accountActionLabels[item.action]],['时间',directoryTime(item.createdAt)],['原因',item.reason],
   ...(effect?[
    ['原受限操作',scopes||'无'],['原到期时间',effect.until?directoryTime(effect.until):'无'],
    ['停止展示',effect.publicationsClosed+' 条信息'],['结束行业申请',effect.industryApplicationsEnded+' 条'],
    ['关闭关联会话',effect.industryConversationsEnded+' 条']
   ]:[['执行结果','历史记录未保存']])
  ]);
  if(item.appealId)card.append(button('查看关联申诉',()=>openAdminUser(user.id,'appeals',item.appealId)));
  if(canAdmin('system'))card.append(button('核对处置消息回执',()=>openMessageReceipt(item.id)));
 }

 function open(item){
  const card=cell('section');detail.replaceChildren(card);
  const current=()=>live()&&card.isConnected;
  card.append(button('关闭详情',()=>detail.replaceChildren()),cell('h4','申诉原单'));
  policyTable(card,['项目','记录'],[
   ['申诉状态',accountAppealLabels[item.status]],['申诉时间',directoryTime(item.createdAt)],
   ['原处置',accountActionLabels[item.originalAction]||item.originalAction],['原处置时间',directoryTime(item.originalAt)],
   ['原处置原因',item.originalReason],['申诉理由',item.reason],
   ...(item.response?[['处理答复',item.response],['执行结果',accountAppealEffects[item.effect]||'历史记录未保存'],['处理人',item.reviewer||'历史记录'],['处理时间',item.reviewedAt?directoryTime(item.reviewedAt):'历史记录']]:[])
  ]);
  const identifiers=cell('details','','appeal-identifiers');
  identifiers.append(cell('summary','查看关联编号'),cell('p','申诉编号 '+item.id,'muted'),
   cell('p','原处置编号 '+item.actionId,'muted'));
  card.append(identifiers);
  card.append(button('查看原处置',()=>openAdminUser(user.id,'actions',item.actionId)));
  if(item.status!=='pending'&&canAdmin('system'))card.append(button('核对申诉消息回执',()=>openMessageReceipt(item.id)));
  if(item.status!=='pending')return;
  const actions=cell('div','','actions');
  for(const [next,label] of [['accepted','支持申诉'],['rejected','不予支持']])
   actions.append(button(label,async()=>{
    const response=await adminPrompt('填写实际复核情况及给用户的答复（至少8字）');
    if(!response||!current())return;
    try{
     await api('/admin/api/trust/appeals/'+encodeURIComponent(item.id),'POST',{status:next,response,revision:item.revision});
     if(current()){
      notify('已提交申诉复核结果');
      await refresh(item.id);
     }
    }catch(error){
     if(error.status===409&&current())await refresh(item.id);
     throw error;
    }
   }));
  card.append(actions);
 }
 const cursors=[null];
 async function load(cursor=null){
  const version=++generation,current=()=>live()&&version===generation;
  workspaceNotice(list,'正在读取…');
  try{
   const params=new URLSearchParams({view,status});
   if(cursor)params.set('cursor',cursor);
   const data=await api(path+'/governance?'+params);
   if(!current())return;
   list.replaceChildren();
   policyTable(list,appeals?['时间','原处置','状态','操作']:['时间','处置','依据','记录人','操作'],
    data.items.map(item=>appeals?[shortDate(item.createdAt),accountActionLabels[item.originalAction]||item.originalAction,
     accountAppealLabels[item.status],button('查看申诉',()=>open(item))]:
     [shortDate(item.createdAt),accountActionLabels[item.action],item.reason,item.actor||'历史记录',button('查看处置',()=>openById(item.id))]),appeals?'暂无符合条件的申诉。':'暂无行为处置记录。');
   const index=cursors.indexOf(cursor);
   if(data.nextCursor)cursors[index+1]=data.nextCursor;
   const paging=cell('div','','actions');list.append(paging);
   if(index>0)paging.append(button('上一页',()=>load(cursors[index-1])));
   if(data.nextCursor)paging.append(button('下一页',()=>load(data.nextCursor)));
  }catch(error){if(current())workspaceNotice(list,error.message,()=>load(cursor));}
 }
 async function openById(id){
  const pending=cell('div');detail.replaceChildren(pending);
  const current=()=>live()&&pending.isConnected;
  workspaceNotice(pending,'正在读取原单…');
  try{
   const {item}=await api(path+'/governance?'+new URLSearchParams({view,[appeals?'appealId':'actionId']:id}));
   if(current())(appeals?open:openAction)(item);
  }catch(error){if(current())workspaceNotice(pending,error.message,()=>openById(id));}
 }
 await Promise.all([load(),focusAppeal?openById(focusAppeal):null]);
}

async function loadAnalytics(){
 if(!canAdmin('analytics'))return;
 analyticsRequest?.abort();
 const request=analyticsRequest=new AbortController(),session=csrf,root=el('analytics-result');
 root.chartObserver?.disconnect();
 workspaceNotice(root,'正在查询统计数据…');
 const args=new URLSearchParams({days:el('analytics-days').value,district:el('analytics-district').value.trim()});
 try{
  const data=await api('/admin/api/analytics?'+args,'GET',null,request.signal);
  if(request.signal.aborted||session!==csrf)return;
  const draws=[],days=data.days,period=data.daily;
  const metrics=[
   {label:'期内登录账号',value:data.signedInUsers,icon:'person',tone:'blue',note:data.district?'账号未按区县归集':'按账号去重'},
   {label:'有效商家',value:data.verifiedMerchants,icon:'store',tone:'green',note:'当前有效'},
   {label:'新建预约',value:data.bookings,icon:'layers',tone:'violet',daily:period.map(x=>x.bookings)},
   {label:'公益参与',value:data.charity?.participation,icon:'heart',tone:'rose',note:data.district?'未按区县归集':'统计期内'},
   {label:'追思留言',value:data.memorial?.comments,icon:'lock',tone:'amber',note:data.district?'未按区县归集':'统计期内'},
   {label:'内容举报',value:data.reports,icon:'flag',tone:'red',note:'统计期内'}
  ];
  const note=cell('div','','analytics-meta');
  note.append(cell('p',period[0].date+' 至 '+period.at(-1).date+' · '+(data.district||'全部区县')+' · 北京时间','muted'));
  if(currentAdminAccount){
   const download=cell('a','导出统计 CSV','secondary export-link');
   const csvQuery=new URLSearchParams(args);csvQuery.set('format','csv');
   download.href='/admin/api/analytics?'+csvQuery;note.append(download);
  }
  const total=key=>period.reduce((sum,day)=>sum+(day[key]||0),0);
  const middle=cell('div','','analysis-middle'),lower=cell('div','','analysis-lower');
  middle.append(trendPanel('业务办理趋势（近'+days+'天）',period,recordSeries,draws),
   donutPanel('期内业务构成',recordSeries.map(([label,key,tone])=>[label,total(key),tone]),draws));
  const region=panel('区县业务量（前10）');
 region.classList.add('analysis-regions');
  if(data.regional?.length)drawRegionComparison(region,data.regional,draws);
  else region.append(cell('p','此期间暂无可归集到区县的业务记录。','muted'));
  const indicators=panel('关键指标');
 indicators.classList.add('analysis-key-metrics');
  listCounts(indicators,[
   ['累计有效账号',data.users],['当前有效发布',data.publishedPublications],['当前有效服务',data.listedServices],
   ['发布审核结论',data.decisions.reviewed],
   ['发布审核通过率',data.decisions.reviewed?Math.round(data.decisions.approved/data.decisions.reviewed*100)+'%':null],
   ['发布至审核平均时长',data.decisions.averageHours==null?null:data.decisions.averageHours+' 小时'],
   ['已办结处置申诉',data.resolvedAppeals],['期内登录会话',data.sessions],
   ...(data.charity?[['公益项目',data.charity.projects],['公益办理',data.charity.requests]]:[]),
   ...(data.memorial?[['已提交纪念馆',data.memorial.submitted],['可公开纪念馆',data.memorial.publicApproved]]:[])
  ]);
  const today=panel('今日业务'),last=period.at(-1);
 today.classList.add('analysis-today');
  listCounts(today,[['新增在用账号',last.users],['登录会话',last.sessions],...recordSeries.map(([label,key])=>[label,last[key]])]);
  lower.append(region,indicators);
 const layout=cell('div','','analysis-dashboard');
 const charts=cell('div','','analysis-charts');charts.append(middle,lower);layout.append(charts,today);
  const dictionary=cell('details','','chart-disclosure');
  dictionary.append(cell('summary','统计口径'),cell('p','区县业务量合计发布信息、商家申请、新增服务及新建预约。登录账号按期内仍保留的会话记录去重。账号未绑定服务区县。内容的公共展示另受地区、资质和审核条件影响。审核结论按普通发布审核流水计数，时长从记录创建到该次结论。今日统计截至查询时刻。'));
  root.replaceChildren(note,summaryGrid(metrics,draws),layout,dictionary);
  mountDashboardCharts(root,draws);
 }catch(error){if(session===csrf&&!request.signal.aborted)workspaceNotice(root,error.message,loadAnalytics);}
}

function drawRegionComparison(root,rows,draws){
 const graph=chartCanvas('区县业务量，'+rows.map(x=>x.district+' '+x.total).join('、'),'region-comparison');
 const details=cell('details','','chart-disclosure');details.append(cell('summary','查看区县数量'));
 listCounts(details,rows.map(x=>[x.district,x.total]));root.append(graph,details);
 draws.push(()=>{
  const dimensions=paintCanvas(graph);
  if(!dimensions)return;
  const {ctx,width,height}=dimensions,baseline=height-22,step=Math.ceil(rows[0].total/4),max=step*4,left=23,
   cellWidth=(width-left-3)/rows.length;
  ctx.font='10px system-ui';ctx.textAlign='right';ctx.textBaseline='middle';
  for(let tick=0;tick<=4;tick++){
   const line=baseline-(baseline-11)*tick/4;
   ctx.strokeStyle='#ece8f5';ctx.beginPath();ctx.moveTo(left,line);ctx.lineTo(width,line);ctx.stroke();
   ctx.fillStyle='#726987';ctx.fillText(tick*step,left-4,line);
  }
  const brush=ctx.createLinearGradient(0,12,0,baseline);
  brush.addColorStop(0,'#8460f0');brush.addColorStop(1,'#b9a4f7');
  ctx.textAlign='center';ctx.textBaseline='alphabetic';
  rows.forEach(({district,total},index)=>{
   const center=left+(index+.5)*cellWidth,barWidth=Math.min(26,cellWidth*.64),barHeight=(baseline-11)*total/max;
   ctx.fillStyle=brush;ctx.fillRect(center-barWidth/2,baseline-barHeight,barWidth,barHeight);
   ctx.fillStyle='#52466b';ctx.fillText(total,center,Math.max(9,baseline-barHeight-4));
   const name=Array.from(district),allowed=Math.max(2,Math.floor(cellWidth/9));
   ctx.fillText(name.length>allowed?name.slice(0,allowed-1).join('')+'…':district,center,height-5);
  });
 });
}
function resourceHistoryPanel(session,signal){
 const root=panel('资源使用趋势'),filters=cell('div','','task-filters'),plot=cell('div');
 const range=accountField(filters,'时间范围',cell('select'));
 for(const hours of [6,24,72,168])range.append(new Option(hours===168?'最近 7 日':'最近 '+hours+' 小时',hours));
 root.append(filters,plot);
 let generation=0;
 async function refresh(){
  const hours=Number(range.value),version=++generation;
  const live=()=>session===csrf&&version===generation&&!signal.aborted&&root.isConnected;
  plot.chartObserver?.disconnect();
  workspaceNotice(plot,'正在读取资源采样…');
  try{
   const data=await api('/admin/api/system/history?hours='+hours,'GET',null,signal);
   if(!live())return;
   if(!data.items.length){workspaceNotice(plot,'暂无资源采样记录。');return;}
   const series=[
    ['CPU 使用率','cpuPercent','violet'],['内存使用率','memoryPercent','blue'],['数据盘使用率','diskPercent','green']
   ];
   const legend=cell('div','','platform-legend');
   for(const [label,,color]of series){
    const name=cell('span',label,'chart-label');name.dataset.color=color;legend.append(name);
   }
   const graph=chartCanvas('实际资源使用率趋势，缺测点留空','resource-history-chart');
   const note=cell('p','每 '+data.intervalMinutes+' 分钟采样 · 当前范围内 '+data.items.length+' 条记录','muted');
   const latest=cell('p','最近采于 '+shortDate(data.items.at(-1).sampledAt),'muted');
   const detail=cell('details','','chart-disclosure');
   detail.append(cell('summary','查看最近采样'));
   table(detail,['时间',...series.map(x=>x[0])],data.items.slice(-20).reverse(),row=>[
    shortDate(row.sampledAt),...series.map(([,key])=>row[key]==null?'待采集':row[key]+'%')
   ]);
   plot.replaceChildren(legend,graph,note,latest,detail);
   mountDashboardCharts(plot,[()=>drawResourceHistory(graph,data,series)]);
  }catch(error){if(live())workspaceNotice(plot,error.message,refresh);}
 }
 range.addEventListener('change',refresh);
 return {root,refresh};
}
function drawResourceHistory(graph,data,series){
 const dimensions=paintCanvas(graph);
 if(!dimensions)return;
 const {ctx,width,height}=dimensions,left=39,top=11,bottom=height-21,right=width-12;
 const now=Date.now(),start=now-data.hours*3600000;
 const x=when=>left+(right-left)*Math.max(0,Math.min(1,(when-start)/(now-start)));
 const y=percent=>bottom-(bottom-top)*percent/100;
 ctx.font='10px system-ui';ctx.textBaseline='middle';ctx.textAlign='right';
 for(const percentage of [0,25,50,75,100]){
  const line=y(percentage);
  ctx.strokeStyle='#ece9f4';ctx.beginPath();ctx.moveTo(left,line);ctx.lineTo(right,line);ctx.stroke();
  ctx.fillStyle='#726987';ctx.fillText(percentage+'%',left-5,line);
 }
 for(const [,key,color]of series){
  const samples=data.items.map(row=>({at:Date.parse(row.sampledAt),value:row[key]}));
  ctx.strokeStyle=chartColors[color];ctx.fillStyle=chartColors[color];ctx.lineWidth=2;
  ctx.beginPath();let previous;
  for(const sample of samples){
   if(sample.value==null){previous=null;continue;}
   if(previous&&sample.at-previous.at<=1.8*data.intervalMinutes*60000)ctx.lineTo(x(sample.at),y(sample.value));
   else ctx.moveTo(x(sample.at),y(sample.value));
   previous=sample;
  }
  ctx.stroke();
  for(const point of samples){
   if(point.value==null)continue;
   ctx.beginPath();ctx.arc(x(point.at),y(point.value),1.6,0,2*Math.PI);ctx.fill();
  }
 }
 ctx.textAlign='left';ctx.fillStyle='#726987';ctx.fillText(shortDate(start),left,bottom+12);
 ctx.textAlign='right';ctx.fillText(shortDate(now),right,bottom+12);
}
async function loadSystemStatus(){
 if(!canAdmin('system'))return;
 systemRequest?.abort();
 const request=systemRequest=new AbortController(),session=csrf,root=el('system-result');
 root.chartObserver?.disconnect();
 workspaceNotice(root,'正在检查系统状态…');
 try{
  const [data,alertRows]=await Promise.all([
   api('/admin/api/system/status','GET',null,request.signal),
   api('/admin/api/system/alerts?status=all','GET',null,request.signal).catch(()=>null)
  ]);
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
  const draws=[],resources=panel('即时资源');
  const disk=infrastructure.diskPercent??storage?.filesystemPercent;
  const percent=value=>value==null?'待采集':value+'%';
  table(resources,['项目','实测'],[['Node.js 内存',runtime.processMemoryMiB==null?'待采集':runtime.processMemoryMiB+' MiB'],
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
  const indicators=summaryGrid([
   {label:'CPU 使用率',value:percent(runtime.cpuPercent),icon:'chart',tone:'blue'},
   {label:'内存使用率',value:percent(runtime.memoryPercent),icon:'layers',tone:'green'},
   {label:'数据盘使用率',value:percent(disk),icon:'dashboard',tone:'amber'},
   {label:'数据库',value:state,icon:'store',tone:'violet'},
   {label:'待处理告警',value:data.alertSummary?.open,icon:'flag',tone:'amber'},
   {label:'严重告警',value:data.alertSummary?.critical,icon:'shield',tone:'red'}
  ],draws,'system-indicators');
  const alerts=panel('最近系统告警',workspaceOpen('全部告警','system-alerts'));
  if(alertRows?.items.length){
   table(alerts,['级别','告警对象','更新时间','状态'],alertRows.items.slice(0,5),item=>[
    stateChip(item.severity==='critical'?'严重':'警告',item.severity==='critical'?'bad':'wait'),
    button(systemJobLabel(item.job),()=>openSystemAlert(item.id)),shortDate(item.updatedAt),
    stateChip(item.archivedAt?'已归档':item.status==='resolved'?'已恢复':'待办理',item.status==='resolved'?'good':'wait')
   ]);
  }else alerts.append(cell('p',alertRows?'暂无系统告警。':'告警列表暂时无法读取。','muted'));
  const systemIntro=cell('div','','operations-overview');
  const health=overviewHealth(data,draws,false),history=resourceHistoryPanel(session,request.signal);
  systemIntro.append(health,history.root,alerts);
  const panels=cell('div','','system-status-layout');
  panels.append(operations,host,traffic,security,jobs,checks,resources,features);
  root.replaceChildren(cell('p','检查于 '+clock.format(new Date(data.asOf)),'muted'),indicators,systemIntro,panels);
  mountDashboardCharts(root,draws);
  history.refresh();
  mountSystemRequests(operations,session);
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
 function filterUsers(filters){
  userFilters=filters;
  trustCursors.users={index:0,cursors:['']};
  el('admin-user-detail').replaceChildren();
  return loadTrustPage('users',0);
 }
 el('user-filters').addEventListener('submit',event=>{
  event.preventDefault();
  filterUsers({q:el('user-query').value.trim(),status:el('user-status').value,phone:el('user-phone').value});
 });
 el('user-filter-reset').addEventListener('click',()=>{el('user-filters').reset();filterUsers({});});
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
 recheckPage=1;inboxPage=1;recheckGeneration++;inboxGeneration++;announcementWorkspace=null;
 el('admin-inbox-button').hidden=!currentAdminAccount;
 el('admin-inbox-count').textContent='';
 for(const id of ['admin-inbox-list','admin-inbox-announcement','announcements-body','recheck-list','recheck-detail','history-list','memorial-comment-list'])el(id).replaceChildren();
 el('admin-inbox-announcement').hidden=true;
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
  if(data.items.length)table(root,['通知','业务来源','收到时间','状态','操作'],data.items,item=>{
   const system=item.kind==='systemalert',announcement=item.kind==='announcement';
   const title=announcement?item.title||'平台通知':system?(item.event==='system_alert_opened'?'系统告警':'系统已恢复'):item.event==='review_reopened'?'复核工单已重开':'有待办转交给你';
   const actions=cell('div','','actions');
   actions.append(button(announcement?'查看通知':'查看事项',async()=>{
    if(!item.readAt)await api('/admin/api/notifications/'+item.id+'/read','POST',{});
    if(session!==csrf)return;
    refreshAdminInboxCount();
    if(announcement){
     const detail=el('admin-inbox-announcement');
     detail.replaceChildren(cell('h3',title),cell('p',item.body||'通知内容暂不可用。'),button('关闭通知',()=>{
      detail.hidden=true;detail.replaceChildren();
     }));
     detail.hidden=false;detail.focus();
     return loadAdminInbox(page);
    }
    if(system)return openSystemAlert(item.targetId);
    if(item.event==='review_reopened')return openRecheck(item.kind,item.targetId);
    try{await openTask(item.kind,item.targetId);}
    catch(error){
     if(error.status!==409)throw error;
     activateWorkspace('audit-center',true);
     el('workbench-history').open=true;
     el('history-kind').value=item.kind;
     el('history-id').value=item.targetId;
     el('history-filters').requestSubmit();
    }
   }));
   if(!item.readAt)actions.append(button('标记已读',async()=>{
    await api('/admin/api/notifications/'+item.id+'/read','POST',{});
    if(session===csrf)await loadAdminInbox();
   }));
   return [title,announcement?'平台通知':system?systemJobLabel(item.job):taskNames[item.kind]||item.kind,
    shortDate(item.createdAt),stateChip(item.readAt?'已读':'未读',item.readAt?'good':'wait'),actions];
  });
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

function viewPlatformRecord(root,item,kind,refresh,selectedRecord=false){
 const session=csrf,m=item.metadata,actions=cell('div','','actions');
 root.replaceChildren(cell('h3',item.title||platformLabels[kind]),cell('p','编号 · '+item.id,'muted'));
 const facts=[
  ['办理状态',kind==='cases'?null:recordStates[item.status]||item.status],['区县',item.district],['分类编号',item.project],
  ['商家',m.merchant],['预约时间',m.requestedAt?shortDate(m.requestedAt):null],
  ['取消原因',m.cancellation==='industry_source_unavailable'?'原服务暂停':m.cancellation==='platform_canceled'?'平台核查后取消':null],
  ['处理说明',m.cancellationNote],
  ['资质状态',m.current===undefined?null:m.current?'有效':'暂停或待补核'],
  ['有效期至',m.validUntil?shortDate(m.validUntil):null],
  ['展示状态',m.public===undefined?null:m.public?'可展示':'未展示'],
  ['成员授权',m.members],['待审留言',m.comments],['待处理争议',m.reports],
  ['公开审核',m.publicState===undefined?null:recordStates[m.publicState]||m.publicState]
 ].filter(([,value])=>value!==null&&value!==undefined&&value!=='');
 if(kind==='bookings'){
  const summary=cell('dl','','booking-admin-facts');
  for(const [label,value] of facts){
   const line=cell('div');line.append(cell('dt',label),cell('dd',value));summary.append(line);
  }
  root.append(summary);
 }else table(root,['项目','当前记录'],facts,row=>row);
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
 if(kind==='services'){
  if(item.status==='disabled'&&m.canAllowCorrection&&currentAdminAccount){
   actions.append(button('允许整改重提',async()=>{
    const reason=await adminPrompt('填写待整改内容及依据（8–500字），说明会发给门店负责人');
    if(!reason||csrf!==session||!actions.isConnected)return;
    const confirmed=await adminConfirm('确认恢复此原单的编辑权限？商家修改后需重新提交审核，审核通过前不会公开或接受新预约。');
    if(!confirmed||csrf!==session||!actions.isConnected)return;
    try{
     await api('/admin/api/platform/services/'+encodeURIComponent(item.id)+'/allow-correction','POST',{revision:item.revision,reason,confirmed});
     if(csrf===session&&actions.isConnected){notify('已允许整改重提并通知商家');await refresh();}
    }catch(error){
     if(error.status===409&&csrf===session&&actions.isConnected)await refresh();
     throw error;
    }
   }));
  }
  root.append(serviceReceipts(item.id,session));
 }
 if(kind==='bookings'){
  if(m.serviceId)actions.append(button('预约对应服务档案',()=>showPublicationArchive(root,m.serviceId)));
  if(m.canCancel&&currentAdminAccount)actions.append(button('核查后取消预约',async()=>{
   const reason=await adminPrompt('填写已核实的异常原因，说明将发给用户和商家（8–300字）');
   if(!reason||csrf!==session||!actions.isConnected)return;
   if(!await adminConfirm('确认取消该待确认预约、释放时段并发送站内通知？')||csrf!==session||!actions.isConnected)return;
   await api('/admin/api/platform/bookings/'+encodeURIComponent(item.id)+'/cancel','POST',{reason,confirmed:true});
   if(csrf===session&&actions.isConnected){notify('已取消预约');await refresh();}
  },true));
  root.append(bookingHistory(item.id,session));
 }
 if(kind==='cases'){
  root.append(businessCasePanel(item.id,session,refresh));
 }else if(m.caseId)actions.append(button('查看业务办理原单',()=>openReceiptRecord({type:'businesscase',id:m.caseId})));
 if(kind==='reports')actions.append(button('打开举报原单',()=>reportDirectory.open(item.id)));
 if(kind==='qualifications'&&item.source==='industrycredential')actions.append(button('核验档案',async()=>{
  activateWorkspace('workflow-console',true);await openWorkflowRecord('industrycredential',item.id);
 }));
 if(kind==='memorials'){
  const detail=cell('div');
  const read=()=>memorialDetail(detail,item.id,false,refresh);
  actions.append(button('查看提交资料与审核记录',read));
  root.append(detail);
  if(selectedRecord)queueMicrotask(()=>read().catch(error=>workspaceNotice(detail,error.message,read)));
 }
 root.append(actions);
}
function businessCasePanel(id,session,refresh){
 const block=cell('div'),path='/admin/api/business/cases/'+encodeURIComponent(id);
 let generation=0;
 async function load(){
  const run=++generation,live=()=>session===csrf&&block.isConnected&&run===generation;
  workspaceNotice(block,'正在读取办理过程…');
  try{
   const {item}=await api(path);
   if(!live())return;
   block.replaceChildren();
   renderWorkflowTask(block,'businesscase',id,item,result=>result?.saved?refresh():load());
  }catch(error){if(live())workspaceNotice(block,error.message,load);}
 }
 queueMicrotask(load);
 return block;
}

function serviceReceipts(id,session){
 const details=cell('details','','booking-admin-timeline'),output=cell('div');
 details.append(cell('summary','平台处置与商家回执'),output);
 const labels={service_platform_paused:'平台暂停展示',service_correction_allowed:'允许整改重提',
  service_published:'审核通过',service_disabled:'审核未通过',report_removed:'举报核查下架'};
 let generation=0;
 const cursors=[''];
 async function load(page){
  const query=++generation,live=()=>session===csrf&&output.isConnected&&query===generation;
  workspaceNotice(output,'正在读取服务回执…');
  try{
   const params=new URLSearchParams({limit:'20'});
   if(cursors[page-1])params.set('cursor',cursors[page-1]);
   const data=await api('/admin/api/platform/services/'+encodeURIComponent(id)+'/receipts?'+params);
   if(!live())return;
   output.replaceChildren(cell('h4','最近平台处置'));
   policyTable(output,['时间','处理结果','操作人','说明'],data.actions.map(x=>[
    shortDate(x.createdAt),labels[x.action],x.actor||'历史记录',x.notes
   ]),'暂无平台处置记录。');
   output.append(cell('h4','商家站内回执'));
   const delivery=canAdmin('system');
   const headers=['时间','通知','已读状态','说明'];
   if(delivery)headers.push('操作');
   policyTable(output,headers,data.items.map(x=>{
    const cells=[shortDate(x.createdAt),x.title,stateChip(x.readAt?'已读':'未读',x.readAt?'good':'wait'),x.body];
    if(delivery)cells.push(button('核对投递',()=>openMessageReceipt(x.id)));
    return cells;
   }),'暂无服务通知。');
   cursors[page]=data.nextCursor;
   followupPages(output,page,data.hasMore,load);
  }catch(error){if(live())workspaceNotice(output,error.message,()=>load(page));}
 }
 details.addEventListener('toggle',()=>{if(details.open)load(1);});
 return details;
}

function bookingHistory(id,session){
 const timeline=cell('details','','booking-admin-timeline'),history=cell('div');
 const labels={booking_platform_canceled:'平台取消',business_case_booking_sync:'双方业务结果同步',booking_source_unavailable:'原服务暂停'};
 timeline.append(cell('summary','预约通知与处理记录'),history);
 let generation=0;
 async function load(page){
  const version=++generation,current=()=>csrf===session&&history.isConnected&&version===generation;
  workspaceNotice(history,'正在读取预约记录…');
  try{
   const data=await api('/admin/api/platform/bookings/'+encodeURIComponent(id)+'/history?page='+page);
   if(!current())return;
   history.replaceChildren();
   function entries(title,items,render){
    if(!items.length)return;
    const list=cell('ul','','booking-history-list');
    for(const item of items){
     const row=cell('li');row.append(...render(item));list.append(row);
    }
    history.append(cell('h4',title),list);
   }
   entries('处理记录',data.actions,x=>[
    cell('strong',labels[x.action]),cell('small',shortDate(x.createdAt)+' · '+(x.actor||'系统或业务同步'),'muted'),cell('p',x.notes)
   ]);
   entries('站内回执',data.items,x=>{
    const heading=cell('div','','booking-history-heading');
    heading.append(cell('strong',x.title),stateChip(x.readAt?'已读':'未读',x.readAt?'good':'wait'));
    const blocks=[heading,cell('small',shortDate(x.createdAt)+' · '+(x.audience==='customer'?'预约人':'商家'),'muted'),cell('p',x.body)];
    if(canAdmin('system'))blocks.push(button('核对投递',()=>openMessageReceipt(x.id)));
    return blocks;
   });
   if(!data.items.length)history.append(cell('p','此预约尚无保留的通知记录。','muted'));
   followupPages(history,page,data.hasMore,load);
  }catch(error){if(current())workspaceNotice(history,error.message,()=>load(page));}
 }
 timeline.addEventListener('toggle',()=>{if(timeline.open)load(1);});
 return timeline;
}

function showPlatformRecords(root,kind,userId='',selection={}){
 const session=csrf,path='/admin/api/platform/records/'+kind;
 const form=cell('form','','task-filters'),output=cell('div','','master-list'),detail=cell('aside','','directory-detail records-detail detail-pane');
 const layout=cell('div','','master-detail');
 detail.setAttribute('aria-label','业务详情');
 const qField=accountField(form,'搜索',cell('input'));qField.type='search';qField.placeholder=['bookings','services','cases'].includes(kind)?'业务名称、商家名或完整编号':'名称或完整编号';qField.maxLength=80;qField.value=selection.q||'';
 const state=accountField(form,'状态',cell('select'));
 state.append(new Option('全部状态',''));
 for(const key of statuses[kind])state.append(new Option(recordStates[key],key));
 const hasClassification=['information','community','services','cases','qualifications'].includes(kind);
 let project;
 if(hasClassification){
  project=accountField(form,'分类编号',cell('input'));project.maxLength=16;project.placeholder='全部分类';project.value=selection.project||'';
 }
 if(!userId&&['information','community','merchants','services','bookings','cases'].includes(kind)){
  const district=accountField(form,'服务地区',cell('input'));
  district.name='record-district';district.setAttribute('list','admin-districts');district.maxLength=40;district.placeholder='全部地区';
 }
 const submit=cell('button','查询');submit.type='submit';
 const clear=cell('button','重置','secondary');clear.type='reset';form.append(submit,clear);
 const tabs=cell('div','','workspace-tabs records-views'),tabOptions=kind==='community'?
  [['全部社区',''],['社区互助','C08G01S03'],['社区公告','C08G02S01'],['邻里社群','C08G02S05'],['生活经验分享','C08G03S04']]:
  kind==='bookings'?[['全部预约',''],['待确认','pending_confirm'],['已确认','confirmed'],['已完成','completed'],['已取消','cancelled']]:[];
 const tabField=kind==='community'?project:state;
 if(!userId)for(const [label,value] of tabOptions){
  const tab=button(label,()=>{tabField.value=value;return load(1);});
  tab.dataset.filter=value;tabs.append(tab);
 }
 layout.append(output,detail);
 const headings={information:'信息列表',community:'社区内容列表',merchants:'认证门店列表',
  services:'服务项目列表',bookings:'预约记录列表',cases:'办理记录列表',memorials:'纪念馆列表'};
 if(userId)root.replaceChildren(form,layout);
 else {
  const card=panel(headings[kind]||platformLabels[kind]);
  card.classList.add('record-workspace');card.append(form,layout);root.replaceChildren(card);
 }
 if(tabs.children.length)form.before(tabs);
 let generation=0;
 async function load(page,focusId=null){
  const version=++generation,live=()=>csrf===session&&root.isConnected&&version===generation;
  const selected=kind==='community'?tabField?.value.trim().toUpperCase():tabField?.value;
  for(const control of tabs.children)control.setAttribute('aria-pressed',String(control.dataset.filter===selected));
  const params=new URLSearchParams({q:qField.value.trim(),status:state.value,page});
  if(project?.value.trim())params.set('project',project.value.trim().toUpperCase());
  const district=form.elements.namedItem('record-district')?.value.trim();
  if(district)params.set('district',district);
  if(userId)params.set('userId',userId);
  detail.replaceChildren();workspaceNotice(output,'正在查询…');
  try{
   const data=await api(path+'?'+params);
   if(!live())return;
   if(page>1&&!data.items.length)return load(page-1);
   output.replaceChildren();
   function openRecord(item,selectedRecord=false){
    viewPlatformRecord(detail,item,kind,()=>load(page,['cases','memorials'].includes(kind)?item.id:null),selectedRecord);
    detail.prepend(button('关闭详情',()=>detail.replaceChildren()));
    if(window.innerWidth<1200)detail.scrollIntoView({block:'nearest'});
   }
   table(output,['名称','编号','区县 / 分类','状态','创建时间','操作'],data.items,x=>[
    x.title||platformLabels[kind],shortId(x.id),[x.district,x.project].filter(Boolean).join(' · '),
    x.metadata.expired&&x.status==='published'?stateChip('已到期','wait'):recordChip(x.status),
    shortDate(x.createdAt),button('详情',()=>openRecord(x))
   ]);
   if(focusId||selection.openId){
    const item=data.items.find(record=>record.id===(focusId||selection.openId));
    if(item)openRecord(item,true);
    selection.openId=null;
   }
   if(!data.items.length)output.append(cell('p','暂无符合条件的'+platformLabels[kind]+'。','muted'));
   followupPages(output,page,data.hasMore,load);
  }catch(error){if(live())workspaceNotice(output,error.message,()=>load(page));}
 }
 form.addEventListener('submit',event=>{event.preventDefault();load(1);});
 form.addEventListener('reset',()=>queueMicrotask(()=>load(1)));
 return load(1);
}

const recordSeries=[
 ['发布信息','publications','blue'],['商家申请','applications','violet'],
 ['新增服务','services','green'],['新建预约','bookings','amber']
];
function summaryGrid(items,draws,extra=''){
 const grid=cell('section','','dashboard-metrics'+(extra?' '+extra:''));
 for(const item of items)grid.append(dashboardMetric(item,draws));
 return grid;
}
function workspaceLinkVisible(key){
 return Boolean(document.querySelector('[data-workspace-link="'+key+'"]:not([hidden])'));
}
function permittedDestination(label,key){
 if(workspaceLinkVisible(key))return destination(label,key);
}
function overviewReview(tasks){
 const review=panel('业务待办',permittedDestination('查看全部','audit-center'));
 review.classList.add('dashboard-review');
 if(!tasks){review.append(cell('p','暂时无法读取当前待办。','muted'));return review;}
 const groups=[
  ['发布与内容',['publication','industry','homecontent','service']],
  ['商家及资质',['merchant','qualification','industrycredential']],
  ['公益申请',['charityrequest','charityparticipation']],
  ['纪念馆审核',['memorialauth','memorialhall','memorialpublic','memorialcomment']],
  ['举报与申诉',['report','industryreport','memorialreport','homereport','appeal','rewardappeal']]
 ];
 const totals=groups.map(([label,kinds])=>[label,kinds.filter(kind=>canAdmin(taskPermissionFor(kind)))])
  .filter(([,kinds])=>kinds.length).map(([label,kinds])=>[label,kinds.reduce((sum,kind)=>sum+(tasks.counts[kind]||0),0)]);
 totals.push(['全部待处理',tasks.summary.count],['高风险',tasks.summary.high]);
 listCounts(review,totals);
 return review;
}
function overviewHealth(data,draws,link=true){
 const health=panel('系统运行概况',link?permittedDestination('查看系统状态','system-status'):null);
 if(!data){health.append(cell('p',canAdmin('system')?'系统状态暂时无法读取。':'当前账号可查看已授权业务。','muted'));return health;}
 const runtime=data.runtime||{},traffic=data.traffic?.items||[];
 const calls=traffic.reduce((sum,item)=>sum+item.requests,0);
 const successes=traffic.reduce((sum,item)=>sum+item.successful,0);
 const mean=traffic.reduce((sum,item)=>sum+item.averageMs*item.requests,0);
 const metrics=[
  {label:'API 服务',value:'已响应',icon:'dashboard',tone:'violet'},
  {label:'请求成功率',value:calls?(100*successes/calls).toFixed(1)+'%':null,icon:'check',tone:'blue'},
  {label:'平均响应时间',value:calls?Math.round(mean/calls)+' ms':null,icon:'chart',tone:'amber'},
  {label:'数据库',value:data.database==='ready'?'就绪':'待核对',icon:'layers',tone:'green'}
 ];
 health.append(summaryGrid(metrics,draws,'health-metrics'),cell('p','近 '+(data.traffic?.minutes||15)+' 分钟 · '+calls+' 次观测请求','muted'));
 resourceGauges(health,[
  ['CPU 使用率',runtime.cpuPercent,'blue'],['内存使用率',runtime.memoryPercent,'green'],
  ['数据盘使用率',data.infrastructure?.diskPercent??runtime.storage?.filesystemPercent,'amber']
 ],draws);
 const provider=key=>data.integrations[key]?'已配置':'未配置';
 const providers=cell('p','微信登录 · '+provider('wechat')+'　短信 · '+provider('sms')+'　地图 · '+provider('map'),'muted');
 health.append(providers,cell('p','待处理系统告警 · '+(data.alertSummary?.open??'待核对'),'muted'));
 const alerts=permittedDestination('处理系统告警','system-alerts');
 if(alerts)health.append(alerts);
 return health;
}
function recentOverview(session){
 const views=[
  ['信息发布','information','information-records'],['认证门店','merchants','merchant-register'],
  ['社区','community','community-records'],['服务预约','bookings','booking-records']
 ].filter(([,kind,key])=>workspaceLinkVisible(key));
 const card=panel('最新业务动态'),tabs=cell('div','','workspace-tabs dashboard-report-tabs'),output=cell('div','','dashboard-report-table');
 card.append(tabs,output);
 if(!views.length){workspaceNotice(output,'当前账号没有可查看的业务列表。');return card;}
 let queryVersion=0;
 async function select([label,kind,key]){
  const run=++queryVersion;
  for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(tab.textContent===label));
  workspaceNotice(output,'正在读取…');
  try{
   const data=await api('/admin/api/platform/records/'+kind+'?page=1');
   if(csrf!==session||queryVersion!==run||!card.isConnected)return;
   output.replaceChildren();
   if(!data.items.length){workspaceNotice(output,'暂无'+label+'记录。');return;}
   table(output,['业务名称','地区','提交时间','状态','操作'],data.items.slice(0,5),item=>[
    item.title||label,item.district,shortDate(item.createdAt),recordChip(item.status),
    button('查看',()=>{
     platformRecordSelection={workspace:key,q:item.id};
     activateWorkspace(key,true);
    })
   ]);
  }catch(error){
   if(csrf===session&&queryVersion===run&&card.isConnected)workspaceNotice(output,error.message,()=>select([label,kind,key]));
  }
 }
 for(const view of views)tabs.append(button(view[0],()=>select(view)));
 queueMicrotask(()=>{if(card.isConnected)select(views[0]);});
 return card;
}
let overviewGeneration=0;
async function loadPlatformOverview(){
 const root=el('platform-overview'),session=csrf,version=++overviewGeneration;
 root.chartObserver?.disconnect();
 workspaceNotice(root,'正在读取平台数据…');
 const [analytics,queue,system,visits]=await Promise.allSettled([
  canAdmin('analytics')?api('/admin/api/analytics?days=30'):null,api('/admin/api/workbench?size=1'),
  canAdmin('system')?api('/admin/api/system/status'):null,
  canAdmin('analytics')?api('/admin/api/governance/visits?overview=1'):null
 ]);
 if(csrf!==session||version!==overviewGeneration)return;
 const stats=analytics.value,tasks=queue.value,systemData=system.value,draws=[];
 const header=cell('div','','dashboard-head'),welcome=cell('section','','dashboard-welcome');
 const logo=cell('img','','brand-mark');
 logo.src=platformLogoUrl();logo.alt='';
 const greeting=cell('div'),heading=cell('h2','欢迎回来，'+(currentAdminAccount?.displayName||'管理员'));
 const title=cell('p',(platformBrand?.name||'村美美')+(platformBrand?.subtitle||'综合管理平台'));
 title.dataset.brandHeading='';
 greeting.append(heading,title);welcome.append(logo,greeting);
 const date=cell('section','','card dashboard-date');
 date.append(cell('strong',dashboardDay.format(new Date())),
  stateChip(systemData?.alertSummary?.open?'有待处理告警':systemData?.database==='ready'?'API 与数据库已响应':'系统状态待确认',systemData?.alertSummary?.open?'wait':systemData?.database==='ready'?'good':'info'),
  cell('span',systemData?(systemData.environment==='production'?'生产环境':'本地联调')+' · '+(systemData.releaseId||systemData.version):'北京时间','muted'));
 header.append(welcome,date);
 const values=[
  ['平台注册用户',stats?.registeredUsers,'trust-users','person','blue','近14日新增在用','users'],
  ['有效商家',stats?.verifiedMerchants,'merchant-intake','store','violet','近14日入驻申请','applications'],
  ['有效发布信息',stats?.publishedPublications,'information-records','layers','green','近14日新增','publications'],
  ['公益项目',stats?.charity?.projects,'charity-console','heart','rose','项目记录'],
  ['已提交纪念馆',stats?.memorial?.submitted,'memorial-register','lock','amber','已提交记录'],
  ['待处理事项',tasks?.summary.count,'audit-center','shield','amber','当前队列']
 ];
 const metrics=values.filter(([,value,target])=>value!=null||workspaceLinkVisible(target)).map(([label,value,target,icon,tone,note,series])=>({
  label,value,icon,tone,note,daily:series&&stats?stats.daily.map(day=>day[series]):[],
  action:workspaceLinkVisible(target)?()=>activateWorkspace(target,true):undefined
 }));
 const middle=cell('div','','dashboard-middle'),lower=cell('div','','dashboard-lower');
 const tones=['blue','violet','green','amber','rose','sky'];
 const distribution=Object.entries(catalogNames).map(([key,name],index)=>[name,stats?.catalogBreakdown?.[key],tones[index]]);
 middle.append(trendPanel('平台业务趋势（近30天）',stats?.daily,recordSeries,draws),
  donutPanel('业务分类分布',distribution,draws),overviewReview(tasks));
 lower.append(recentOverview(session),overviewHealth(systemData,draws));
 const extras=cell('section','','card dashboard-extra');
 for(const [label,value,key] of [
  ['近30日预约',stats?.bookings,'booking-records'],['近7日页面访问',visits.value?.pv,'governance-visits'],
  ['近7日独立访客',visits.value?.uv,'governance-visits'],['地图点位',null,'map-directory']
 ]){
  const control=permittedDestination(label+(value==null?'':' · '+dashboardNumber.format(value)),key);
  if(control)extras.append(control);
 }
 root.replaceChildren(header,summaryGrid(metrics,draws,'platform-metrics'),middle,lower);
 if(extras.children.length)root.append(extras);
 if(analytics.status==='rejected')root.append(cell('p','平台统计读取失败。','muted'),button('重试',loadPlatformOverview));
 mountDashboardCharts(root,draws);
}
const chartColors={violet:'#7650e4',blue:'#3e7aeb',green:'#29a675',amber:'#dc942d',rose:'#d85c98',sky:'#5cbad9',gray:'#8a89a5',red:'#cc5571'};
const catalogNames={information:'信息展示',services:'服务业务',employment:'就业招聘',property:'房屋业务',events:'活动组织',goods:'闲置交易'};
const dashboardNumber=new Intl.NumberFormat('zh-CN');
const dashboardDay=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short'});
function stateChip(label,state=''){
 const output=cell('span',label,'state-chip');
 output.dataset.state=state;
 return output;
}
function recordChip(status,label=recordStates[status]||status){
 const tone=['active','approved','verified','published','completed','resolved','paid'].includes(status)?'good':
  ['pending','in_review','requested','submitted','pending_confirm','disputed'].includes(status)?'wait':
  ['closed','rejected','revoked','suspended','cancelled','disabled','blocked'].includes(status)?'bad':'info';
 return stateChip(label,tone);
}
function chartIcon(name,wrap='metric-icon'){
 const tile=cell('span','',wrap),icon=cell('span','','nav-icon');
 tile.setAttribute('aria-hidden','true');
 icon.dataset.icon=name;tile.append(icon);
 return tile;
}
function panel(title,action){
 const card=cell('section','','card'),header=cell('header','','dash-card-head');
 header.append(cell('h2',title));
 if(action)header.append(action);
 card.append(header);
 return card;
}
function chartCanvas(label,className){
 const canvas=cell('canvas','',className);
 canvas.setAttribute('role','img');canvas.setAttribute('aria-label',label);
 return canvas;
}
function paintCanvas(canvas,height=canvas.clientHeight){
 if(!canvas.getContext||canvas.clientWidth===0)return null;
 const width=canvas.clientWidth,scale=Math.min(window.devicePixelRatio||1,2);
 height=Math.max(1,height||1);
 canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
 const ctx=canvas.getContext('2d');
 if(!ctx)return null;
 ctx.scale(scale,scale);
 return {ctx,width,height};
}
function mountDashboardCharts(root,draws){
 root.chartObserver?.disconnect();
 draws.forEach(draw=>draw());
 if(typeof ResizeObserver==='function'){
  root.chartObserver=new ResizeObserver(()=>{if(root.isConnected)draws.forEach(draw=>draw());});
  root.chartObserver.observe(root);
 }
}
function drawSparkline(canvas,values,color){
 const dimensions=paintCanvas(canvas);
 if(!dimensions||values.length<2)return;
 const {ctx,width,height}=dimensions,max=Math.max(...values,1);
 const x=index=>index*width/(values.length-1),y=value=>height-2-(height-5)*value/max;
 ctx.beginPath();
 values.forEach((value,i)=>i?ctx.lineTo(x(i),y(value)):ctx.moveTo(x(i),y(value)));
 ctx.lineTo(width,height);ctx.lineTo(0,height);ctx.closePath();
 ctx.fillStyle=color+'20';ctx.fill();
 ctx.beginPath();
 values.forEach((value,i)=>i?ctx.lineTo(x(i),y(value)):ctx.moveTo(x(i),y(value)));
 ctx.strokeStyle=color;ctx.lineWidth=1.6;ctx.stroke();
}
function dashboardMetric({label,value,icon,tone='violet',daily=[],action,note},draws){
 const metric=action?button('',action):cell('div');
 metric.className='dashboard-metric';metric.dataset.tone=tone;
 metric.append(chartIcon(icon),cell('span',label,'metric-label'),
  cell('strong',typeof value==='number'?dashboardNumber.format(value):value??'—','value'));
 if(note)metric.append(cell('span',note,'metric-note'));
 if(daily.length>1){
  const numbers=daily.slice(-14),canvas=chartCanvas(label+'最近各日 '+numbers.join('、'),'metric-spark');
  metric.append(canvas);draws.push(()=>drawSparkline(canvas,numbers,chartColors[tone]));
 }
 return metric;
}
function trendPanel(title,daily,series,draws,{detail=true}={}){
 const body=panel(title);
 const legend=cell('p','','platform-legend');
 for(const [label,,color] of series){
  const entry=cell('span',label,'chart-label');entry.dataset.color=color;legend.append(entry);
 }
 if(!daily?.length){body.append(cell('p','暂无可统计记录','muted'));return body;}
 const chart=chartCanvas(title+'，可展开每日明细','platform-trend');
 const tooltip=cell('p','','chart-tooltip');
 const update=index=>{
  const day=daily[index];
  tooltip.textContent=day?[(day.date||day.day),...series.map(([label,key])=>label+' '+(day[key]??'—'))].join('　'):'';
 };
 chart.addEventListener('pointermove',event=>{
  const bounds=chart.getBoundingClientRect();
  update(Math.max(0,Math.min(daily.length-1,Math.round((event.clientX-bounds.left-32)*(daily.length-1)/Math.max(1,bounds.width-48)))));
 });
 chart.addEventListener('pointerleave',()=>update(daily.length-1));
 update(daily.length-1);
 body.append(legend,chart,tooltip);
 if(detail){
  const records=cell('details','','chart-disclosure');records.append(cell('summary','查看每日明细'));
  table(records,['日期',...series.map(x=>x[0])],daily,row=>[row.date||row.day,...series.map(([,key])=>row[key])]);
  body.append(records);
 }
 draws.push(()=>drawPlatformTrend(chart,daily,series));
 return body;
}
function donutPanel(title,rows,draws){
 const data=rows.filter(([,value])=>Number.isFinite(value)&&value>0),total=data.reduce((sum,[,value])=>sum+value,0);
 const body=panel(title);
 if(!total){body.append(cell('p','暂无可统计记录','muted'));return body;}
 const layout=cell('div','','donut-layout'),legend=cell('ul','','donut-legend');
 const chart=chartCanvas(title+'，合计 '+total,'donut-chart');
 for(const [label,value,color] of data){
  const row=cell('li'),name=cell('span',label,'chart-label');name.dataset.color=color;
  row.append(name,cell('strong',(100*value/total).toFixed(1)+'%'));legend.append(row);
 }
 layout.append(chart,legend);body.append(layout);
 draws.push(()=>{
  const dimensions=paintCanvas(chart,chart.clientWidth);
  if(!dimensions)return;
  const {ctx,width}=dimensions,mid=width/2,radius=width*.38;
  ctx.lineWidth=width*.15;
  let start=-Math.PI/2;
  for(const [,value,color] of data){
   const end=start+value/total*2*Math.PI;
   ctx.strokeStyle=chartColors[color];ctx.beginPath();ctx.arc(mid,mid,radius,start,end);ctx.stroke();start=end;
  }
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#30244d';
  ctx.font='700 '+Math.round(width*.16)+'px system-ui';ctx.fillText(dashboardNumber.format(total),mid,mid-6);
  ctx.fillStyle='#615776';ctx.font='11px system-ui';ctx.fillText('合计',mid,mid+13);
 });
 return body;
}
function listCounts(root,items){
 const list=cell('ul','','dashboard-counts');
 for(const [name,value] of items){
  const row=cell('li');row.append(cell('span',name),cell('strong',value==null?'—':typeof value==='number'?dashboardNumber.format(value):value));list.append(row);
 }
 root.append(list);
}
function resourceGauges(root,metrics,draws){
 const list=cell('div','','resource-gauges');
 for(const [label,value,color] of metrics){
  const figure=cell('figure','','resource-gauge'),chart=chartCanvas(label+' '+(value==null?'待采集':value+'%'),'');
  figure.append(chart,cell('figcaption',label));list.append(figure);
  draws.push(()=>{
   const dimensions=paintCanvas(chart);
   if(!dimensions)return;
   const {ctx,width,height}=dimensions,center=width/2,radius=Math.min(width*.42,height-9);
   function arc(amount,ink){
    ctx.beginPath();ctx.strokeStyle=ink;ctx.lineWidth=6;ctx.lineCap='round';
    ctx.arc(center,height-5,radius,Math.PI,Math.PI*(1+amount));ctx.stroke();
   }
   arc(1,'#ebe8f5');
   if(value>0)arc(Math.min(100,value)/100,chartColors[color]);
   ctx.font='650 15px system-ui';ctx.fillStyle='#30244c';ctx.textAlign='center';
   ctx.fillText(value==null?'待采集':value+'%',center,height-7);
  });
 }
 root.append(list);
}
function drawPlatformTrend(canvas,rows,series){
 const dimensions=paintCanvas(canvas);
 if(!dimensions||!rows.length)return;
 const {ctx,width,height}=dimensions,top=10,bottom=height-20,left=32,right=width-16;
 const step=Math.ceil(Math.max(4,...rows.flatMap(row=>series.map(([,key])=>Number(row[key])||0)))/4);
 const x=index=>left+(right-left)*(rows.length>1?index/(rows.length-1):.5);
 const y=value=>bottom-(bottom-top)*(value||0)/(step*4);
 ctx.font='10px system-ui';ctx.textBaseline='middle';ctx.textAlign='right';
 for(let tick=0;tick<=4;tick++){
  const line=y(tick*step);
  ctx.strokeStyle='#ece9f4';ctx.beginPath();ctx.moveTo(left,line);ctx.lineTo(right,line);ctx.stroke();
  ctx.fillStyle='#726987';ctx.fillText(tick*step,left-5,line);
 }
 ctx.textAlign='center';
 const interval=Math.max(1,Math.ceil(rows.length/Math.max(3,width/65)));
 rows.forEach((row,i)=>{if(i%interval===0||i===rows.length-1&&(i%interval)*((right-left)/Math.max(rows.length-1,1))>35)ctx.fillText((row.date||row.day).slice(5),x(i),bottom+12);});
 for(const [,key,tone] of series){
  const color=chartColors[tone]||tone,points=rows.map((row,i)=>[x(i),y(row[key])]);
  const stroke=()=>{
   ctx.beginPath();ctx.moveTo(...points[0]);points.slice(1).forEach(point=>ctx.lineTo(...point));
  };
  stroke();ctx.lineTo(points.at(-1)[0],bottom);ctx.lineTo(points[0][0],bottom);ctx.closePath();
  const wash=ctx.createLinearGradient(0,top,0,bottom);
  wash.addColorStop(0,color+'29');wash.addColorStop(1,color+'04');ctx.fillStyle=wash;ctx.fill();
  stroke();ctx.strokeStyle=color;ctx.lineWidth=1.9;ctx.stroke();
  ctx.fillStyle=color;
  for(const point of points){ctx.beginPath();ctx.arc(...point,rows.length>31?1.15:2.15,0,2*Math.PI);ctx.fill();}
 }
}
const workspaceDesigns={
 users:{title:'用户管理',description:'用户档案、手机号与账号状态',icon:'person',main:'trust-users'},
 merchants:{title:'商家管理',description:'入驻申请、认证门店与资质核验',icon:'store',main:'merchant-intake'},
 content:{title:'信息管理',description:'发布档案与分类管理',icon:'layers',main:'information-records'},
 community:{title:'社区管理',description:'社区互助、邻里社群与生活经验',icon:'person',main:'community-records'},
 services:{title:'服务管理',description:'服务项目、预约与业务办理',icon:'check',main:'booking-records'},
 charity:{title:'爱心传递',description:'公益项目、求助申请与凭证公示',icon:'heart',main:'charity-console'},
 memorial:{title:'悼念专区',description:'纪念馆、公开审核与隐私异议',icon:'lock',main:'memorial-register'},
 places:{title:'地图管理',description:'公开点位核验与服务区域',icon:'pin',main:'map-directory'},
 business:{title:'运营管理',description:'品牌、首页内容与平台规则',icon:'layers',main:'home-console'},
 review:{title:'审核管理',description:'业务待办、材料查验与审核记录',icon:'shield',main:'audit-center'},
 messages:{title:'消息管理',description:'管理员通知、站内消息与微信订阅',icon:'layers',main:'admin-inbox'},
 governance:{title:'举报管理',description:'举报受理、处置答复与申诉',icon:'flag',main:'report-directory'},
 analytics:{title:'数据统计',description:'多维统计、业务趋势与报表输出',icon:'chart',main:'data-center'},
 system:{title:'系统管理',description:'管理员、操作审计与安全告警',icon:'settings',main:'admin-accounts'}
};
const workspaceMetrics={
 users:[
  ['注册账号',['users'],'person','blue'],['已验证手机号',['phone'],'check','green'],
  ['当前在用',['users',['active']],'person','violet'],
  ['风险标记账号',['risk'],'shield','red','operations'],['待办理注销',['closure',['pending','reviewing']],'lock','amber','privacy']
 ],
 merchants:[
  ['入驻申请',['intake'],'store','blue'],['待初审',['intake',['pending']],'layers','violet'],
  ['有效商家',['merchants',['current']],'check','green'],['到期或待补录资质',['renewals'],'flag','amber','qualification']
 ],
 content:[
  ['待审核',['information',['pending','pending_review']],'layers','violet'],
  ['已发布状态',['information',['published']],'check','green'],
  ['今日新增',['information',null,'today'],'layers','blue'],['已关闭',['information',['closed','removed']],'flag','amber']
 ],
 community:[
  ['社区内容',['community'],'layers','violet'],['已发布状态',['community',['published']],'check','green'],
  ['待审核',['community',['pending','pending_review']],'shield','amber'],['今日新增',['community',null,'today'],'chart','blue']
 ],
 services:[
  ['预约记录',['bookings'],'layers','violet'],['待确认预约',['bookings',['pending_confirm']],'person','amber'],
  ['已确认预约',['bookings',['confirmed']],'check','blue'],['累计完成预约',['bookings',['completed']],'check','green']
 ],
 charity:[
  ['公益项目',['projects'],'heart','violet'],['援助申请',['aid'],'person','amber'],
  ['参与记录',['participation'],'person','blue'],['本月已核捐助凭证',['donations'],'check','rose']
 ],
 memorial:[
  ['已提交纪念馆',['halls'],'lock','violet'],['待审内容',['halls',['pending_review']],'shield','amber'],
  ['近7日新建',['halls',null,'week'],'layers','green'],['符合公开条件',['public'],'check','blue']
 ],
 business:[
  ['首页轮播',['banner'],'image','violet'],['同城资讯',['news'],'layers','blue'],
  ['推广轮播',['ad'],'store','amber'],['排期未开始',['scheduled'],'chart','green']
 ],
 governance:[
  ['今日举报',[['content','industry','home','memorial'],null,'today'],'flag','blue'],
  ['待核查',[['content','industry','home','memorial'],['pending']],'shield','amber'],
  ['已处理',[['content','industry','home','memorial'],['removed','resolved']],'check','green'],
  ['未采纳',[['content','industry','home','memorial'],['dismissed','rejected']],'layers','rose'],
  ['待复核申诉',['appeals',['pending']],'layers','violet']
 ]
};
let workspaceChromeVersion=0;
function workspaceOpen(label,key){
 const control=permittedDestination(label,key);
 if(!control)return null;
 control.classList.add('workspace-link-button');
 return control;
}
function renderWorkspaceChrome(group,target){
 const config=workspaceDesigns[group],root=el('workspace-hero'),indicators=el('workspace-indicators'),
  side=el('workspace-aside'),preview=el('workspace-preview'),session=csrf,version=++workspaceChromeVersion;
 for(const area of [root,indicators,side,preview]){
  area.chartObserver?.disconnect();area.replaceChildren();area.hidden=true;
 }
 const subnav=el('workspace-subnav'),body=el('workspace-canvas');
 if(['analytics','business'].includes(group)||target==='system-status')subnav.after(indicators);
 else root.after(indicators);
 body.chartObserver?.disconnect();
 body.dataset.group=group;
 delete body.dataset.main;
 if(!config)return;
 const onMain=target===config.main,tech=target==='system-status';
 body.dataset.main=String(onMain||tech);
 const title=tech?'技术运维':config.title;
 const hero=cell('section','','dashboard-welcome workspace-banner'),logo=cell('img','','brand-mark');
 logo.src=platformLogoUrl();logo.alt='';
 const copy=cell('div');copy.append(cell('h2',title),cell('p',tech?'运行监控、内部告警与备份恢复':config.description));
 hero.append(logo,copy);root.append(hero);root.hidden=false;
 const live=()=>version===workspaceChromeVersion&&csrf===session;
 if(!onMain&&!tech)return;
 function display(metrics,panels=[],draws=[]){
  if(!live())return;
  if(metrics.length){
   const grid=summaryGrid(metrics,draws,'module-metrics');grid.dataset.columns=String(metrics.length);
   indicators.replaceChildren(grid);indicators.hidden=false;
  }
  if(panels.length){side.replaceChildren(...panels);side.hidden=false;}
  mountDashboardCharts(body,draws);
 }
 function failure(error){
  if(!live())return;
  workspaceNotice(indicators,error.message,()=>renderWorkspaceChrome(group,target));
  indicators.hidden=false;
 }
 if(workspaceMetrics[group]){
  api('/admin/api/workspace/'+group).then(data=>{
   if(!live())return;
   const daily=Object.entries(data.daily).sort(([a],[b])=>a.localeCompare(b)).map(([date,d])=>({date,...d}));
   const sum=(kinds,states)=>data.counts.filter(x=>[].concat(kinds).includes(x.kind)&&(!states||states.includes(x.status)))
    .reduce((total,x)=>total+x.total,0);
   const metricList=workspaceMetrics[group].filter((row)=>!row[4]||canAdmin(row[4])).map(([label,[kind,states,period],icon,tone])=>{
    const history=daily.map(row=>[].concat(kind).reduce((total,key)=>total+(row[key]||0),0));
    const value=period==='today'?history.at(-1):period==='week'?history.slice(-7).reduce((a,b)=>a+b,0):sum(kind,states);
    const spark=states||['phone','renewals','public','scheduled','risk','donations'].includes(kind)?[]:history;
    return {label,value,icon,tone,daily:spark,note:spark.length?'折线为近14日新增':undefined};
   });
   const drawers=[],panels=[];
   const facts=(title,items,link)=>{const card=panel(title,link);listCounts(card,items);panels.push(card);};
   const trend=(title,series)=>{
    const period=daily.map(day=>({...Object.fromEntries(series.map(([,key])=>[key,0])),...day}));
    panels.push(trendPanel(title,period,series,drawers,{detail:false}));
   };
   const donut=(title,values)=>panels.push(donutPanel(title,values,drawers));
   if(group==='users'){
    if(canAdmin('operations'))facts('用户风险概览',[
     ['可疑账号',sum('risk',['suspicious'])],['严重风险',sum('risk',['severe'])],
     ['受限账号',sum('users',['blocked'])],['已注销账号',sum('users',['closed'])]
    ],workspaceOpen('风险复核','trust-risks'));
    trend('新增注册（近30日）',[['注册账号','users','blue']]);
   }
   if(group==='merchants'){
    facts('入驻办理分布',[
     ['核验中',sum('intake',['in_review'])],['待补材料',sum('intake',['needs_documents'])],
     ['通过',sum('intake',['approved'])],['未通过',sum('intake',['rejected'])]
    ],workspaceOpen('资质核验','trust-qualifications'));
    trend('入驻申请趋势（近30日）',[['入驻申请','intake','violet']]);
   }
   if(group==='content'){
    const colors=['blue','violet','green','amber','rose','sky'];
    const shares=Object.entries(catalogNames).map(([key,label],index)=>[label,data.catalogBreakdown?.[key],colors[index]]);
    donut('分类概览',shares);
    facts('发布状态',[
     ['草稿',sum('information',['draft'])],['审核退回',sum('information',['rejected'])],
     ['已发布状态',sum('information',['published'])],['关闭或下架',sum('information',['closed','removed'])]
    ],workspaceOpen('分类管理','classification'));
    trend('信息发布新增（近30日）',[['新增记录','information','blue']]);
   }
   if(group==='community'){
    trend('社区内容新增（近30日）',[['社区内容','community','blue']]);
    facts('内容治理',[
     ['待审核',sum('community',['pending','pending_review'])],['已退回',sum('community',['rejected'])],
     ['已关闭',sum('community',['closed','removed'])]
    ],workspaceOpen('查看审核','audit-center'));
   }
   if(group==='services'){
    const outcomes=['completed','cancelled','expired','declined'];
    const total=sum('bookings',outcomes),completed=sum('bookings',['completed']);
    facts('预约履约概况',[
     ['已结束预约',total],['预约完成率',total?(100*completed/total).toFixed(1)+'%':null],
     ['已取消',sum('bookings',['cancelled'])],['已过期',sum('bookings',['expired'])],['争议办理',sum('cases',['disputed'])]
    ],workspaceOpen('业务办理','case-records'));
    trend('预约新增（近30日）',[['新建预约','bookings','violet']]);
   }
   if(group==='charity'){
    trend('公益项目与援助（近30日）',[['公益项目','projects','blue'],['援助申请','aid','violet']]);
    const categories=data.counts.filter(item=>item.kind==='projectCategory').sort((a,b)=>b.total-a.total);
    const colors=['blue','violet','green','rose','amber','sky'];
    donut('项目分类',categories.map((item,index)=>[charityAid[item.status]||'未分类',item.total,colors[index%colors.length]]));

    facts('待办与监督',[
     ['援助待初办',sum('aid',['submitted'])],['待核验参与记录',sum('participation',['submitted','accepted'])],
     ['待处理监督',sum('oversight',['submitted','referred'])]
    ],workspaceOpen('查看审核','audit-center'));
   }
   if(group==='memorial'){
    facts('隐私与异议',[
     ['待处理争议',sum('disputes',['pending'])],['已处理争议',sum('disputes',['resolved','rejected'])],
     ['待审核留言',sum('comments',['pending'])]
    ],workspaceOpen('留言审核','memorial-comments'));
    trend('纪念业务新增（近30日）',[['纪念馆','halls','violet'],['异议','disputes','rose']]);
   }
   if(group==='business'){
    facts('发布计划',[
     ['已排期轮播',sum('scheduled',['banner'])],['已排期资讯',sum('scheduled',['news'])],
     ['已排期推广',sum('scheduled',['ad'])],['待办理纠错',sum('corrections',['pending'])]
    ],workspaceOpen('平台配置','platform-settings'));
   }
   if(group==='governance'){
    donut('举报来源分布',[
     ['信息、服务与会话',sum('content'),'blue'],['行业项目',sum('industry'),'violet'],
     ['同城资讯',sum('home'),'amber'],['纪念馆',sum('memorial'),'rose']
    ]);
    const sources=['content','industry','home','memorial'],total=sum(sources),pending=sum(sources,['pending']);
    facts('处理概况',[
     ['累计收到',total],['待核查',pending],['已给出处理结果',total-pending],
     ['处置结果覆盖率',total?(100*(total-pending)/total).toFixed(1)+'%':null]
    ],workspaceOpen('风险管理','trust-risks'));
   }
   display(metricList,panels,drawers);
  }).catch(failure);
  return;
 }
 if(group==='places'){
  api('/admin/api/map-locations/overview').then(data=>{
   if(!live())return;
   const draws=[],place=panel('公开点位坐标');
   place.append(cell('p',data.points.length?'已核验点位 · 展示 '+data.points.length+' / '+data.visible:'暂无符合公开条件的点位','muted'));
   if(data.points.length)drawMapPoints(place,data.points,draws);
   preview.replaceChildren(place);preview.hidden=false;
   display([
    {label:'已登记点位',value:data.total,icon:'pin',tone:'blue'},
    {label:'待登记业务',value:data.awaiting,icon:'layers',tone:'violet'},
    {label:'当前公开点位',value:data.visible,icon:'check',tone:'green'},
    {label:'原内容不可展示',value:data.detached,icon:'flag',tone:'red'}
   ],[donutPanel('公开点位分类',[
    ['认证门店',data.kinds.merchant,'violet'],['预约服务',data.kinds.service,'blue']
   ],draws)],draws);
  }).catch(failure);
  return;
 }
 if(group==='messages'){
  if(!canAdmin('system'))return;
  api('/admin/api/platform/messages').then(data=>{
   if(!live())return;
   const draws=[],sum=key=>data.items.reduce((total,item)=>total+item[key],0);
   const sms=data.sms.reduce((total,item)=>total+item.total,0),checks=panel('消息渠道配置',workspaceOpen('投递与统计','message-overview'));
   listCounts(checks,[['站内通知','后台可查询'],['微信订阅',data.integrations.wechat?'已配置':'未配置'],
    ['阿里云短信',data.integrations.sms?'已配置':'未配置']]);
   display([
    {label:'30日站内记录',value:sum('inbox'),icon:'layers',tone:'blue'},
    {label:'站内已读',value:sum('read'),icon:'check',tone:'green'},
    {label:'微信接口接受',value:sum('sent'),icon:'check',tone:'violet'},
    {label:'微信接口拒绝',value:sum('rejected'),icon:'flag',tone:'red'},
    {label:'微信发送中或未知',value:sum('pending'),icon:'shield',tone:'amber'},
    {label:'30日短信验证记录',value:sms,icon:'lock',tone:'blue'}
   ],[donutPanel('微信投递状态',[['接口接受',sum('sent'),'green'],['接口拒绝',sum('rejected'),'rose'],['发送中或未知',sum('pending'),'amber']],draws),checks],draws);
  }).catch(failure);
  return;
 }
 if(group==='system'&&onMain&&currentAdminAccount&&canRole('superadmin')){
  api('/admin/api/accounts').then(({items})=>{
   if(!live())return;
   const draws=[],roles=Object.keys(adminRoleLabels).map((role,index)=>[
    adminRoleLabels[role],items.filter(x=>x.role===role).length,['violet','blue','green'][index]
   ]);
   const audit=panel('审计与运维入口'),links=cell('div','','actions');
   for(const [label,key] of [['查看操作日志','system-audit'],['技术运维','system-status'],['处理系统告警','system-alerts']]){
    const link=workspaceOpen(label,key);if(link)links.append(link);
   }
   audit.append(links);
   display([
    {label:'管理员账号',value:items.length,icon:'person',tone:'blue'},
    {label:'已启用账号',value:items.filter(x=>x.active).length,icon:'check',tone:'green'},
    {label:'角色类型',value:roles.length,icon:'layers',tone:'violet'},
    {label:'已停用账号',value:items.filter(x=>!x.active).length,icon:'lock',tone:'amber'}
   ],[donutPanel('已分配角色',roles,draws),audit],draws);
  }).catch(failure);
  return;
 }
 if(group==='review'){
  api('/admin/api/workbench?size=1').then(data=>{
   if(!live())return;
   const draws=[],sources=Object.entries(data.counts).filter(([,count])=>count>0)
    .sort((a,b)=>b[1]-a[1]);
   const colors=['violet','blue','green','rose','amber','sky'];
   const listed=sources.slice(0,5).map(([kind,count],index)=>[taskNames[kind]||kind,count,colors[index]]);
   if(sources.length>5)listed.push(['其他',sources.slice(5).reduce((total,[,count])=>total+count,0),colors[5]]);
   const status=panel('审核队列状态',workspaceOpen('查看复核','review-rechecks'));
   listCounts(status,[['全部待办',data.summary.count],['高风险',data.summary.high],['逾期',data.summary.overdue],['举报类待办',data.summary.reports]]);
   const metrics=[
    {label:'当前待办',value:data.summary.count,icon:'layers',tone:'violet',action:()=>selectQueueView('','',true)},
    {label:'高风险',value:data.summary.high,icon:'shield',tone:'red',action:()=>selectQueueView('high','',true)},
    {label:'已逾期',value:data.summary.overdue,icon:'flag',tone:'amber',action:()=>selectQueueView('overdue','',true)},
    {label:'待处理举报',value:data.summary.reports,icon:'flag',tone:'blue',action:()=>selectQueueView('reports','',true)}
   ];
   display(metrics,[donutPanel('待办来源构成',listed,draws),status],draws);
   el('stats').hidden=true;
  }).catch(failure);
 }
}
function drawMapPoints(root,points,draws){
 const chart=chartCanvas('公开点位分布，蓝色为预约服务，紫色为认证门店','workspace-coordinate-view');
 const ctxText=cell('p','紫色 认证门店　 蓝色 预约服务','muted');
 root.append(chart,ctxText);
 const selector=cell('select');
 selector.setAttribute('aria-label','选择坐标点位');
 selector.append(new Option('选择点位查看详情',''));
 for(const point of points)selector.append(new Option(point.title||'已核验点位',point.id));
 selector.addEventListener('change',()=>{if(selector.value)mapDirectory.open(selector.value).catch(error=>notify(error.message));});
 root.append(selector);
 draws.push(()=>{
  const dimensions=paintCanvas(chart);
  if(!dimensions)return;
  const {ctx,width,height}=dimensions,padding=23;
  const bounds=key=>{
   const values=points.map(item=>item[key]),min=Math.min(...values),max=Math.max(...values),margin=Math.max((max-min)*.08,.001);
   return [min-margin,max+margin];
  };
  const [west,east]=bounds('longitude'),[south,north]=bounds('latitude');
  const x=n=>padding+(width-padding*2)*(n-west)/(east-west);
  const y=n=>height-padding-(height-padding*2)*(n-south)/(north-south);
  ctx.fillStyle='#f1f6ef';ctx.fillRect(0,0,width,height);
  ctx.strokeStyle='#d6e3d9';ctx.lineWidth=1;
  for(let index=1;index<5;index++){
   const dx=width*index/5,dy=height*index/5;
   ctx.beginPath();ctx.moveTo(dx,0);ctx.lineTo(dx,height);ctx.moveTo(0,dy);ctx.lineTo(width,dy);ctx.stroke();
  }
  for(const point of points){
   ctx.beginPath();ctx.fillStyle=point.kind==='merchant'?chartColors.violet:chartColors.blue;
   ctx.arc(x(point.longitude),y(point.latitude),5,0,Math.PI*2);ctx.fill();
   ctx.lineWidth=1.4;ctx.strokeStyle='#fff';ctx.stroke();
  }
  ctx.fillStyle='#555273';ctx.font='11px system-ui';ctx.fillText('↑ 北',10,17);
 });
}
const receiptSources={
 announcement:'平台通知',booking:'预约人回执','merchant-booking-record':'门店预约回执','merchant-booking':'门店预约动态',
 'merchant-service':'商家服务',merchant:'商家入驻','report-record':'举报回执','report-history':'举报历史',
 'trust-action':'账号处置','trust-appeal':'处置申诉','publication-record':'信息审核','publication-expiry':'信息到期',publication:'发布信息',
 industry:'行业办理',businesscase:'业务办理',contact:'联系会话',privacy:'个人数据办理',
 'home-report':'资讯纠错',charity:'公益申请','charity-donation':'公益参与','charity-volunteer':'志愿报名',
 'memorial-comment':'悼念留言','memorial-record':'纪念馆'
};
const receiptTopics={review:'审核结果',booking:'预约动态'};
const receiptWechat={unattempted:'无微信投递记录',sending:'投递中',sent:'微信接口已受理',rejected:'微信接口拒绝',unknown:'结果未知'};
const receiptPurposes={signin:'登录验证',bind:'绑定验证',change_old:'换号前验证'};
const receiptSms={sending:'请求中',sent:'供应商已受理',unknown:'结果未知',failed:'请求失败',superseded:'已替换',consumed:'已核销',locked:'校验次数已满'};

function openReceiptRecord(record){
 if(record.type==='trust-action'||record.type==='trust-appeal'){
  activateWorkspace('trust-users',true);
  return openAdminUser(record.userId,record.type==='trust-action'?'actions':'appeals',record.id);
 }
 if(record.type==='charity-request'||record.type==='charity-participation')
  return openCharityRecord(record.type==='charity-request'?'requests':'participations',record.id);
 if(record.type==='report')return reportDirectory.open(record.id);
 if(record.type==='merchant-application')return merchantIntake.open(record.id);
 if(record.type==='privacy-request')return privacyDirectory.open(record.id);
 if(record.type==='publication'){
  activateWorkspace('publications',true);
  el('publication-record-id').value=record.id;
  const form=el('publication-record-search');
  form.requestSubmit();
  form.scrollIntoView({block:'start'});
  return;
 }
 const workspace={service:'service-records',booking:'booking-records',businesscase:'case-records',memorial:'memorial-register'}[record.type];
 if(!workspace)return;
 platformRecordSelection={workspace,q:record.id,openId:record.id};
 if(activeWorkspace===workspace)return loadPlatformWorkspace(workspace);
 activateWorkspace(workspace,true);
}

function receiptDelivery(item){
 if(!item.wechatState)return receiptWechat.unattempted;
 const detail=cell('details');
 detail.append(cell('summary',receiptWechat[item.wechatState]),
  cell('p','订阅类型 '+receiptTopics[item.wechatTopic],'muted'),
  cell('p','领取时间 '+directoryTime(item.claimedAt),'muted'));
 if(item.finishedAt)detail.append(cell('p','结束时间 '+directoryTime(item.finishedAt),'muted'));
 detail.append(cell('p','重新请求次数 '+item.retryCount,'muted'));
 return detail;
}

function showMessageReceipts(root,summary,session,initialQuery){
 const form=cell('form','','task-filters'),results=cell('div');
 const channel=policySelect(form,'渠道',[['inbox','站内与微信'],['sms','短信验证码']],'inbox');
 const kind=policySelect(form,'来源',[['','全部来源']],'');
 const state=policySelect(form,'渠道状态',[['','全部状态']],'');
 const read=policySelect(form,'站内阅读',[['','全部'],['read','已读'],['unread','未读']],'');
 const q=accountField(form,'精确查找',cell('input'));q.type='search';q.maxLength=36;
 q.placeholder=canAdmin('operations')||canAdmin('charity')||canAdmin('qualification')||canAdmin('privacy')?'通知编号或业务原单编号':'通知编号';
 const submit=cell('button','查询');submit.type='submit';form.append(submit);
 root.append(form,results);
 function options(input,labels,empty){
  input.replaceChildren(new Option(empty,''),...Object.entries(labels).map(([value,label])=>new Option(label,value)));
 }
 const inboxKinds=Object.fromEntries(summary.items.map(x=>[x.kind,receiptSources[x.kind]||x.kind]));
 function setChannel(){
  const sms=channel.value==='sms';
  options(kind,sms?receiptPurposes:inboxKinds,sms?'全部用途':'全部来源');
  options(state,sms?receiptSms:receiptWechat,'全部状态');
  for(const input of [read,q])input.closest('label').hidden=sms;
  read.value='';q.value='';
 }
 setChannel();q.value=initialQuery||'';
 let generation=0,params,cursors;
 function start(){
  params=new URLSearchParams({channel:channel.value,kind:kind.value,state:state.value});
  if(channel.value==='inbox'){params.set('q',q.value.trim());params.set('read',read.value);}
  cursors=[''];return load(1);
 }
 async function load(page){
  const version=++generation,live=()=>session===csrf&&version===generation&&results.isConnected;
  workspaceNotice(results,'正在查询消息回执…');
  const current=new URLSearchParams(params);
  if(cursors[page-1])current.set('cursor',cursors[page-1]);
  try{
   const data=await api('/admin/api/platform/messages/receipts?'+current);
   if(!live())return;
   results.replaceChildren();
   if(current.get('channel')==='sms'){
    policyTable(results,['时间','用途','当前状态','验证次数','码有效期至'],data.items.map(x=>[
     directoryTime(x.createdAt),receiptPurposes[x.purpose],receiptSms[x.state],x.attempts,directoryTime(x.expiresAt)
    ]),'暂无符合条件的短信验证记录。');
   }else{
    policyTable(results,['时间','来源','站内阅读','微信投递','渠道返回码','通知编号','操作'],data.items.map(x=>[
     directoryTime(x.createdAt),receiptSources[x.kind]||x.kind,x.readAt?'已读':'未读',
     receiptDelivery(x),
     x.providerCode,shortId(x.id),x.record?button('查看原单',()=>openReceiptRecord(x.record)):null
    ]),'暂无符合条件的通知回执。');
   }
   cursors[page]=data.nextCursor;
   followupPages(results,page,data.hasMore,load);
  }catch(error){if(live())workspaceNotice(results,error.message,()=>load(page));}
 }
 form.addEventListener('submit',event=>{event.preventDefault();start();});
 channel.addEventListener('change',()=>{setChannel();start();});
 return start();
}

let messageOverviewVersion=0,messageReceiptSelection;
async function loadMessageOverview(){
 const root=el('message-overview-body'),session=csrf,version=++messageOverviewVersion,initialQuery=messageReceiptSelection;
 messageReceiptSelection=null;
 const live=()=>session===csrf&&version===messageOverviewVersion;
 workspaceNotice(root,'正在读取消息统计…');
 try{
  const data=await api('/admin/api/platform/messages');
  if(!live())return;
  const summary=cell('details'),counts=cell('div'),sms=cell('div');
  summary.append(cell('summary','消息渠道统计'),counts,sms);
  policyTable(counts,['消息来源','站内记录','已读','微信接口受理','微信接口拒绝','发送中或未知'],data.items.map(x=>[
   receiptSources[x.kind]||x.kind,x.inbox,x.read,x.sent,x.rejected,x.pending
  ]),'统计周期内暂无站内通知。');
  policyTable(sms,['短信用途','目前状态','数量'],data.sms.map(x=>[
   receiptPurposes[x.purpose],receiptSms[x.state],x.total
  ]),'暂无短信验证记录。');
  const records=panel('消息回执');
  const integrations='微信订阅 '+(data.integrations.wechat?'已配置':'未配置')+' · 阿里云短信 '+(data.integrations.sms?'已配置':'未配置');
  records.append(cell('p',integrations,'muted'),
   cell('p','站内与微信可查询最近 '+data.days+' 日，短信按实际保留期显示。微信接口受理是渠道回执，实际送达需真机核验。','muted'));
  root.replaceChildren(records,summary);
  return showMessageReceipts(records,data,session,initialQuery);
 }catch(error){if(live())workspaceNotice(root,error.message,loadMessageOverview);}
}

function openMessageReceipt(id){
 messageReceiptSelection=id;
 if(activeWorkspace==='message-overview')return loadMessageOverview();
 activateWorkspace('message-overview',true);
}
const announcementPath='/admin/api/platform/announcements';
const announcementAudiences={users:'全部有效小程序账号',merchants:'有效认证商家的店主和经理',admins:'全部有效个人管理员'};
let announcementWorkspace=null;

function loadAnnouncements(){
 const session=csrf,root=el('announcements-body');
 if(announcementWorkspace?.session===session&&announcementWorkspace.editor.isConnected)
  return announcementWorkspace.loadHistory(1);
 const editor=panel('填写通知'),history=panel('发布记录');
 const form=cell('form','','editor-form'),audience=accountField(form,'接收范围',cell('select'));
 audience.name='audience';audience.required=true;audience.append(new Option('请选择',''));
 for(const [value,label] of Object.entries(announcementAudiences))audience.append(new Option(label,value));
 const title=accountField(form,'通知标题',cell('input')),body=accountField(form,'通知正文',cell('textarea'));
 title.name='title';title.required=true;title.minLength=2;title.maxLength=60;
 body.name='body';body.required=true;body.minLength=4;body.maxLength=500;body.rows=4;
 const preview=cell('button','预览通知');
 preview.type='submit';form.append(preview);
 const result=cell('div');result.setAttribute('aria-live','polite');
 const list=cell('div'),details=cell('div','','directory-detail');
 details.hidden=true;
 editor.append(cell('p','通知进入所选账号的站内收件箱。发布后立即可读。','muted'),form,result);
 const search=cell('form','','task-filters'),query=accountField(search,'通知标题',cell('input'));
 query.type='search';query.maxLength=60;
 const scope=accountField(search,'接收范围',cell('select'));
 scope.append(new Option('全部范围',''));
 for(const [value,label] of Object.entries(announcementAudiences))scope.append(new Option(label,value));
 const submit=cell('button','查询');submit.type='submit';search.append(submit);
 history.append(search,list,details);root.replaceChildren(editor,history);
 search.addEventListener('submit',event=>{event.preventDefault();loadHistory(1);});
 const live=()=>session===csrf&&editor.isConnected;
 const active=()=>live()&&activeWorkspace==='announcements';
 let editVersion=0,working=false,historyVersion=0;
 form.addEventListener('input',()=>{editVersion++;result.replaceChildren();});
 function lock(locked){
  working=locked;
  for(const control of [preview,audience,title,body])control.disabled=locked;
 }
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!active()||working)return;
  const version=editVersion,input={audience:audience.value,title:title.value,body:body.value};
  lock(true);workspaceNotice(result,'正在核对接收范围…');
  try{
   const draft=await api(announcementPath+'/preview','POST',input);
   if(!live()||version!==editVersion)return;
   result.replaceChildren(cell('h3',draft.title),cell('p',draft.body),
    cell('p',announcementAudiences[draft.audience]+' · '+draft.count+' 个账号 · 预览有效期至 '+shortDate(draft.expiresAt),'muted'));
   const publish=button('确认发送',async()=>{
    if(!active()||working||version!==editVersion)return;
    lock(true);publish.disabled=true;
    try{
     if(!await adminConfirm('确认将这条站内通知发送给 '+draft.count+' 个账号？')||!active())return;
     const sent=await api(announcementPath+'/'+draft.id+'/publish','POST',{confirmed:true});
     if(!live())return;
     form.reset();editVersion++;
     workspaceNotice(result,'已写入 '+sent.count+' 个站内收件箱。');
     refreshAdminInboxCount();
     await loadHistory(1);
    }catch(error){
     if(!live())return;
     if([404,409].includes(error.status)){
      editVersion++;
      workspaceNotice(result,error.message);
     }else notify(error.message);
    }finally{
     lock(false);publish.disabled=false;
    }
   },true);
   result.append(publish,button('取消预览',()=>{
    if(working)return;
    editVersion++;result.replaceChildren();preview.focus();
   }));
  }catch(error){
   if(live())workspaceNotice(result,error.message);
  }finally{lock(false);}
 });
 async function loadHistory(page){
  const generation=++historyVersion;
  details.hidden=true;details.replaceChildren();workspaceNotice(list,'正在读取发布记录…');
  try{
   const data=await api(announcementPath+'?'+new URLSearchParams({page,q:query.value.trim(),audience:scope.value}));
   if(!live()||generation!==historyVersion)return;
   list.replaceChildren();
   if(data.items.length)table(list,['标题','接收范围','站内收件箱','当前已读','发布人','时间','操作'],data.items,item=>[
    item.title,announcementAudiences[item.audience],item.count,item.read,item.author,shortDate(item.publishedAt),
    button('查看正文',()=>{
     details.replaceChildren(cell('h3',item.title),cell('p',item.body));
     details.hidden=false;
    })
   ]);
   else workspaceNotice(list,'暂无发布记录。');
   followupPages(list,page,data.hasMore,loadHistory);
  }catch(error){if(live()&&generation===historyVersion)workspaceNotice(list,error.message,()=>loadHistory(page));}
 }
 announcementWorkspace={session,editor,loadHistory};
 return loadHistory(1);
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
 if(key==='announcements')return loadAnnouncements();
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
let governanceRead=0,platformBrand;
function platformLogoUrl(brand=platformBrand){
 return brand?.customLogo?'/admin/api/brand/logo?v='+brand.revision:'/admin/brand-butterfly.png?v=c1ce6e15';
}
async function refreshPlatformBrand(){
 if(!document.querySelectorAll)return;
 try{
  const brand=platformBrand=await api('/admin/api/brand');
  for(const node of document.querySelectorAll('[data-brand-name]'))node.textContent=brand.name;
  for(const node of document.querySelectorAll('[data-brand-subtitle]'))node.textContent=brand.subtitle;
  for(const node of document.querySelectorAll('[data-brand-heading]'))node.textContent=brand.name+brand.subtitle;
  for(const logo of document.querySelectorAll('.brand-mark'))logo.src=platformLogoUrl();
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
 preview.src=platformLogoUrl(data);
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
 resource_samples:'资源指标采样',
 backend_process:'后端进程与就绪探测',api_request_health:'API 错误率',operations_snapshot_health:'代理、证书与备份',security_activity:'异常访问',
 storage_capacity:'文件存储',business_sla:'业务办理时限',contribution_rewards:'贡献积分',expired_benefits:'过期权益',
 expired_industry:'过期行业记录',expired_bookings:'未确认预约',unavailable_industry_bookings:'已下线服务预约',
 expired_points_holds:'积分冻结超时',expired_ads:'到期推广',expired_sms:'短信记录清理',expired_wechat_notices:'订阅记录清理',
 expired_visits:'访问记录清理',points_reconciliation:'积分账本核对',wechat_subscription:'微信订阅消息',backup_integrity:'备份完整性',
 operations_recovery:'恢复演练',operations_snapshot_capture:'运维快照采集'
};
const systemJobLabel=value=>systemJobs[value]||value||'运行检查';
const systemAlertStates={pending:'待处理',resolved:'已恢复',archived:'已归档',all:'全部'};
const systemEventLabels={imported:'既有记录',opened:'触发',changed:'错误变化',acknowledged:'已确认',assigned:'已认领',processing:'处理中',recovered:'监测恢复',reviewed:'恢复已复核',archived:'已归档'};
const systemOperationLabels={snapshot:'采集运维快照',backup:'生成完整备份',verify_backup:'校验最近备份',restore_drill:'隔离恢复演练'};
const systemOperationStates={pending:'排队中',running:'执行中',passed:'已通过',failed:'失败',canceled:'已取消'};
const systemOperationResults={
 VERIFIED:'操作已完成',OPERATION_FAILED:'操作执行失败',WORKER_INTERRUPTED:'维护进程中断',
 REQUEST_EXPIRED:'排队超时',REQUESTER_REVOKED:'申请人权限已撤销',REQUEST_CANCELED:'领取前已取消',
 SNAPSHOT_FAILED:'运维快照采集失败',BACKUP_API_UNAVAILABLE:'API 未就绪，备份未启动',
 BACKUP_FAILED:'完整备份或服务恢复失败',BACKUP_CHECK_FAILED:'备份完整性校验失败',RESTORE_DRILL_FAILED:'隔离恢复演练失败'
};
const operationResult=code=>systemOperationResults[code]||code||'—';
const systemAlertLabel=item=>item.archivedAt?'已归档':item.reviewedAt?'已复核':item.recoveredAt?'已恢复':item.processingAt?'处理中':item.assignedTo?'已认领':item.acknowledgedAt?'已确认':'待确认';

async function retrySystemJob(job){
 const reason=await adminPrompt('填写本次重试的依据（至少8字）');
 if(!reason)return;
 const result=await api('/admin/api/operations/run','POST',{job,reason});
 notify(result.skipped?'任务正在执行，请稍后查看结果':result.ok?'所选任务执行成功':'任务仍有异常 '+(result.code||''));
 await loadSystemStatus();
}

let systemAlertTarget,systemAlertGeneration=0;
function openSystemAlert(id,occurrence=null){
 if(!canAdmin('system'))return;
 systemAlertTarget={id,occurrence};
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
 async function loadDetail(id,eventPage=1,listPage=1,occurrence=null){
  const seq=++detailSequence,current=()=>live()&&seq===detailSequence;
  workspaceNotice(detail,'正在读取原告警…');
  try{
   const params=new URLSearchParams({page:eventPage});
   if(occurrence!==null)params.set('occurrence',occurrence);
   const {item,events,hasMore,selectedOccurrence}=await api('/admin/api/system/alerts/'+encodeURIComponent(id)+'?'+params);
   if(!current())return;
   const historical=selectedOccurrence!==null&&selectedOccurrence!==item.occurrence;
   detail.replaceChildren(cell('h3',systemJobLabel(item.job)),
    cell('p',historical?'正在查看第 '+selectedOccurrence+' 次发生的记录':systemAlertLabel(item)+' · '+item.code+' · 第 '+item.occurrence+' 次发生','muted'));
   if(historical)detail.append(button('查看当前告警',()=>loadDetail(id,1,listPage)));
   let operation;
   if(item.status==='pending'){
    if(!item.acknowledgedAt)operation=['acknowledge','确认告警'];
    else if(!item.assignedTo)operation=['claim','认领告警'];
    else if(!item.processingAt&&(canRole('superadmin')||item.assignedTo===currentAdminAccount?.id))operation=['process','记录处理'];
   }else if(!item.archivedAt)operation=item.reviewedAt?['archive','归档']:['review','复核恢复'];
   if(!historical&&currentAdminAccount&&operation)detail.append(button(operation[1],async()=>{
    const reason=await adminPrompt('填写'+operation[1]+'的依据（至少8字）');
    if(!reason||!current())return;
    try{
     await api('/admin/api/system/alerts/'+id,'POST',{action:operation[0],revision:item.revision,reason});
     if(current()){await loadPage(listPage);await loadDetail(id,1,listPage,occurrence);}
    }catch(error){if(error.status===409&&current())await loadDetail(id,1,listPage,occurrence);throw error;}
   }));
   policyTable(detail,['时间','事件','发生轮次','错误码','处理人','记录'],events.map(x=>[
    shortDate(x.recordedAt),systemEventLabels[x.event],x.occurrence,x.code,x.actor,x.note
   ]));
   followupPages(detail,eventPage,hasMore,p=>loadDetail(id,p,listPage,occurrence));
  }catch(error){if(current())workspaceNotice(detail,error.message,()=>loadDetail(id,eventPage,listPage,occurrence));}
 }
 if(systemAlertTarget){
  const {id,occurrence}=systemAlertTarget;
  systemAlertTarget=null;
  loadDetail(id,1,1,occurrence);
 }
 return loadPage(1);
}

function mountSystemRequests(section,session){
 const path='/admin/api/system/requests',live=()=>session===csrf&&section.isConnected;
 const commands=cell('div','','actions'),list=cell('div'),details=cell('div','','directory-detail');
 details.tabIndex=-1;
 const statusMessage=cell('p','','muted');
 const {form,submit}=policyEditor(section,'查询',()=>loadPage(1));
 form.className='task-filters';
 const q=policyField(form,'申请人、任务编号或备份批次','search','');
 q.maxLength=80;
 const status=policySelect(form,'状态',[['','全部状态'],...Object.entries(systemOperationStates)],'');
 const action=policySelect(form,'任务类型',[['','全部任务'],...Object.entries(systemOperationLabels)],'');
 form.append(submit);
 section.append(statusMessage,commands,list,details);
 let listing=0,selection=0,selectedId=null;

 async function enqueue(key){
  if(!live())return;
  if(key==='backup'&&!await adminConfirm('完整备份期间 API 会短暂停止。确认安排在维护窗口？'))return;
  const reason=await adminPrompt('填写'+systemOperationLabels[key]+'的依据（至少8字）');
  if(!reason||!live())return;
  const {item}=await api(path,'POST',{action:key,reason,confirmed:true});
  if(!live())return;
  form.reset();
  notify('已加入维护队列');
  await loadPage(1);
  if(live())await open(item.id,1,true);
 }

 async function open(id,page,reveal=false){
  const sequence=++selection,current=()=>live()&&sequence===selection;
  selectedId=id;
  workspaceNotice(details,'正在读取维护原单…');
  try{
   const {item}=await api(path+'/'+encodeURIComponent(id));
   if(!current())return;
   const close=button('关闭详情',()=>{
    selection++;selectedId=null;details.replaceChildren();
   });
   details.replaceChildren(close,cell('h3',systemOperationLabels[item.action]));
   policyTable(details,['项目','记录'],[
    ['任务编号',item.id],['申请人',item.requester],['申请原因',item.reason],['办理状态',systemOperationStates[item.status]],
    ['申请时间',shortDate(item.createdAt)],['领取时间',shortDate(item.startedAt)],['结束时间',shortDate(item.finishedAt)],
    ['备份批次',item.backupRef||'—'],['执行结果',operationResult(item.resultCode)],
    ...(item.resultCode?[['结果码',item.resultCode]]:[]),
    ...(item.cancelReason?[['取消人',item.canceledBy],['取消原因',item.cancelReason]]:[])
   ]);
   const actions=cell('div','','actions');
   if(item.alertId)actions.append(button('查看关联告警（第 '+item.alertOccurrence+' 次触发）',()=>openSystemAlert(item.alertId,item.alertOccurrence)));
   if(item.status==='pending'&&canRole('superadmin')&&currentAdminAccount)actions.append(button('取消排队',async()=>{
    const reason=await adminPrompt('填写取消此维护任务的原因（至少8字）');
    if(!reason||!current())return;
    try{
     await api(path+'/'+encodeURIComponent(id)+'/cancel','POST',{reason});
     if(current()){notify('已取消排队');await loadPage(page);if(selectedId===id)await open(id,page);}
    }catch(error){
     if(error.status===409&&current())await open(id,page);
     throw error;
    }
   },true));
   details.append(actions);
   if(reveal){
    details.focus({preventScroll:true});
    details.scrollIntoView({block:'nearest'});
   }
  }catch(error){if(current())workspaceNotice(details,error.message,()=>open(id,page,reveal));}
 }

 async function loadPage(page){
  const version=++listing,current=()=>live()&&version===listing;
  workspaceNotice(list,'正在读取维护请求…');
  try{
   const params=new URLSearchParams({page,q:q.value.trim(),status:status.value,action:action.value});
   const data=await api(path+'?'+params);
   if(!current())return;
   const refresh=button('刷新任务',async()=>{
    const id=selectedId;
    await loadPage(page);
    if(id&&selectedId===id&&live())await open(id,page);
   });
   commands.replaceChildren(refresh);
   statusMessage.textContent=data.workerReady?'服务器维护进程就绪。':'服务器维护进程尚未就绪。可以查阅记录或取消尚未领取的任务。';
   if(data.workerReady&&canRole('superadmin')&&currentAdminAccount)
    for(const [key,label] of Object.entries(systemOperationLabels))commands.append(button(label,()=>enqueue(key)));
   list.replaceChildren();
   policyTable(list,['任务','状态','申请人','申请时间','结果','操作'],data.items.map(item=>[
    systemOperationLabels[item.action],systemOperationStates[item.status],item.requester,
    shortDate(item.createdAt),operationResult(item.resultCode),button('查看记录',()=>open(item.id,page,true))
   ]),'当前条件下暂无维护请求。');
   followupPages(list,page,data.hasMore,loadPage);
  }catch(error){if(current())workspaceNotice(list,error.message,()=>loadPage(page));}
 }
 return loadPage(1);
}
