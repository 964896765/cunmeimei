'use strict';
let homePage=1,homeReportPage=1,homeAdvertiserPage=1,homeGeneration=0;
const homeKinds={news:'同城资讯',banner:'平台轮播',ad:'广告轮播'};
function homeField(root,label,key,value='',type='text'){
 const wrapper=cell('label',label),input=document.createElement(type==='textarea'?'textarea':type==='select'?'select':'input');input.name=key;
 if(!['textarea','select'].includes(type))input.type=type;
 if(type!=='select')input.value=value??'';
 wrapper.append(input);root.append(wrapper);return input;
}
function homePager(id,page,total,change){const root=el(id);root.replaceChildren(cell('span','第 '+page+' 页'+(total===null?'':' · 共 '+total+' 条')));if(page>1)root.append(button('上一页',()=>change(page-1)));if(total===null||page*20<total)root.append(button('下一页',()=>change(page+1)));}
function homeEditor(entry,cities){
 const root=el('home-editor');root.replaceChildren();if(!canRole('operator')){root.append(cell('p','业务核验角色可查看内容；创建和发布需运营角色。','muted'));return;}
 const form=document.createElement('form');form.className='home-editor-grid';const fields={};
 const kind=fields.kind=homeField(form,'内容类型','kind','','select');for(const [value,name]of Object.entries(homeKinds)){const option=cell('option',name);option.value=value;kind.append(option);}kind.value=entry?.kind||'news';
 const city=fields.cityCode=homeField(form,'浏览城市（资讯可选全平台）','cityCode','','select');for(const c of [{code:'',name:'全平台通用'},...cities]){const option=cell('option',c.name+' '+c.code);option.value=c.code;city.append(option);}city.value=entry?.cityCode||'';
 for(const [key,label,type]of [['title','标题（2–80字）','text'],['summary','摘要（最多240字）','textarea'],['body','资讯正文（最多8000字）','textarea'],['sourceName','资讯原始来源名称','text'],['sourceUrl','资讯原始来源HTTPS链接','url'],['targetId','轮播关联的公开信息ID','text'],['imageId','轮播图片ID（须属于关联信息）','text'],['advertiserId','广告主档案ID（广告必填）','text'],['priority','展示排序（0–100，数字越大越靠前）','number'],['startsAt','排期开始','datetime-local'],['endsAt','排期结束','datetime-local']])fields[key]=homeField(form,label,key,entry?.[key]||'',type);
 for(const key of ['startsAt','endsAt']){const time=entry?.[key]?Date.parse(entry[key]):Date.now()+(key==='endsAt'?7*86400000:0);fields[key].value=new Date(time-new Date(time).getTimezoneOffset()*60000).toISOString().slice(0,16);}
 fields.priority.value=entry?.priority||0;fields.priority.min=0;fields.priority.max=100;fields.title.maxLength=80;fields.summary.maxLength=240;fields.body.maxLength=8000;
 const references=document.createElement('details');references.className='home-references';references.append(cell('summary','查看或手动填写关联编号'));for(const key of ['targetId','imageId','advertiserId'])references.append(fields[key].parentElement);form.append(references);
 const picker=document.createElement('div');picker.className='home-target-picker';const search=homeField(picker,'搜索已审核公开信息','targetSearch');search.maxLength=80;const target=homeField(picker,'选择轮播落地信息','targetChoice','','select'),image=homeField(picker,'选择该信息已审核的图片','imageChoice','','select'),advertiser=homeField(picker,'选择该发布者有效的广告主体','advertiserChoice','','select'),note=cell('p','','muted'),preview=document.createElement('img');preview.className='content-preview';preview.alt='轮播图片预览';preview.hidden=true;
 const nav=cell('div','','actions');let candidates=[],targetPage=1,targetVersion=0;
 const option=(select,value,label)=>{const node=cell('option',label);node.value=value;select.append(node);};
 function chooseImage(){fields.imageId.value=image.value;preview.hidden=!image.value;if(image.value)preview.src='/admin/api/media/'+encodeURIComponent(image.value);}
 function chooseAdvertiser(){fields.advertiserId.value=advertiser.value;}
 function choices(keep){const item=candidates.find(x=>x.id===target.value);image.replaceChildren();advertiser.replaceChildren();option(image,'','请选择已审核图片');option(advertiser,'','请选择有效广告主体');if(!item){if(!keep)for(const key of ['targetId','imageId','advertiserId'])fields[key].value='';preview.hidden=true;return;}if(!keep){fields.targetId.value=item.id;fields.imageId.value='';fields.advertiserId.value='';}for(const id of item.image_ids||[])option(image,id,'图片 '+((item.image_ids||[]).indexOf(id)+1)+' · '+id.slice(-8));for(const a of item.advertisers||[])option(advertiser,a.id,a.name);image.value=fields.imageId.value;advertiser.value=fields.advertiserId.value;if(!keep&&item.image_ids?.length===1)image.value=item.image_ids[0];if(!keep&&item.advertisers?.length===1)advertiser.value=item.advertisers[0].id;chooseImage();chooseAdvertiser();note.textContent=!(item.image_ids||[]).length?'此信息没有已审核图片，不能用于广告。':kind.value==='ad'&&!(item.advertisers||[]).length?'该发布者没有有效广告主体，请先完成主体核验。':'选择后仍须逐项核对原图、正文和广告证明。';}
 async function loadTargets(page=1){const version=++targetVersion;note.textContent='正在读取已审核信息…';try{const data=await api('/admin/api/home-targets?cityCode='+encodeURIComponent(city.value)+'&q='+encodeURIComponent(search.value)+'&page='+page);if(version!==targetVersion||!form.isConnected)return;candidates=data.items;targetPage=page;target.replaceChildren();option(target,'','请选择已审核公开信息');for(const item of candidates)option(target,item.id,item.title+' · '+item.district+' · '+item.id.slice(-8));target.value=fields.targetId.value;choices(true);nav.replaceChildren();if(page>1)nav.append(button('上一页信息',()=>loadTargets(targetPage-1)));if(data.hasMore)nav.append(button('下一页信息',()=>loadTargets(targetPage+1)));note.textContent=candidates.length?'仅列出当前城市有效的公开信息，选择后核对原图与证明。':'没有符合条件的已审核信息，请更换关键词或城市。';}catch(error){if(version===targetVersion)note.textContent='读取失败：'+error.message;}}
 target.addEventListener('change',()=>choices(false));image.addEventListener('change',chooseImage);advertiser.addEventListener('change',chooseAdvertiser);picker.append(button('查询已审核信息',()=>loadTargets()),note,preview,nav);form.append(picker);
 const sync=()=>{for(const key of ['body','sourceName','sourceUrl'])fields[key].parentElement.hidden=kind.value!=='news';for(const key of ['targetId','imageId'])fields[key].parentElement.hidden=kind.value==='news';fields.advertiserId.parentElement.hidden=kind.value!=='ad';references.hidden=picker.hidden=kind.value==='news';advertiser.parentElement.hidden=kind.value!=='ad';if(kind.value!=='news')loadTargets();};kind.addEventListener('change',sync);city.addEventListener('change',()=>{if(kind.value!=='news'){for(const key of ['targetId','imageId','advertiserId'])fields[key].value='';loadTargets();}});sync();
 const save=cell('button',entry?'保存修改并重新审核':'保存新草稿');save.type='submit';form.append(save);form.append(button('清空编辑器',async()=>homeEditor(null,cities)));form.addEventListener('submit',async event=>{event.preventDefault();save.disabled=true;try{
  const v=Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,input.value]));v.priority=Number(v.priority);v.startsAt=new Date(v.startsAt).toISOString();v.endsAt=new Date(v.endsAt).toISOString();
  if(v.kind==='news'){v.targetId=null;v.imageId=null;v.advertiserId=null;}else{v.body='';v.sourceName='';v.sourceUrl='';if(v.kind!=='ad')v.advertiserId=null;}
  if(entry)v.revision=entry.revision;
  await api('/admin/api/home-content'+(entry?'/'+entry.id:''),entry?'PUT':'POST',v);notify('草稿已保存，尚未公开。');await loadHomeConsole();
 }catch(error){notify(error.message);}finally{save.disabled=false;}});root.append(form);
}
async function loadHomeConsole(){
 const generation=++homeGeneration;try{
  const [data,reports,advertisers,cities]=await Promise.all([api('/admin/api/home-content?page='+homePage),api('/admin/api/home-reports?page='+homeReportPage),api('/admin/api/home-advertisers?page='+homeAdvertiserPage),api('/admin/api/home-cities')]);if(generation!==homeGeneration)return;
  homeEditor(null,cities.items||[]);
  const list=el('home-content-list'),previews=cell('div','','home-banner-previews'),detail=cell('div','','directory-detail');
  list.replaceChildren();
  function inspect(entry){
   const card=cell('div');
   detail.replaceChildren(button('关闭详情',()=>detail.replaceChildren()),cell('h3',entry.title),
    cell('p',(entry.sourceName||entry.summary||'')+' · '+homeKinds[entry.kind],'muted'),card);
   if(!canRole('operator'))return;
   card.append(button('编辑草稿',()=>{homeEditor(entry,cities.items);el('home-editor-panel').open=true;el('home-editor').scrollIntoView({block:'start',behavior:'auto'});}));
   const checks={};for(const [key,label]of [['textReviewed','已核查正文及内容规则'],['imagesReviewed','已检查原始图片和使用权'],['sourceReviewed','已核查资讯来源、日期与引用范围'],['advertisingReviewed','已核查本条广告内容与证明']]){const labelNode=cell('label',label),input=document.createElement('input');input.type='checkbox';labelNode.prepend(input);card.append(labelNode);checks[key]=input;}
   card.append(button('核查后发布',async()=>{const reason=await adminPrompt('填写实际审核依据（至少8字，不含敏感证件号）');if(!reason)return;await api('/admin/api/home-content/'+entry.id+'/review','POST',{revision:entry.revision,status:'published',reason,...Object.fromEntries(Object.entries(checks).map(([key,input])=>[key,input.checked]))});notify('内容已审核，按排期展示。');await loadHomeConsole();}));
   card.append(button('立即停止展示',async()=>{const reason=await adminPrompt('填写停止展示的原因（至少8字）');if(!reason)return;await api('/admin/api/home-content/'+entry.id+'/review','POST',{revision:entry.revision,status:'disabled',reason});await loadHomeConsole();},true));
  }
  for(const entry of data.items.filter(x=>x.status==='published'&&x.kind==='banner'&&x.imageId).slice(0,2)){
   const card=cell('figure','','home-banner-preview'),img=cell('img');img.alt=entry.title;
   img.src='/admin/api/media/'+encodeURIComponent(entry.imageId)+'?size=thumb';
   card.append(img,cell('figcaption',entry.title),button('查看轮播',()=>inspect(entry)));previews.append(card);
  }
  if(previews.children.length)list.append(previews);
  if(data.items.length)table(list,['标题','内容类型','状态','开始时间','结束时间','操作'],data.items,entry=>[
   entry.title,homeKinds[entry.kind],recordChip(entry.status),shortDate(entry.startsAt),shortDate(entry.endsAt),
   button('查看或处理',()=>inspect(entry))
  ]);
  else workspaceNotice(list,'暂无首页内容记录。');
  list.append(detail);
  homePager('home-content-pages',homePage,data.total,page=>{homePage=page;return loadHomeConsole();});
  renderItems('home-report-list',reports.items,(root,report)=>{
   const state={pending:'待核查',resolved:'已处理',rejected:'未采纳'}[report.status];
   const card=row(root,report.title,state);
   card.append(button('打开纠错原单',()=>reportDirectory.open(report.id)));
  });
  homePager('home-report-pages',homeReportPage,reports.total,page=>{homeReportPage=page;return loadHomeConsole();});
  const advertiserRoot=el('home-advertiser-editor');advertiserRoot.replaceChildren();if(canRole('operator'))advertiserRoot.append(button('创建待核验广告主档案',async()=>{const userId=await adminPrompt('广告主本人账号ID'),name=await adminPrompt('主体名称'),reference=await adminPrompt('实际材料工单引用（不填证件号）');if(userId&&name&&reference){await api('/admin/api/home-advertisers','POST',{userId,name,reference});await loadHomeConsole();}}));
  renderItems('home-advertiser-list',advertisers.items,(root,a)=>{const card=row(root,a.name,a.id+' · '+a.status+' · 账号 '+a.user_id,'材料引用 '+a.evidence_reference+' · 核验到期 '+(a.valid_until||'尚未核验'));if(canRole('verifier'))for(const status of ['verified','revoked'])card.append(button(status==='verified'?'完成主体核验':'撤销主体核验',async()=>{const reason=await adminPrompt('填写实际核查依据（至少8字）'),validUntil=await adminPrompt('材料真实有效期 YYYY-MM-DD');if(reason&&(validUntil||status==='revoked')&&await adminConfirm('已实际核验主体与材料，确认记录本次结果？')){const publicResponse=await adminPrompt('填写给申请者的主体核验答复（至少8字，不含内部材料或个人号码）');if(!publicResponse)return;await api('/admin/api/home-advertisers/'+a.id,'POST',{revision:a.revision,status,reason,validUntil,manuallyVerified:true,publicResponse});await loadHomeConsole();}},status==='revoked'));});
  homePager('home-advertiser-pages',homeAdvertiserPage,advertisers.items.length===20?null:(homeAdvertiserPage-1)*20+advertisers.items.length,page=>{homeAdvertiserPage=page;return loadHomeConsole();});
 }catch(error){el('home-content-list').replaceChildren(cell('p','首页管理读取失败：'+error.message));}
}
if(!el('dashboard').hidden)loadHomeConsole();
function renderHomeTask(root,kind,id,d){
 if(kind==='homecontent'){
  root.append(cell('p',homeKinds[d.kind]+' · '+(d.cityCode||'全平台')+' · '+d.startsAt+' 至 '+d.endsAt));root.append(cell('p',d.summary));root.append(cell('p',d.body));if(d.sourceUrl){const link=cell('a','打开原始来源：'+d.sourceName);link.href=d.sourceUrl;link.target='_blank';link.rel='noopener noreferrer';root.append(link);}if(d.imageId){const image=document.createElement('img');image.src='/admin/api/media/'+d.imageId;image.alt='待核查原始图片';image.className='content-preview';root.append(image);}
  if(!canRole('operator'))return;
  const checks={};for(const [key,label]of [['textReviewed','已核查正文与业务规则'],['imagesReviewed','已核查原图与使用权'],['sourceReviewed','已核查原始来源和日期'],['advertisingReviewed','已核查本条广告证明']]){const wrapper=cell('label',label),input=document.createElement('input');input.type='checkbox';wrapper.prepend(input);root.append(wrapper);checks[key]=input;}
  root.append(button('核查后发布首页内容',async()=>{const reason=await adminPrompt('实际审核依据（至少8字）');if(!reason)return;await api('/admin/api/home-content/'+id+'/review','POST',{status:'published',revision:d.revision,reason,...Object.fromEntries(Object.entries(checks).map(([key,input])=>[key,input.checked]))});root.replaceChildren();await reload();}));
 }else{
  renderReportVersions(root,id,'home',async()=>{root.replaceChildren();await reload();});
 }
}

async function renderReportVersions(root,id,source,after){
 const session=csrf,section=cell('section','','report-version-context'),home=source==='home';
 const live=()=>session===csrf&&section.isConnected;
 root.append(section);
 const path=(home?'/admin/api/home-reports/':'/admin/api/industry/reports/')+encodeURIComponent(id);
 let loading=false;
 async function load(){
  workspaceNotice(section,'正在读取原文与当前版本…');
  try{
   const {item}=await api(path);
   if(!live())return;
   const currentStatus=home?item.contentStatus:item.entryStatus;
   const currentRevision=home?item.contentRevision:item.entryRevision;
   section.replaceChildren(cell('p','用户说明 '+item.reason));
   if(item.reported)appendVersion('提交时的公开版本',item.reported,item.sourceRevision);
   else section.append(cell('p','这条记录未保存提交时的版本，可核对当前原文。','muted'));
   const labels={draft:'草稿',pending:'待审核',published:'已发布',disabled:'已停止展示',closed:'已结束',rejected:'未通过'};
   appendVersion('当前原文 · '+labels[currentStatus],item.current,currentRevision,item.sourceRevision!==currentRevision);
   const decidedAt=item.decidedAt||item.reviewedAt;
   if(decidedAt)section.append(cell('p','处理时间 '+directoryTime(decidedAt)+' · '+(item.reviewer||'历史角色记录'),'muted'));
   if(item.response)section.append(cell('p','处理答复 '+item.response));
   if(item.effects)section.append(cell('p','结束申请 '+item.effects.applicationsEnded+' 条 · 关闭会话 '+item.effects.conversationsEnded+' 条'));
   if(item.status!=='pending'||!canRole('operator'))return;
   const actions=cell('div','','actions');
   for(const [status,label,removeContent] of [['resolved','记录已处理答复',false],['rejected','记录不予处理说明',false],['resolved','停止当前版本展示并答复',true]]){
    if(removeContent&&currentStatus!=='published')continue;
    actions.append(button(label,async()=>{
     if(loading)return;
     loading=true;
     try{
      const response=await adminPrompt('填写实际核查结果和用户答复（至少8字）');
      if(!response||!live())return;
      const confirmation=home?'确认停止当前版本展示并发送处理答复？':'确认停止展示，结束未办结申请及关联会话，并发送处理答复？';
      if(removeContent&&!await adminConfirm(confirmation))return;
      if(!live())return;
      const decision=home?{removeContent,contentRevision:currentRevision}:{removeEntry:removeContent,entryRevision:currentRevision};
      await api(path,'POST',{status,revision:item.revision,response,...decision});
      if(live()){notify('核查答复已保存');await after();}
     }catch(error){
      if(live()&&error.status===409)await load();
      throw error;
     }finally{loading=false;}
    },removeContent));
   }
   section.append(actions);
  }catch(error){if(live())workspaceNotice(section,error.message,load);}
 }
 function appendVersion(label,item,revision,open=true){
  const version=cell('details');
  version.open=open;
  version.append(cell('summary',label+' · 版本 '+revision),cell('h4',item.title));
  if(item.summary)version.append(cell('p',item.summary));
  if(item.projectName)version.append(cell('p',[item.projectName,item.district,item.price].filter(Boolean).join(' · '),'muted'));
  if(item.body||item.detail)version.append(cell('p',item.body||item.detail,'report-source-text'));
  for(const field of item.fields||[])version.append(cell('p',field.label+' · '+(field.value===true?'已确认':field.value===false?'未确认':field.value)));
  for(const id of item.imageIds||[]){
   const source=(home?'/admin/api/media/':path+'/media/')+encodeURIComponent(id);
   const image=cell('img','','content-preview');image.src=source+'?size=thumb';
   image.alt='查看该版本业务原图';image.loading='lazy';
   const link=cell('a');link.href=source;link.target='_blank';link.rel='noopener noreferrer';link.append(image);
   version.append(link);
  }
  if(item.sourceUrl&&/^https:\/\//i.test(item.sourceUrl)){
   const source=cell('a','来源 '+(item.sourceName||item.sourceUrl));
   source.href=item.sourceUrl;source.target='_blank';source.rel='noopener noreferrer';version.append(source);
  }
  if(item.targetId)version.append(cell('p','关联信息编号 '+item.targetId,'muted'));
  section.append(version);
 }
 await load();
}
