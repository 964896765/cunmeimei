const api=require('../utils/api');
const tabs=require('../utils/tab-bar');
const theme=require('../utils/theme');
const root='/api/v1/charity';
const actions=[
 {id:'donate',icon:'hand',label:'我要捐助',caption:'传递爱心，定向支持',summary:'按公示用途选择项目，通过合作机构的官方渠道自愿捐助。'},
 {id:'projects',icon:'checklist',label:'爱心项目',caption:'查看项目，参与帮扶',summary:'查看已核验的项目、受理条件、执行公示和爱心投票。'},
 {id:'collect',icon:'hand',label:'爱心筹集',caption:'发起需求，汇聚善意',summary:'滴水之恩，涌泉相报。'},
 {id:'ledger',icon:'coins',label:'资金明细',caption:'收支公开，去向可查',summary:'查看项目资金来源、收支、待拨付承诺及公开凭证。'},
 {id:'mine',icon:'heart',label:'我的爱心',caption:'参与记录，爱心足迹',summary:'查看本人的投票、援助申请、公益提议和监督反馈。'},
 {id:'oversight',icon:'message',label:'监督反馈',caption:'提出建议，共护透明',summary:'可就项目用途、资金公示或执行结果向平台反馈。'}
];
const homeGuides=[
 {id:'collection-guide',icon:'edit',label:'困难援助怎么申请',caption:'受理条件、材料及流程'},
 {id:'donate',icon:'hand',label:'如何定向捐助',caption:'选择项目，核验渠道'},
 {id:'ledger',icon:'chart',label:'公开账本与执行报告',caption:'查看资金使用与项目进展'}
];
const homePrinciples=[
 {icon:'checklist',label:'公开透明',caption:'项目进展、资金用途与公开凭证可查，接受社会监督。'},
 {icon:'heart',label:'自愿定向',caption:'自主选择项目，经核验的机构官方渠道接收捐助。'},
 {icon:'layers',label:'专项管理',caption:'由合作机构独立管理，善款专款专用。'}
];
const collectionActions=[
 {id:'aid',label:'申请援助',summary:'查看受理项目和援助条件，按合作机构指引登记需求。'},
 {id:'proposal',label:'发起公益提议',summary:'为乡村及公共公益事业提出建议。'},
 {id:'collection-records',label:'我的筹集记录',summary:'查看本人的援助申请、公益提议及处理进度。'},
 {id:'collection-guide',label:'援助条件及筹集须知',summary:'了解机构核验、专项资源匹配和项目公示。'}
];
const isRecords=section=>section==='mine'||section==='collection-records';
const isAid=section=>section==='collect'||section==='aid';
const projectSections=new Set(['home','donate','projects','collect','aid','oversight']);
const districts=require('../utils/geography').serviceCity.districts;
const categories=[['living','困难家庭'],['elder','老人援助'],['child','儿童援助'],['medical','医疗援助'],['school','教育援助'],
 ['disability','残障援助'],['emergency','灾害救助'],['public','乡村建设'],['environment','环境保护'],['other','其他公益']]
 .map(([id,label])=>({id,label,projectIcon:['environment','other'].includes(id)?'project-icon-'+id+'.jpg':''}));
const categoryNames=Object.fromEntries(categories.map(item=>[item.id,item.label]));
const ledgerPeriods=[{id:'30',label:'近30天'},{id:'90',label:'近90天'},{id:'all',label:'全部时间'}];
const urgencyOptions=[{id:'normal',label:'普通'},{id:'week',label:'紧急（1周内）'},{id:'three-days',label:'特急（3天内）'}];
const recordIdValid=id=>typeof id==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
const emptyAid={aidMethod:'funds',aidChoice:'',regionCode:'',regionLabel:'',urgency:'normal',aidConsent:false,supportDetail:'',aidSent:false};
const aidDraftFields=['draft','aidMethod','aidChoice','regionCode','regionLabel','urgency','aidConsent','supportDetail'];
const feedbackDraftFields=['draft','feedbackType','feedbackTypeLabel','feedbackContact'];
const matchingOption={id:'',title:'由合作机构协助匹配'};
const ledgerFilters=[{id:'all',label:'全部'},{id:'receipt',label:'收入'},{id:'expense',label:'支出'},{id:'refund',label:'退款'}];
const projectFilters=[{id:'all',label:'全部'},{id:'donate',label:'可捐助'},{id:'aid',label:'受理援助'},{id:'closed',label:'已结项'}];
const sectionArtwork={donate:'donate-scene',projects:'projects',collect:'application',aid:'application',proposal:'application',oversight:'oversight-scene',mine:'history'};
const donationCategories=[{id:'',label:'全部项目'},{id:'school',label:'教育助学'},{id:'elder',label:'老人关怀'},{id:'medical',label:'医疗援助'},{id:'public',label:'乡村建设'}];
const categoryOptions=[donationCategories[0],...categories];
const donationStandards=[
 {icon:'checklist',label:'项目核验',caption:'项目公示'},
 {icon:'users',label:'合作机构',caption:'依法执行'},
 {icon:'coins',label:'资金透明',caption:'去向可查'},
 {icon:'chart',label:'持续跟进',caption:'结果公示'}
];
const recordTabs=[{id:'requests',label:'全部记录'},{id:'donations',label:'捐助记录'},{id:'supplies',label:'物资援助'},{id:'volunteer',label:'志愿服务'},{id:'collection',label:'筹集记录'}];
const feedbackTypes=[
 {id:'finance',label:'资金问题反馈',icon:'coins',caption:'反映资金使用、支出明细及凭证合规等问题'},
 {id:'execution',label:'项目执行反馈',icon:'checklist',caption:'反映项目进度、实施质量及成效落实等问题'},
 {id:'violation',label:'违规举报',icon:'alert',caption:'举报挪用、虚报、优亲厚友等违规行为'},
 {id:'suggestion',label:'意见建议',icon:'message',caption:'提出改进服务、优化流程或加强公开的建议'}
];
const feedbackProcess=[{label:'提交反馈',icon:'edit'},{label:'平台核查',icon:'search'},{label:'结果回复',icon:'checklist'}];
const aidMethods=[{id:'funds',label:'资金',icon:'coins'},{id:'supplies',label:'物资',icon:'box'},{id:'services',label:'服务',icon:'hand'}];
const collectKinds=[{id:'self',label:'个人申请援助',short:'本人',caption:'我或家人需要帮助',icon:'user'},{id:'other',label:'代他人申请',short:'代他人',caption:'为有需要的人登记',icon:'users'},{id:'proposal',label:'公益提议',short:'公益提议',caption:'发起公共公益需求',icon:'hand'}];
const participationTypes={donations:'donation',volunteer:'volunteer'};
const emptyParticipation={ownParticipations:[],ownParticipationBusy:false,ownParticipationError:'',ownParticipationPage:1,ownParticipationMore:false};
const emptyParticipationForm={claimKind:'',claimReference:'',claimNote:'',claimConsent:false,claimSent:false};
const emptyRecords={recordOpen:'',requests:[],follows:[],requestsPage:1,followsPage:1,requestsBusy:false,followsBusy:false,
 requestsMore:false,followsMore:false,requestsError:'',followsError:'',mySummary:null,summaryBusy:false,summaryError:'',aidUpdateNote:'',...emptyParticipation};
const emptyStatements={statements:[],statementTotals:null,statementMeta:null,statementsBusy:false,statementsReady:false,statementsError:'',statementsPage:1,statementsMore:false,statementOpen:''};
const lightColors={
 background:'#fff6f1',surface:'#fffaf6',ink:'#382322',text:'#623f3a',muted:'#7f504a',
 action:'#ae383c','on-action':'#ffffff',link:'#a43236',brand:'#b94649',soft:'#fce7df',
 'soft-alt':'#f5d9d0',border:'#efd4cb','control-border':'#b66d64',danger:'#a52e36','danger-soft':'#fce6e4'
};
const darkColors={
 background:'#261817',surface:'#342321',ink:'#fff0e9',text:'#f2d7cf',muted:'#d6ada3',
 action:'#ffb5a9','on-action':'#391a17',link:'#ffc2b7',brand:'#f8a89d',soft:'#4c302e',
 'soft-alt':'#583934',border:'#6d4b45','control-border':'#b37f74',danger:'#ffb7b1','danger-soft':'#502a2a'
};
function charityPalette(preference){
 const colors=preference.theme==='dark'?darkColors:preference.theme==='clear'?
  {...lightColors,background:'#ffffff',surface:'#ffffff',border:'#996158','control-border':'#87534a'}:lightColors;
 return Object.entries(colors).map(([key,value])=>'--'+key+':'+value).join(';');
}
const labels={submitted:'待处理',supplement_required:'待补充说明',supplemented:'已补充说明',referred:'已转介',fulfilled:'交付待确认',delivery_issue:'交付有异议',confirmed:'已确认收到',answered:'已答复',closed:'已结案',withdrawn:'已撤回',accepted:'已采纳',rejected:'未采纳'};
const recordTones={submitted:'pending',supplement_required:'pending',referred:'info',fulfilled:'info',delivery_issue:'pending',confirmed:'success',answered:'success',closed:'success',withdrawn:'neutral',accepted:'success',rejected:'neutral'};
const participationLabels={submitted:'待核验',accepted:'已接受报名',verified:'机构已核验',rejected:'未通过',withdrawn:'已撤回'};
const ledgerLabels={receipt:'收入',expense:'支出',commitment:'承诺待拨付',release:'解除承诺',refund:'退款'};
const ledgerIcons={receipt:'receiptGreen',expense:'expense',commitment:'clock',release:'file',refund:'refundWarm'};
const aidSteps=[
 {title:'登记援助类型',description:'先查看项目受理地区和条件，再登记适用的援助类型。'},
 {title:'核验身份与材料',description:'受理机构核验材料。需要补充时按机构指引办理，不符合时由机构说明原因并告知其他渠道。'},
 {title:'评估困难程度',description:'由受理机构结合紧急程度、实际需求和已有援助情况评估。'},
 {title:'制定援助方案',description:'已有适用的专项资金、物资或服务时，合作机构可直接安排。资源不足时，由机构依法评估立项与筹集。'},
 {title:'审批和拨付',description:'合作机构负责审批和拨付。'},
 {title:'核验执行结果',description:'合作机构核对援助是否落实并留存凭证。'},
 {title:'归档和公示',description:'脱敏后的金额、用途和完成情况可在项目公示中查阅。'}
];
const purposeColors={living:'#ad3b46',medical:'#cf6d62',school:'#b68458',elder:'#984d69',disability:'#d78b9d',emergency:'#e5a386',public:'#8c6a6f',other:'#bd9c92'};
const date=value=>String(value||'').slice(0,10);
const money=cents=>{
 const value=String(cents??'0').padStart(3,'0');
 return value.slice(0,-2).replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+value.slice(-2);
};
const recordField=kind=>({requests:'requests',follows:'follows'}[kind]);
function duration(total){
 const minutes=Number(total)||0,hours=Math.floor(minutes/60),rest=minutes%60;
 return hours?hours+' 小时'+(rest?' '+rest+' 分钟':''):rest+' 分钟';
}
function projectCard(item,kinds){
 const target=Number(item.goalCents),net=Math.max(Number(item.receiptCents||0)-Number(item.refundCents||0),0);
 const progress=target>0?Math.min(100,Math.round(net*100/target)):null;
 return {...item,progress,coverCategory:item.categoryCode==='school'?'child':categoryNames[item.categoryCode]?item.categoryCode:'',netAmount:money(net),canDonate:item.status==='open'&&!!item.donationUrl,acceptsAid:item.status==='open'&&!!item.aidRegion,categoryLabel:categoryNames[item.categoryCode]||kinds[item.categoryCode]||'',goal:item.goalCents?money(item.goalCents):'',receipt:money(item.receiptCents),expense:money(item.expenseCents)};
}
const localDeadline=value=>new Date(new Date(value).getTime()+28800000).toISOString().slice(0,16).replace('T',' ');
const merge=(old,items)=>[...new Map([...old,...items].map(item=>[item.id,item])).values()];
const path=id=>root+'/projects/'+id;
const confirm=(title,content)=>new Promise(resolve=>wx.showModal({title,content,confirmColor:lightColors.action,success:r=>resolve(r.confirm),fail:()=>resolve(false)}));
function votes(choices,counts={}){
 const total=Object.values(counts).reduce((sum,value)=>sum+value,0);
 return {total,voteRows:Object.entries(choices).map(([id,label])=>{
  const count=counts[id]||0,percent=total?100*count/total:0;
  return {id,label,count,percent:percent.toFixed(1)};
 })};
}
function expenseUsage(groups,expenseCents,kinds){
 const total=Number(expenseCents);
 if(!total||!groups.length)return {purposeRows:[],purposeGradient:''};
 let used=0;
 const segments=[];
 const purposeRows=groups.map((item,index)=>{
  const id=item.purposeCode||'other',color=purposeColors[id]||purposeColors.other;
  const start=100*used/total,share=100*Number(item.amountCents)/total;
  used+=Number(item.amountCents);
  const end=index===groups.length-1?100:100*used/total;
  segments.push(color+' '+start.toFixed(4)+'% '+end.toFixed(4)+'%');
  return {id,color,label:kinds[id]||'未分类支出',amount:money(item.amountCents),share:share.toFixed(1)};
 });
 return {purposeRows,purposeGradient:'conic-gradient('+segments.join(',')+')'};
}
Page({
 data:{actions,homeGuides,homePrinciples,homeOverview:null,collectionActions,sectionArtwork,categories,categoryNames,categoryOptions,donationCategories,donationStandards,feedbackProcess,districts,urgencyOptions,ledgerPeriods,projectSearchOpen:false,projectCategory:'',hasAvailableDonation:false,aidProjectOptions:[matchingOption],ledgerProjectOptions:[{id:'',title:'全部项目'}],ledgerPeriod:'30',ledgerPeriodLabel:'近30天',ledgerProjectId:'',ledgerProjectLabel:'全部项目',ledgerProjectMore:false,feedbackContact:'',profile:null,avatarSrc:'',...emptyAid,ledgerFilters,projectFilters,recordTabs,feedbackTypes,aidMethods,collectKinds,
  ledgerKind:'all',projectStatus:'all',projectKeyword:'',searchText:'',recordTab:'requests',feedbackType:'',feedbackTypeLabel:'',aidFor:'self',followed:false,mediaFailed:{},
  ...emptyStatements,emptyProjectHint:{donate:'暂无已核验的官方捐助渠道。',projects:'合作机构发布项目后将在这里展示。',aid:'当前没有开放援助登记的项目，可查看下方社会救助指引。',ledger:'已公示项目发布收支后，可在这里查阅。',oversight:'项目公示后可针对该项目提交监督反馈。'},section:'home',activeAction:null,listed:[],loading:false,error:'',enabled:false,ready:false,page:1,
  hasMore:false,detailId:'',detail:null,busy:false,draft:'',proposalChoice:'',proposalSent:false,latestReceipt:null,
  voteChoice:'',alreadyVoted:'',voteReviewState:'',pending:false,actionError:'',
  ...emptyRecords,...emptyParticipationForm,aidKinds:{},aidOptions:[],aidSteps,showAidGuide:false,showAidRules:false,voteChoices:{}},
 onLoad({tab,recordId}={}){
  if(['requests','donations','volunteer'].includes(tab)&&recordIdValid(recordId))this.recordTarget={tab,id:recordId.toLowerCase()};
 },
 onShow(){require('../utils/visit-tracking').record('charity/index');
  theme.apply(this);
  this.setData({charityStyle:charityPalette(theme.current())});
  this.syncAccount();
  if(this.recordTarget&&this.data.section==='home')return this.showSection('mine','',{recordTab:this.recordTarget.tab});
  if(isRecords(this.data.section))return this.refreshRecords();
  if(this.data.detailId&&!this.data.busy)return this.loadDetail();
  if(this.data.section==='ledger')return this.data.statementsReady?undefined:this.loadStatements();
  if(!this.data.ready)return this.loadProjects();
 },
 syncAccount(){
  const account=tabs.context(),signedIn=api.hasSession();
  if(this.account===account&&this.data.signedIn===signedIn)return false;
  const oldOwner=this.account?.split(':')[0],newOwner=account.split(':')[0];
  const switched=oldOwner&&oldOwner!==newOwner;
  this.account=account;
  if(switched){
   this.recordTarget=null;
   for(const entry of this.history||[])delete entry.form;
  }
  this.privateVersion=(this.privateVersion||0)+1;
  this.setData({signedIn,profile:null,avatarSrc:'',...emptyRecords,followed:false,alreadyVoted:'',voteReviewState:'',pending:false,participationBusy:false,participationError:'',
   ...(switched?{latestReceipt:null,draft:'',feedbackContact:'',...emptyAid,...emptyParticipationForm,proposalChoice:'',proposalSent:false,voteChoice:'',actionError:''}:{})});
  return true;
 },
 onPageScroll({scrollTop}){this.scrollTop=scrollTop;},
 onUnload(){this.disposed=true;this.version=(this.version||0)+1;},
 goBack(){
  if(this.data.busy)return;
  const previous=this.history?.pop();
  if(previous){
   if(previous.section===this.data.section&&!previous.project&&this.data.detailId)return this.backToList(previous);
   return this.showSection(previous.section,previous.project,previous);
  }
  wx.navigateBack({fail:()=>wx.switchTab({url:'/pages/me/index'})});
 },
 rememberView(){
  this.history ||= [];
  const {section,detailId,projectStatus,projectKeyword,recordTab,aidFor,ledgerKind,ledgerPeriod,ledgerProjectId,ledgerProjectLabel,projectCategory}=this.data;
  const fields=isAid(section)?aidDraftFields:section==='oversight'?feedbackDraftFields:[];
  const form=Object.fromEntries(fields.map(field=>[field,this.data[field]]));
  this.history.push({section,project:detailId,scrollTop:this.scrollTop||0,projectStatus,projectKeyword,recordTab,
   aidFor,ledgerKind,ledgerPeriod,ledgerProjectId,ledgerProjectLabel,projectCategory,form});
 },
 async loadProjects(page=1){
  const section=this.data.section,version=this.listVersion;
  if(this.data.loading||!projectSections.has(section)&&section!=='proposal')return;
  if(!Number.isInteger(page))page=1;
  const live=()=>!this.disposed&&version===this.listVersion;
  this.setData({loading:true,error:''});
  try{
   const catalog=['projects','donate'].includes(section),{projectStatus,projectKeyword,projectCategory}=this.data;
   const status=catalog&&projectStatus==='closed'?'closed':'';
   const scope=catalog&&['donate','aid'].includes(projectStatus)?projectStatus:
    ({home:'projects',donate:'projects',proposal:'aid',collect:'aid'}[section]||section);
   const keyword=catalog||section==='oversight'?projectKeyword:'';
   const r=await api.request('GET',root+'/projects?section='+scope+'&page='+page+
    (section==='home'?'&overview=1':'')+
    (status?'&status='+encodeURIComponent(status):'')+(keyword?'&q='+encodeURIComponent(keyword):'')+
    (catalog&&projectCategory?'&category='+encodeURIComponent(projectCategory):''));
   if(!live())return;
   if(section==='projects'&&r.readOnly&&['aid','donate'].includes(projectStatus))return this.updateProjectFilters('all',projectKeyword);
   const listed=section==='donate'&&r.readOnly?[]:merge(page===1?[]:this.data.listed,r.items.map(item=>projectCard(item,r.aidKinds)));
   const homeOverview=section==='home'&&r.overview?{projectCount:r.overview.projectCount,netAmount:money(r.overview.netReceiptCents),
    confirmedAidCount:r.overview.confirmedAidCount,volunteerTime:r.overview.volunteerMinutes==null?'':duration(r.overview.volunteerMinutes)}:null;
   this.setData({homeOverview,listed:section==='home'?listed.slice(0,3):listed,page,hasMore:!!r.hasMore&&!(section==='donate'&&r.readOnly),enabled:r.enabled&&!(section==='donate'&&r.readOnly),publicReadOnly:r.readOnly===true,
    aidIntakeOpen:r.intakeOpen??r.enabled,proposalIntakeOpen:r.proposalIntakeOpen??r.enabled,
    projectFilters:r.readOnly?projectFilters.filter(option=>option.id==='all'||option.id==='closed'):projectFilters,hasAvailableDonation:section==='donate'&&listed.some(item=>item.canDonate),
    voteChoices:r.voteChoices,aidKinds:r.aidKinds,aidOptions:Object.entries(r.aidKinds).map(([id,label])=>({id,label:categoryNames[id]||label})),
    aidProjectOptions:isAid(section)?(r.intakeOpen===false?listed:[matchingOption,...listed]):this.data.aidProjectOptions,ready:true});
  }catch(error){if(live())this.setData(error.code==='NOT_FOUND'?{ready:true,enabled:false,homeOverview:null,listed:[],hasMore:false}:{error:error.message});}
  finally{if(live())this.setData({loading:false});}
 },
 failProjectMedia(e){this.setData({['mediaFailed.'+e.currentTarget.dataset.id]:true});},
 chooseProjectCategory(e){
  const id=e.currentTarget.dataset.id;
  if(!categoryOptions.some(item=>item.id===id))return;
  return this.setProjectCategory(this.data.projectCategory===id?'':id);
 },
 pickProjectCategory(e){
  const option=categoryOptions[Number(e.detail.value)];
  if(option)return this.setProjectCategory(option.id);
 },
 setProjectCategory(projectCategory){
  if(this.data.projectCategory===projectCategory)return;
  this.setData({projectCategory});
  return this.updateProjectFilters(this.data.projectStatus,this.data.projectKeyword);
 },
 chooseLedgerPeriod(e){
  const period=ledgerPeriods[Number(e.detail.value)];if(!period||period.id===this.data.ledgerPeriod)return;
  this.setData({ledgerPeriod:period.id,ledgerPeriodLabel:period.label});
  return this.reloadStatements();
 },
 chooseLedgerProject(e){
  const selected=this.data.ledgerProjectOptions[Number(e.detail.value)];
  if(!selected||selected.id===(this.data.detailId||this.data.ledgerProjectId))return;
  if(this.data.detailId){
   this.version++;this.setData({detailId:'',detail:null,detailLoading:false,detailError:''});
  }
  this.setData({ledgerProjectId:selected.id,ledgerProjectLabel:selected.title});
  return this.reloadStatements(false);
 },
 async loadLedgerProjects(page=1){
  if(!Number.isInteger(page))page=1;
  if(this.data.section!=='ledger'||this.data.ledgerProjectsBusy)return;
  const version=this.listVersion;
  const live=()=>!this.disposed&&version===this.listVersion&&this.data.section==='ledger';
  this.setData({ledgerProjectsBusy:true,ledgerProjectsError:''});
  try{
   const result=await api.request('GET',root+'/projects?section=ledger&page='+page);
   if(live())this.setData({ledgerProjectOptions:merge(page===1?[{id:'',title:'全部项目'}]:this.data.ledgerProjectOptions,result.items.map(({id,title})=>({id,title}))),ledgerProjectMore:result.hasMore,ledgerProjectPage:page});
  }catch(error){if(live())this.setData({ledgerProjectsError:error.message});}
  finally{if(live())this.setData({ledgerProjectsBusy:false});}
 },
 moreLedgerProjects(){return this.loadLedgerProjects(this.data.ledgerProjectPage+1);},
 reloadStatements(keepTotals=true){
  this.statementVersion=(this.statementVersion||0)+1;
  const overview=keepTotals?{statementTotals:this.data.statementTotals,statementMeta:this.data.statementMeta}:{};
  this.setData({...emptyStatements,...overview});
  return this.loadStatements();
 },
 showBalanceMeaning(){
  wx.showModal({title:'余额怎么理解',content:'未承诺余额是尚未分配到具体用途的款项。承诺待拨付是已安排给具体用途、尚未实际付出的款项。两项相加是当前总余额。',showCancel:false});
 },
 showLedgerRules(){wx.showModal({title:'资金管理说明',content:'资金由合作公益机构管理。总余额为累计收入减去已公示的支出与退款，含待拨付承诺。时间筛选用于流水，余额及累计金额按所选项目汇总。',showCancel:false});},
 showDonorDirectory(){
  const url=this.data.statementMeta?.partnerUrl;
  if(url){
   wx.showModal({title:'捐助名册',content:'经本人同意的捐助名册由接收机构公示。可复制机构公示链接查询。',
    confirmText:'复制链接',success:result=>{if(result.confirm)this.copyLink({currentTarget:{dataset:{url}}});}});
   return;
  }
  const canChoose=this.data.ledgerProjectOptions.length>1;
  wx.showModal({title:'捐助名册',content:canChoose?'请选择项目，再从接收机构的公示渠道查询捐助名册。':'暂无可查询的机构公示渠道。',
   showCancel:canChoose,confirmText:canChoose?'去选项目':'知道了',
   success:result=>{if(result.confirm&&canChoose)wx.pageScrollTo({selector:'#ledger-pickers',duration:180});}});
 },
 showPublicEvidence(){
  const {statements,statementOpen}=this.data;
  const firstEvidence=statements.find(item=>item.evidenceUrl);
  const scroll=()=>wx.pageScrollTo({selector:'#ledger-statement-list',duration:180});
  if(firstEvidence&&!statementOpen)this.setData({statementOpen:firstEvidence.id},scroll);
  else scroll();
 },
 toggleProjectSearch(){this.setData({projectSearchOpen:!this.data.projectSearchOpen});},
 projectSearchInput(e){this.setData({searchText:e.detail.value});},
 applyProjectSearch(){return this.updateProjectFilters(this.data.projectStatus,this.data.searchText.trim());},
 chooseProjectStatus(e){return this.updateProjectFilters(e.currentTarget.dataset.id,this.data.projectKeyword);},
 clearProjectSearch(){this.setData({searchText:''});return this.updateProjectFilters(this.data.projectStatus,'');},
 updateProjectFilters(projectStatus,projectKeyword){
  if(!['projects','donate','oversight'].includes(this.data.section)||!projectFilters.some(item=>item.id===projectStatus))return;
  this.listVersion=(this.listVersion||0)+1;
  this.setData({projectStatus,projectKeyword,ready:false,loading:false,listed:[],page:1,hasMore:false,hasAvailableDonation:false});
  return this.loadProjects();
 },
 async loadStatements(page=1){
  if(this.data.section!=='ledger'||this.data.statementsBusy)return;
  if(!Number.isInteger(page))page=1;
  const {ledgerKind,detailId,ledgerProjectId,ledgerPeriod}=this.data,version=this.statementVersion;
  const projectId=detailId||ledgerProjectId;
  const live=()=>!this.disposed&&version===this.statementVersion&&this.data.section==='ledger';
  this.setData({statementsBusy:true,statementsError:''});
  try{
   const r=await api.request('GET',root+'/ledger?page='+page+(projectId?'&projectId='+projectId:'')+'&period='+ledgerPeriod+(ledgerKind==='all'?'':'&kind='+ledgerKind));
   if(!live())return;
   const totals=r.totals&&Object.fromEntries(Object.entries(r.totals).map(([key,value])=>[key,money(value)]));
   const statements=r.items.map(item=>({...item,icon:ledgerIcons[item.kind],label:ledgerLabels[item.kind],
    amount:(item.kind==='receipt'?'+':['expense','refund'].includes(item.kind)?'−':'')+'¥'+money(item.amountCents)}));
   const metadata=r.metadata?{...r.metadata,currentBalance:money(r.metadata.currentBalanceCents)}:null;
   this.setData({enabled:r.enabled,publicReadOnly:r.readOnly===true,statementTotals:totals,statementMeta:metadata,statements:merge(page===1?[]:this.data.statements,statements),
    statementsPage:page,statementsMore:r.hasMore,statementsReady:true});
  }catch(error){if(live()){
   if(projectId&&error.code==='CHARITY_PROJECT'){
    this.setData({...emptyStatements,statementsError:error.message,ledgerProjectId:'',ledgerProjectLabel:'全部项目',
     ledgerProjectOptions:this.data.ledgerProjectOptions.filter(item=>item.id!==projectId)});
   }else this.setData({statementsError:error.message});
  }}
  finally{if(live())this.setData({statementsBusy:false});}
 },
 chooseLedgerKind(e){
  const ledgerKind=e.currentTarget.dataset.id;
  if(ledgerKind===this.data.ledgerKind||!ledgerFilters.some(item=>item.id===ledgerKind))return;
  this.statementVersion=(this.statementVersion||0)+1;
  this.setData({ledgerKind,...emptyStatements,statementTotals:this.data.statementTotals,statementMeta:this.data.statementMeta});
  return this.loadStatements();
 },
 moreEntries(){if(this.data.statementsMore)return this.loadStatements(this.data.statementsPage+1);},
 toggleStatement(e){const id=e.currentTarget.dataset.id;this.setData({statementOpen:this.data.statementOpen===id?'':id});},
 chooseFeedbackType(e){this.setFeedbackType(feedbackTypes.find(item=>item.id===e.currentTarget.dataset.id));},
 pickFeedbackType(e){this.setFeedbackType(feedbackTypes[Number(e.detail.value)]);},
 setFeedbackType(type){if(type&&!this.data.busy)this.setData({feedbackType:type.id,feedbackTypeLabel:type.label});},
 retryOversight(){
  if(this.data.error)return this.loadProjects();
  if(this.data.detailError)return this.retryDetail();
  return this.loadParticipation();
 },
 chooseFeedbackProject(e){
  const item=this.data.listed[Number(e.detail.value)];
  if(!item||item.id===this.data.detailId||this.data.busy)return;
  if(!this.data.detailId)this.rememberView();
  return this.openProjectDetail(item.id);
 },
 chooseCollectKind(e){
  const id=e.currentTarget.dataset.id;
  if(this.data.busy||!collectKinds.some(item=>item.id===id))return;
  if(id==='proposal')return this.showSection('proposal');
  const aidFor=id==='other'?'other':'self';
  if(isAid(this.data.section)){this.setData({aidFor,aidConsent:false});return;}
  this.aidRecipient=aidFor;
  return this.showSection('collect');
 },
 chooseAidProject(e){
  const next=this.data.aidProjectOptions[Number(e.detail.value)];
  if(!next||this.data.busy||next.id===this.data.detailId)return;
  if(next.id)return this.openProjectDetail(next.id);
  this.resetAidProject();
 },
 resetAidProject(){
  if(this.data.busy)return;
  this.version++;
  this.setData({detailId:'',detail:null,detailLoading:false,detailError:'',actionError:'',participationError:'',participationBusy:false,pending:false,aidSent:false});
 },
 chooseAidMethod(e){
  const id=e.currentTarget.dataset.id;
  if(aidMethods.some(item=>item.id===id)&&id!==this.data.aidMethod)this.setData({aidMethod:id,supportDetail:''});
 },
 chooseAidDistrict(e){const district=districts[Number(e.detail.value)];if(district)this.setData({regionCode:district.code,regionLabel:district.name});},
 chooseUrgency(e){const id=e.currentTarget.dataset.id;if(urgencyOptions.some(item=>item.id===id))this.setData({urgency:id});},
 aidSupportInput(e){this.setData({supportDetail:e.detail.value});},
 aidConsentInput(e){this.setData({aidConsent:e.detail.value.includes('aid')});},
 feedbackContactInput(e){this.setData({feedbackContact:e.detail.value});},
 aidProof(){
  const url=this.data.detail?.partnerUrl;
  wx.showModal({title:'证明材料',content:'按受理机构指引提交所需材料。身份证、病历等请通过机构官方渠道提供。',
   showCancel:!!url,confirmText:url?'复制公示链接':'知道了',success:result=>{if(result.confirm&&url)this.copyLink({currentTarget:{dataset:{url}}});}});
 },
 showPrivacy(){wx.navigateTo({url:'/pages/legal/index?kind=privacy'});},
 editProfile(){require('../utils/navigation').personalCenter('profile');},
 async loadMineProfile(){
  if(!api.hasSession())return;
  const owner=tabs.context(),version=this.privateVersion;
  try{
   const value=await api.request('GET','/api/v1/me/profile',null,true);
   if(this.disposed||version!==this.privateVersion||owner!==tabs.context())return;
   this.setData({profile:value,avatarImageId:value.avatarImageId||'',myUserId:owner.split(':')[0]});
   await require('../utils/personal-profile').avatar.call(this,value,owner);
  }catch{if(!this.disposed&&version===this.privateVersion&&owner===tabs.context())this.setData({profile:null,avatarSrc:''});}
 },
 chooseRecordTab(e){
  const recordTab=e.currentTarget.dataset.id;
  if(this.data.busy||recordTab===this.data.recordTab||!recordTabs.some(item=>item.id===recordTab)&&recordTab!=='follows')return;
  this.recordTarget=null;
  this.requestVersion=(this.requestVersion||0)+1;
  this.setData({recordTab,recordOpen:'',aidUpdateNote:'',actionError:'',requests:[],requestsBusy:false,requestsError:'',requestsMore:false,...emptyParticipation});
  if(['requests','supplies','collection'].includes(recordTab))return this.loadOwn('requests');
  if(participationTypes[recordTab])return this.loadOwnParticipations();
 },
 async showFootprints(){
  await this.chooseRecordTab({currentTarget:{dataset:{id:'requests'}}});
  if(this.data.section==='mine')wx.pageScrollTo({selector:'#charity-record-anchor',duration:180});
 },
 toggleRecord(e){const id=e.currentTarget.dataset.id;this.setData({recordOpen:this.data.recordOpen===id?'':id,aidUpdateNote:'',actionError:''});},
 async loadSummary(){
  if(!api.hasSession()||this.data.summaryBusy)return;
  const owner=tabs.context(),version=this.privateVersion;
  const live=()=>!this.disposed&&owner===tabs.context()&&version===this.privateVersion;
  this.setData({summaryBusy:true,summaryError:''});
  try{const data=await api.request('GET',root+'/my-summary',null,true);if(live())this.setData({mySummary:{...data,donationAmount:data.donationCents==null?'':'¥'+money(data.donationCents),volunteerTime:data.volunteerMinutes==null?'':duration(data.volunteerMinutes)}});}
  catch(error){if(live())this.setData({summaryError:error.message});}
  finally{if(live())this.setData({summaryBusy:false});}
 },
 async toggleFollow(){
  const id=this.data.detailId,version=this.version;
  if(!id||this.data.publicReadOnly||this.data.busy||this.data.participationBusy||this.data.participationError)return;
  this.setData({busy:true,actionError:''});
  let owner;
  try{
   if(!await this.login()||version!==this.version||this.disposed)return;
   this.syncAccount();owner=tabs.context();
   const result=await api.request('POST',path(id)+'/follow',{followed:!this.data.followed},true);
   if(!this.disposed&&version===this.version&&owner===tabs.context())this.setData({followed:result.followed});
  }catch(error){if(!this.disposed&&version===this.version&&owner===tabs.context()){
   if(error.code==='CHARITY_PROJECT')this.clearUnavailableProject(error);
   else this.setData({actionError:error.message});
  }}
  finally{if(!this.disposed)this.setData({busy:false});}
 },
 moreProjects(){if(this.data.hasMore)return this.loadProjects(this.data.page+1);},
 toggleAidGuide(){this.setData({showAidGuide:!this.data.showAidGuide});},
 toggleAidRules(){this.setData({showAidRules:!this.data.showAidRules});},
 openAidConsent(){wx.showModal({title:'援助申请确认',content:'我会如实填写申请。代他人申请时，我已取得对方授权。所填信息仅用于援助评估、项目匹配和沟通联络。证件、病历和收款资料按机构指引提交。',showCancel:false});},
 showDonationProjects(){wx.pageScrollTo({selector:'#donation-project-results',duration:180});},
 selectSection(e){
  const {section,project}=e.currentTarget.dataset;
  return this.showSection(section,project);
 },
 async showSection(section,project='',previous=null){
  if(this.data.busy)return;
  const activeAction=actions.find(action=>action.id===section)||collectionActions.find(action=>action.id===section);
  if((!activeAction&&section!=='home')||(section===this.data.section&&project===this.data.detailId))return;
  if(!previous)this.rememberView();
  const aidFor=previous?.aidFor||this.aidRecipient||'self';
  this.aidRecipient=null;
  const version=this.version=(this.version||0)+1;
  this.listVersion=(this.listVersion||0)+1;
  this.privateVersion=(this.privateVersion||0)+1;
  this.statementVersion=(this.statementVersion||0)+1;
  if(!isRecords(section))this.recordTarget=null;
  this.setData({section,latestReceipt:null,activeAction:activeAction||null,detailId:'',detail:null,detailLoading:false,detailError:'',actionError:'',
   draft:'',proposalChoice:'',proposalSent:false,feedbackType:'',feedbackTypeLabel:'',feedbackContact:'',...emptyAid,aidFor,
   aidProjectOptions:[matchingOption],ledgerProjectsBusy:false,ledgerProjectsError:'',ledgerProjectOptions:[{id:'',title:'全部项目'}],ledgerProjectMore:false,
   ledgerProjectId:previous?.ledgerProjectId||'',ledgerProjectLabel:previous?.ledgerProjectLabel||'全部项目',ledgerPeriod:previous?.ledgerPeriod||'30',ledgerPeriodLabel:ledgerPeriods.find(item=>item.id===(previous?.ledgerPeriod||'30')).label,
   projectSearchOpen:!!previous?.projectKeyword,projectCategory:previous?.projectCategory||'',projectStatus:previous?.projectStatus||'all',projectKeyword:previous?.projectKeyword||'',searchText:previous?.projectKeyword||'',recordTab:previous?.recordTab||'requests',ledgerKind:previous?.ledgerKind||'all',...emptyStatements,homeOverview:null,listed:[],hasAvailableDonation:false,ready:false,loading:false,error:'',hasMore:false,page:1,
   participationBusy:false,participationError:'',showAidGuide:false,showAidRules:false,...emptyRecords,...emptyParticipationForm,...previous?.form});
  wx.pageScrollTo({scrollTop:previous?.scrollTop||0,duration:0});
  if(isRecords(section))return this.refreshRecords();
  if(section==='ledger')return Promise.all([this.loadLedgerProjects(),project?this.openProjectDetail(project):this.loadStatements()]);
  if(projectSections.has(section)||section==='proposal'){
   await this.loadProjects();
   if(project&&!this.disposed&&version===this.version)await this.openProjectDetail(project);
   if(previous&&(isAid(section)||section==='oversight')&&!this.disposed&&section===this.data.section)
    wx.pageScrollTo({scrollTop:previous.scrollTop||0,duration:0});
  }
 },
 async login(){
  if(api.hasSession())return true;
  try{await api.login({reason:'登录后可参与公益活动并查看本人记录'});return api.hasSession();}
  catch(error){if(!this.disposed)api.showError(error);return false;}
 },
 async signInForRecords(){
  if(await this.login()&&!this.disposed&&isRecords(this.data.section)){
   this.syncAccount();
   return this.refreshRecords();
  }
 },
 refreshRecords(){
  if(!api.hasSession())return;
  if(this.data.section==='collection-records')return this.loadOwn('requests');
  const records=participationTypes[this.data.recordTab]?this.loadOwnParticipations():this.loadOwn('requests');
  return Promise.all([records,this.loadOwn('follows'),this.loadSummary(),this.loadMineProfile()]);
 },
 changeDonationProject(){
  const previous=this.history?.[this.history.length-1];
  if(previous?.section==='donate'&&!previous.project)this.history.pop();
  return this.backToList(previous?.section==='donate'?previous:{});
 },
 openProject(e){
  const id=e.currentTarget.dataset.id;
  if(this.data.section==='home'||this.data.section==='mine')return this.showSection('projects',id);
  if(!id||this.data.busy||this.data.detailId)return;
  this.rememberView();
  return this.openProjectDetail(id);
 },
 openProjectDetail(detailId){
  this.version=(this.version||0)+1;
  this.statementVersion=(this.statementVersion||0)+1;
  this.setData({detailId,latestReceipt:null,detail:null,detailLoading:false,detailError:'',actionError:'',showAidGuide:false,
   draft:this.data.section==='oversight'||isAid(this.data.section)?this.data.draft:'',aidSent:false,voteChoice:'',followed:false,alreadyVoted:'',voteReviewState:'',pending:false,
   participationBusy:false,participationError:'',...emptyStatements,...emptyParticipationForm});
  if(!isAid(this.data.section)&&this.data.section!=='oversight')wx.pageScrollTo({scrollTop:0,duration:0});
  return this.loadDetail();
 },
 async loadDetail(page=1){
  const {detailId:id,detailLoading}=this.data;
  if(!id||detailLoading)return;
  const version=this.version;
  this.setData({detailLoading:true,detailError:''});
  try{
   const r=await api.request('GET',path(id)+'?page='+page);
   if(this.disposed||version!==this.version)return;
   if(!r.item?.id)throw Error('公益项目暂不可读');
   const detail={...projectCard(r.item,this.data.aidKinds),voteOpen:r.item.voteOpen??(r.item.status==='open'),
    voteDeadline:r.item.voteEndsAt?localDeadline(r.item.voteEndsAt):'项目结项时'};
   this.setData({detail,publicReadOnly:r.readOnly===true,...votes(this.data.voteChoices,r.item.voteTotals),
    ...expenseUsage(r.item.expensePurposes||[],r.item.expenseCents,this.data.aidKinds)});
   if(this.data.section==='ledger')await this.loadStatements();
   else if(page===1&&!r.readOnly)await this.loadParticipation();
  }catch(error){if(!this.disposed&&version===this.version){
   if(error.code==='CHARITY_PROJECT'||error.code==='CHARITY_PREPARING')this.clearUnavailableProject(error);
   else this.setData({detailError:error.message});
  }}
  finally{if(!this.disposed&&version===this.version)this.setData({detailLoading:false});}
 },
 clearUnavailableProject(error){
  const id=this.data.detailId;
  this.statementVersion=(this.statementVersion||0)+1;
  this.setData({detail:null,detailError:error.message,participationError:'',pending:false,followed:false,
   listed:this.data.listed.filter(item=>item.id!==id),
   aidProjectOptions:this.data.aidProjectOptions.filter(item=>item.id!==id),...emptyStatements});
 },
 async loadParticipation(){
  const {detailId:id,section}=this.data;
  if(!id||this.data.publicReadOnly||!['projects','collect','aid','oversight'].includes(section)||!api.hasSession()||this.data.participationBusy)return;
  const owner=tabs.context(),version=this.version,privateVersion=this.privateVersion;
  const live=()=>!this.disposed&&version===this.version&&owner===tabs.context()&&privateVersion===this.privateVersion;
  this.setData({participationBusy:true,participationError:''});
  try{
   const state=await api.request('GET',path(id)+'/participation',null,true);
   if(live())this.setData({followed:!!state.followed,alreadyVoted:state.vote,voteReviewState:state.voteReviewState,pending:state.pending.some(item=>item.kind===(isAid(section)?'aid':section))});
  }catch(error){if(live()){
   if(error.code==='CHARITY_PROJECT'||error.code==='CHARITY_PREPARING')this.clearUnavailableProject(error);
   else this.setData({participationError:error.message});
  }}
  finally{if(live())this.setData({participationBusy:false});}
 },
 retryDetail(){return this.loadDetail();},
 backToList(previous={}){
  if(this.data.busy)return;
  const {scrollTop=0,ledgerKind='all',ledgerPeriod='30',ledgerProjectId='',ledgerProjectLabel='全部项目'}=previous;
  this.version++;
  this.statementVersion=(this.statementVersion||0)+1;
  this.setData({detailId:'',detail:null,detailLoading:false,detailError:'',actionError:'',ledgerKind,ledgerPeriod,ledgerProjectId,ledgerProjectLabel,
   ledgerPeriodLabel:ledgerPeriods.find(item=>item.id===ledgerPeriod).label,participationBusy:false,participationError:'',pending:false,...emptyStatements},()=>{
   wx.pageScrollTo({scrollTop,duration:0});
  });
  if(this.data.section==='ledger')return this.loadStatements();
 },
 chooseVote(e){
  const voteChoice=e.currentTarget.dataset.id;
  if(!this.data.busy&&!this.data.alreadyVoted&&this.data.detail?.voteOpen&&this.data.voteChoices[voteChoice])this.setData({voteChoice});
 },
 aidInput(e){this.setData({aidChoice:this.data.aidOptions[Number(e.detail.value)]?.id||''});},
 proposalInput(e){this.setData({proposalChoice:this.data.aidOptions[Number(e.detail.value)]?.id||''});},
 input(e){this.setData({draft:e.detail.value});},
 async submitProposal(){
  const {busy,section,draft,proposalChoice,enabled,ready,error}=this.data;
  const reason=draft.trim(),version=this.version;
  if(busy||!ready||!enabled||this.data.proposalIntakeOpen===false||error||section!=='proposal'||!proposalChoice||reason.length<8)return;
  this.setData({busy:true,actionError:''});
  try{
   if(!await this.login()||this.disposed||this.version!==version)return;
   this.syncAccount();
   const owner=tabs.context();
   if(!await confirm('提交公益用途建议？','建议仅供获授权人员评估。建议中请勿填写个人资料或个体筹款信息。')||
     this.disposed||this.version!==version||owner!==tabs.context())return;
   const {item}=await api.request('POST',root+'/proposals',{reason,purposeCode:proposalChoice,consent:true},true,owner.split(':')[0]);
   if(!this.disposed&&this.version===version&&owner===tabs.context())
    this.setData({draft:'',proposalChoice:'',proposalSent:true,latestReceipt:{tab:'requests',id:item.id}});
  }catch(error){if(!this.disposed&&this.version===version)this.setData(error.code==='CHARITY_PREPARING'?{ready:true,enabled:false}:{actionError:error.message});}
  finally{if(!this.disposed)this.setData({busy:false});}
 },
 async participate(e){
  if(this.data.publicReadOnly||this.data.busy||this.data.detailLoading||this.data.participationBusy||this.data.participationError||this.data.pending)return;
  const action=e.currentTarget.dataset.action,id=this.data.detailId,version=this.version;
  const data=this.data,aid=isAid(data.section),kind=aid?'aid':data.section;
  const reason=data.draft.trim();
  const payload=action==='vote'?{choice:data.voteChoice}:aid?
   {kind,reason:data.aidChoice,aidFor:data.aidFor,aidMethod:data.aidMethod,description:reason,regionCode:data.regionCode,urgency:data.urgency,supportDetail:data.supportDetail.trim(),consent:data.aidConsent}:
   {kind,reason,feedbackType:data.feedbackType,contact:data.feedbackContact.trim(),consent:true};
  if(aid){
   if(!data.ready||!data.enabled||!id&&data.aidIntakeOpen===false||data.error||data.detailError||data.aidSent||!payload.reason||!payload.regionCode||!payload.consent||payload.supportDetail.length<2||reason.length<8||id&&(!data.detail?.aidRegion||data.detail.status!=='open'))return;
  }else if(!id||!data.detail||action==='vote'&&(!payload.choice||!data.detail.voteOpen||data.alreadyVoted)||kind==='oversight'&&(!payload.feedbackType||reason.length<8))return;
  this.setData({busy:true,actionError:''});
  try{
   if(!await this.login()||version!==this.version||this.disposed)return;
   this.syncAccount();
   const owner=tabs.context();
   const text=action==='vote'?'每个账号在本项目限投一票。结果作为公益用途参考。':
    kind==='aid'&&payload.aidFor==='other'?'请确认已经取得对方授权。不要提交对方的证件、病历或联系方式。':
    '记录仅供本人和获授权人员处理。请通过合作机构的官方渠道提供必要证明。';
   if(!await confirm(action==='vote'?'确认投票':'确认提交',text)||version!==this.version||owner!==tabs.context()||this.disposed)return;
   const result=await api.request('POST',aid&&!id?root+'/aid-requests':path(id)+'/'+action,payload,true,owner.split(':')[0]);
   if(this.disposed||version!==this.version||owner!==tabs.context())return;
   if(action==='vote')this.setData({alreadyVoted:payload.choice,voteReviewState:result.item.reviewState});
   else this.setData({draft:'',feedbackContact:'',...emptyAid,pending:!!id,aidSent:aid,latestReceipt:{tab:'requests',id:result.item.id}});
   wx.showToast({title:action==='vote'?'投票已提交':'已提交，可在我的爱心查看',icon:'none'});
   return this.loadDetail();
  }catch(error){if(!this.disposed&&version===this.version){
   if(aid&&error.code==='CHARITY_PREPARING'){this.setData({ready:true,enabled:false});return;}
   if(id&&error.code==='CHARITY_PROJECT'){this.clearUnavailableProject(error);return;}
   this.setData({actionError:error.message});
   if(['CHARITY_ALREADY_VOTED','CHARITY_VOTE_ENDED','CHARITY_REQUEST_PENDING','CHARITY_CLOSED','CHARITY_AID_UNAVAILABLE'].includes(error.code))return this.loadDetail();
  }}
  finally{if(!this.disposed)this.setData({busy:false});}
 },
 async loadOwn(kind,page=1){
  const records=kind==='requests',field=recordField(kind),busy=field+'Busy';
  if(!field||this.data[busy]||!api.hasSession())return;
  const owner=tabs.context(),version=this.privateVersion,requestVersion=this.requestVersion;
  const live=()=>!this.disposed&&owner===tabs.context()&&version===this.privateVersion&&(!records||requestVersion===this.requestVersion);
  this.setData({[busy]:true,[field+'Error']:''});
  try{
   const scope=records?(this.data.section==='collection-records'?'collection':(['supplies','collection'].includes(this.data.recordTab)?this.data.recordTab:'all')):'';
   const r=await api.request('GET',root+'/my-'+kind+'?page='+page+(scope?'&scope='+scope:''),null,true);
   if(!live())return;
   const linked=records&&page===1?await this.loadRecordTarget(this.data.recordTab,'my-requests',owner):null;
   const items=linked?[linked,...r.items.filter(item=>item.id!==linked.id)]:r.items;
   if(live())this.setData({...(linked?{recordOpen:linked.id}:{}),[field]:merge(page===1?[]:this.data[field],items.map(item=>kind==='follows'?projectCard(item,this.data.aidKinds):({...item,date:date(item.createdAt),month:date(item.createdAt).slice(0,7),
    coverCategory:categoryNames[item.reason]?item.reason:categoryNames[item.purposeCode]?item.purposeCode:'',
    categoryLabel:categoryNames[item.reason]||'',feedbackLabel:feedbackTypes.find(type=>type.id===item.details?.feedbackType)?.label,
    label:item.label||this.data.aidKinds[item.reason]||item.reason,
    timeline:(item.timeline||[]).map(event=>({...event,label:labels[event.action],date:date(event.createdAt)})),
    statusText:labels[item.status],statusTone:recordTones[item.status]||'neutral'}))),[field+'Page']:page,[field+'More']:r.hasMore});
  }catch(error){if(live())this.setData({[field+'Error']:error.message});}
  finally{if(live())this.setData({[busy]:false});}
 },
 retryOwn(e){return this.loadOwn(e.currentTarget.dataset.kind);},
 moreOwn(e){const kind=e.currentTarget.dataset.kind,field=recordField(kind);return this.loadOwn(kind,(this.data[field+'Page']||1)+1);},
 async loadRecordTarget(tab,route,owner){
  const target=this.recordTarget;
  if(target?.tab!==tab||this.data.recordTab!==tab)return null;
  const response=await api.request('GET',root+'/'+route+'/'+encodeURIComponent(target.id),null,true,owner.split(':')[0]);
  return response.item?.id===target.id?response.item:null;
 },
 showAllRecords(){
  this.recordTarget=null;
  return participationTypes[this.data.recordTab]?this.loadOwnParticipations():this.loadOwn('requests');
 },
 openLatestReceipt(){
  const receipt=this.data.latestReceipt;
  if(!api.hasSession()||!recordIdValid(receipt?.id))return;
  wx.navigateTo({url:'/charity/index?tab='+receipt.tab+'&recordId='+encodeURIComponent(receipt.id),
   fail:()=>wx.showToast({title:'暂时无法打开办理记录，请重试',icon:'none'})});
 },
 copyRecordNumber(e){
  const id=e.currentTarget.dataset.id;
  if(recordIdValid(id)&&[...this.data.requests,...this.data.ownParticipations].some(item=>item.id===id))
   wx.setClipboardData({data:id});
 },
 async loadOwnParticipations(page=1){
  const {recordTab,ownParticipationBusy}=this.data,kind=participationTypes[recordTab];
  if(!kind||ownParticipationBusy||!api.hasSession())return;
  if(!Number.isInteger(page))page=1;
  const owner=tabs.context(),version=this.privateVersion,requestVersion=this.requestVersion;
  const live=()=>!this.disposed&&owner===tabs.context()&&this.privateVersion===version&&this.requestVersion===requestVersion&&this.data.recordTab===recordTab;
  this.setData({ownParticipationBusy:true,ownParticipationError:''});
  try{
   const r=await api.request('GET',root+'/my-participation?kind='+kind+'&page='+page,null,true);
   if(!live())return;
   const linked=page===1?await this.loadRecordTarget(recordTab,'my-participation',owner):null;
   const items=linked?.kind===kind?[linked,...r.items.filter(item=>item.id!==linked.id)]:r.items;
   if(live())this.setData({ownParticipations:merge(page===1?[]:this.data.ownParticipations,items.map(item=>({...item,date:date(item.createdAt),
    statusText:participationLabels[item.status],verifiedValue:item.status==='verified'?(kind==='donation'?'¥'+money(item.amountCents):duration(item.minutes)):''}))),
    ownParticipationPage:page,ownParticipationMore:r.hasMore});
  }catch(error){if(live())this.setData({ownParticipationError:error.message});}
  finally{if(live())this.setData({ownParticipationBusy:false});}
 },
 moreParticipations(){if(this.data.ownParticipationMore)return this.loadOwnParticipations(this.data.ownParticipationPage+1);},
 startParticipation(e){
  const kind=e.currentTarget.dataset.kind;
  if(this.data.busy||kind!=='donation'&&kind!=='volunteer')return;
  this.setData({...emptyParticipationForm,claimKind:this.data.claimKind===kind?'':kind,actionError:''});
 },
 claimReferenceInput(e){this.setData({claimReference:e.detail.value});},
 claimNoteInput(e){this.setData({claimNote:e.detail.value});},
 claimConsentInput(e){this.setData({claimConsent:e.detail.value.includes('claim')});},
 async submitParticipation(){
  const {busy,detail,claimKind,claimReference,claimNote,claimConsent,claimSent,enabled,publicReadOnly}=this.data;
  if(busy||publicReadOnly||!enabled||!detail||claimSent||!claimConsent||claimNote.trim().length<4||
   !(claimKind==='donation'?detail.canClaimDonation&&claimReference.trim():claimKind==='volunteer'&&detail.volunteerOpen))return;
  const version=this.version;
  this.setData({busy:true,actionError:''});
  let owner;
  try{
   if(!await this.login()||this.disposed||this.version!==version)return;
   this.syncAccount();owner=tabs.context();
   const {item}=await api.request('POST',root+'/my-participation',{projectId:detail.id,kind:claimKind,consent:true,note:claimNote.trim(),
    ...(claimKind==='donation'?{reference:claimReference.trim()}:{})},true,owner.split(':')[0]);
   if(!this.disposed&&this.version===version&&tabs.context()===owner)
    this.setData({...emptyParticipationForm,claimKind,claimSent:true,latestReceipt:{tab:claimKind==='donation'?'donations':'volunteer',id:item.id}});
  }catch(error){if(!this.disposed&&this.version===version&&tabs.context()===owner){
   if(error.code==='CHARITY_PROJECT')this.clearUnavailableProject(error);
   else this.setData(error.code==='CHARITY_PREPARING'?{enabled:false,actionError:error.message}:{actionError:error.message});
  }}
  finally{if(!this.disposed)this.setData({busy:false});}
 },
 aidUpdateInput(e){this.setData({aidUpdateNote:e.detail.value});},
 async updateAid(e){
  const {id,action}=e.currentTarget.dataset,item=this.data.requests.find(record=>record.id===id);
  if(!item||!api.hasSession()||this.data.busy||!['supplemented','confirmed','delivery_issue'].includes(action))return;
  const note=this.data.aidUpdateNote.trim(),owner=tabs.context(),version=this.privateVersion,confirmed=action==='confirmed';
  if(!confirmed&&note.length<8)return;
  const live=()=>!this.disposed&&tabs.context()===owner&&this.privateVersion===version;
  this.setData({busy:true,actionError:''});
  try{
   if(confirmed&&!await confirm('确认已收到援助？','请按实际收到的资金、物资或服务确认。如有出入，可先提交交付问题。'))return;
   if(!live())return;
   await api.request('POST',root+'/my-requests/'+id+'/update',{action,revision:item.revision,...(confirmed?{confirmed:true}:{note})},true,owner.split(':')[0]);
   if(live()){this.setData({aidUpdateNote:''});this.recordTarget={tab:this.data.recordTab,id};await this.loadOwn('requests');}
  }catch(error){if(live()){this.setData({actionError:error.message});if(error.code==='CHARITY_REVIEW_CHANGED')await this.loadOwn('requests');}}
  finally{if(!this.disposed)this.setData({busy:false});}
 },
 async withdrawParticipation(e){
  const item=this.data.ownParticipations.find(record=>record.id===e.currentTarget.dataset.id);
  if(!item||!api.hasSession()||this.data.busy)return;
  const owner=tabs.context(),version=this.privateVersion;
  const live=()=>!this.disposed&&tabs.context()===owner&&this.privateVersion===version;
  this.setData({busy:true,actionError:''});
  try{
   if(!await confirm('撤回这条参与记录？','撤回后机构将停止处理本条申请。')||!live())return;
   await api.request('POST',root+'/my-participation/'+item.id+'/withdraw',{revision:item.revision},true,owner.split(':')[0]);
   if(live()){this.recordTarget={tab:this.data.recordTab,id:item.id};await this.loadOwnParticipations();}
  }catch(error){if(live())this.setData({actionError:error.message});}
  finally{if(!this.disposed)this.setData({busy:false});}
 },
 async withdraw(e){
  if(this.data.busy||!api.hasSession())return;
  const owner=tabs.context(),id=e.currentTarget.dataset.id;
  this.setData({busy:true,actionError:''});
  try{
   if(await confirm('撤回这条公益记录？','待处理记录撤回后将不再受理。')&&owner===tabs.context()&&!this.disposed){
    await api.request('POST',root+'/my-requests/'+id+'/withdraw',{},true,owner.split(':')[0]);
    if(!this.disposed&&owner===tabs.context()){
     this.setData({requests:this.data.requests.map(item=>item.id===id?{...item,status:'withdrawn',statusText:labels.withdrawn}:item)});
     this.recordTarget={tab:this.data.recordTab,id};await this.loadOwn('requests');
    }
   }
  }catch(error){if(!this.disposed&&owner===tabs.context())this.setData({actionError:error.message});}
  finally{if(!this.disposed)this.setData({busy:false});}
 },
 copyLink(e){
  const data=e.currentTarget.dataset.url;
  if(data)wx.setClipboardData({data,fail:()=>wx.showToast({title:'暂时无法复制链接，请重试',icon:'none'})});
 }
});
