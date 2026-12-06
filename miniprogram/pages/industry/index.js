const api=require('../../utils/api'),flow=require('../../utils/workflow-client'),workflows=require('../../utils/industry-workflows'),geo=require('../../utils/geography'),context=require('../../utils/geo-context');
const isStructuredCommunity=require('../../utils/product-scope').isForumProject;
function editablePayload(entry){
 if(!isStructuredCommunity(entry.project_id))return entry.payload;
 const allowed=workflows.workflow(entry.project_id).fields.map(field=>field.key);
 const fields=Object.fromEntries(Object.entries(entry.payload.fields||{}).filter(([key])=>allowed.includes(key)));
 return {...entry.payload,price:'',fields};
}
const blank=()=>({title:'',detail:'',price:'',cityCode:'',districtCode:'',district:'',fields:{},imageIds:[]});
function credentialView(record){
 if(!record)return null;
 const displayStatus=record.status==='verified'&&record.current===false?'expired':record.status;
 return {...record,displayStatus,statusText:record.status==='pending'?'待核验':flow.status(displayStatus),
  validUntilText:flow.date(record.valid_until)};
}
function recordView(record,tab){
 const item=tab==='credentials'?credentialView(record):{...record,statusText:flow.status(record.status)};
 return {...item,title:record.title||record.payload?.title||workflows.workflow(record.project_id)?.projectName||'业务记录',
  dateText:flow.date(record.created_at)};
}
Page({
 toggleReport(){this.setData({reportOpen:!this.data.reportOpen});},
 data:{previewing:false,previewFields:[],previewImages:[],recoveryNotice:'',recoveryError:'',serviceLink:null,managedMerchants:[],merchantNames:[],selectedMerchant:null,privateLocked:false,mode:'workspace',tab:'mine',busy:false,loading:false,error:'',pending:null,workflow:null,form:blank(),formFields:[],photos:[],areas:[],districts:[],districtNames:[],cityLabel:'选择城市',items:[],hasMore:false,offset:0,credentials:[],credential:null,subject:'',evidenceReference:'',statusText:'',response:'',entryId:'',revision:0,clientKey:'',publicItem:null,applicationBody:'',reportReason:'',responseDrafts:{}},
 onLoad(o){this.options=o||{};if(this.options.recoveryId){this._recoveryOwner=flow.owner()||'guest';const record=require('../../utils/form-recovery').list(wx,flow.owner()||'guest').find(r=>r.family==='industry'&&r.id===this.options.recoveryId);if(record){this._recoveryRecord=record;this.options={projectId:record.projectId,...(record.entryId?{own:record.entryId}:{}),recoveryId:record.id};}}if(['mine','sent','received','credentials','reports'].includes(o?.tab))this.setData({tab:o.tab});
  if(o?.group){
   const groups={dealings:['sent','received'],materials:['credentials'],progress:['mine'],aftercare:['reports']};
   const workspaceTabs=groups[o.group];
   if(Array.isArray(workspaceTabs)&&workspaceTabs.includes(o.tab))this.setData({workspaceTabs});
  }},
 onShow(){require('../../utils/visit-tracking').record('pages/industry/index');this.disposed=false;this.version=(this.version||0)+1;require('../../utils/theme').apply(this);const uid=flow.owner();if(this.owner!==undefined&&this.owner&&this.owner!==uid)this.reset();const locked=!api.hasSession()&&!this.options.id&&!!(this.options.own||this.options.target||this.options.recoveryId&&uid||!this.options.projectId||this.owner);this.owner=uid;this.setData({busy:false,pending:flow.pending(),privateLocked:locked,...(!api.hasSession()?{items:[],credentials:[],credential:null,responseDrafts:{},hasMore:false}:{})});if(locked&&(this.options.recoveryId||require('../../utils/auth-intent').isReturning(this.route))){this.setData({loading:false,error:''});return;}return this.load();},
 async signin(){try{await flow.login();if(!this.disposed){this.setData({privateLocked:false});return this.load();}}catch(e){if(!this.disposed)this.setData({error:e.message});}},
 onAuthResumed(result){if(result?.entry)this.acceptSavedEntry(result.entry);return this.load();},onHide(){this._recovery?.flush();this.version=(this.version||0)+1;},onUnload(){this._recovery?.dispose();this.disposed=true;this.version=(this.version||0)+1;},
 reset(){this._recovery?.dispose();this._recovery=null;this._recoveryRecord=null;this._recoveryRestored=false;this.loadedClean=false;this.loadedOwn=false;this.setData({mode:'workspace',workflow:null,statusText:'',response:'',entryStatus:'',sourceChanged:false,form:blank(),photos:[],serviceLink:null,managedMerchants:[],merchantNames:[],selectedMerchant:null,items:[],credentials:[],credential:null,publicItem:null,reportOpen:false,reportReceipt:'',evidenceReference:'',subject:'',applicationBody:'',reportReason:'',responseDrafts:{},entryId:'',clientKey:'',revision:0});},
 async load(more=false){more=more===true;const version=this.version;if(api.hasSession())this.setData({privateLocked:false});let uid=flow.owner();this.setData({loading:true,error:'',pending:flow.pending()});try{
  if(this.options.target){uid=await flow.login();const r=await api.request('GET','/api/v1/industry/me/target/'+encodeURIComponent(this.options.target),null,true,uid);if(!flow.alive(this,uid,version))return;if(r.target.own){this.options={own:r.target.own};this.loadedOwn=false;}else{const tab=r.target.tab,item=recordView(r.target.record,tab);this.setData({mode:'workspace',tab,items:[item],hasMore:false,focusId:item.id});return;}}
  if(this.options.id){const r=await api.request('GET','/api/v1/industry/public/'+encodeURIComponent(this.options.id));if(!this.disposed&&version===this.version)this.setData({mode:'public',publicItem:{...r.item,images:r.item.images.map(x=>require('../../utils/presentation').media(x)),startText:flow.date(r.item.startsAt),endText:flow.date(r.item.endsAt)}});return;}
  const cfg=await api.request('GET','/api/v1/config');if(this.disposed||version!==this.version)return;this.setData({areas:cfg.areas||[]});
  if(this.options.own){
   uid=await flow.login();
   const r=await api.request('GET','/api/v1/industry/me/entries/'+encodeURIComponent(this.options.own),null,true,uid);
   if(!flow.alive(this,uid,version))return;
   const e=r.entry;
   const changed=this.loadedOwn&&e.revision!==this.data.revision;
   if(!this.loadedOwn||(changed&&!this.dirty())){
    this.loadedClean=false;
    this.loadedOwn=true;
    this.setData({form:editablePayload(e),entryId:e.id,revision:e.revision,clientKey:e.client_key,
     statusText:e.status==='published'&&isStructuredCommunity(e.project_id)&&!e.payload.fields?.communityCommitment?'待按新版重新提交':flow.status(e.status),
     entryStatus:e.status,response:e.response,sourceChanged:false});
   }else if(changed){
    this.editForm();
    this.setData({sourceChanged:true});
   }
   this.options.projectId=e.project_id;
  }
  if(this.options.projectId){const w=workflows.workflow(this.options.projectId);if(!w)throw Error('此项目请使用原居民发布表单');
   const gate=require('../../utils/publication-readiness').state(w.projectId,cfg.categories,{industryWorkflows:true,...cfg.features});
   this.setData({publishHold:gate.canStart?'':gate.reason});
   const form=this.data.form;if(this.choosingCity||!form.cityCode){const b=context.current();form.cityCode=b.cityCode;form.districtCode=b.districtCode;this.choosingCity=false;}if(!form.district&&this.data.areas.length===1)form.district=this.data.areas[0];this.setData({mode:'form',workflow:w,form,clientKey:this.data.clientKey||'industry_'+flow.ticket()});this.renderFields();this.syncRegion();if(!this.loadedClean){this.cleanForm=JSON.stringify(this.data.form);this.loadedClean=true;}this.restoreRecovery();this.updateDirtyAlert(true);const material=await api.request('GET','/api/v1/material-rule?project='+encodeURIComponent(w.projectId)).catch(()=>null);
   if(this.disposed||version!==this.version)return;
   const materialRule=material?.item||null;
   this.setData({materialRule,materialRuleUnavailable:!material});
   if(api.hasSession()){
   this.readSavedPhotos(uid,version);
   if(w.credential||materialRule?.requireEvidence){
    const r=await api.request('GET','/api/v1/industry/me/credentials?projectId='+encodeURIComponent(w.projectId),null,true,uid);
    if(flow.alive(this,uid,version))this.setData({credential:credentialView(r.items.find(item=>item.project_id===w.projectId))});
   }
   if(w.bookable&&this.data.entryId){const [link,merchants]=await Promise.all([api.request('GET','/api/v1/industry/entries/'+this.data.entryId+'/service',null,true,uid),api.request('GET','/api/v1/me/merchants',null,true,uid)]);if(flow.alive(this,uid,version)){const available=merchants.items.filter(x=>x.role==='owner'&&x.district===this.data.form.district);this.setData({serviceLink:link.link?{...link.link,statusText:flow.status(link.link.service_status)}:null,managedMerchants:available,merchantNames:available.map(x=>x.name),selectedMerchant:null});}}
  }return;}
  uid=await flow.login();const tab=this.data.tab,offset=more?this.data.offset+20:0,url=tab==='mine'?'/api/v1/industry/me/entries?offset='+offset:tab==='credentials'?'/api/v1/industry/me/credentials?offset='+offset:tab==='reports'?'/api/v1/industry/me/reports':'/api/v1/industry/me/responses?offset='+offset+(tab==='received'?'&received=1':'');const r=await api.request('GET',url,null,true,uid);
  if(flow.alive(this,uid,version))this.setData({mode:'workspace',focusId:'',items:[...(more?this.data.items:[]),...r.items.map(x=>recordView(x,tab))],offset,hasMore:!!r.hasMore});
 }catch(e){if(!this.disposed&&version===this.version)this.setData({error:e.message});}finally{if(!this.disposed&&version===this.version)this.setData({loading:false});}},
 renderFields(){this.setData({formFields:(this.data.workflow?.fields||[]).map(f=>{const value=this.data.form.fields[f.key];return {...f,value:value??'',date:f.type==='datetime'&&value?flow.date(value).slice(0,10):'',time:f.type==='datetime'&&value?flow.date(value).slice(11):''};})});},
 syncRegion(){const city=geo.findCity(this.data.form.cityCode),districts=city?.districts||[];this.setData({cityLabel:city?.name||'选择城市',districtLabel:districts.find(x=>x.code===this.data.form.districtCode)?.name||'',districts,districtNames:districts.map(x=>x.name)});},
 async readSavedPhotos(uid=flow.owner(),version=this.version){
  const key=this.data.clientKey;
  const photoIds=[...this.data.form.imageIds];
  const cached=new Map(this.data.photos.map(photo=>[photo.id,photo.path]));
  this.setData({photos:photoIds.map(id=>({id,path:cached.get(id)||''}))});
  const missing=photoIds.filter(id=>!cached.get(id));
  if(!missing.length)return;
  const resolved=await Promise.all(missing.map(async id=>{
   try{return {id,path:await api.privateImage(id)};}catch{return {id,path:''};}
  }));
  if(!flow.alive(this,uid,version)||key!==this.data.clientKey)return;
  const paths=new Map(resolved.map(photo=>[photo.id,photo.path]));
  this.setData({photos:this.data.photos.map(photo=>photo.path?photo:{...photo,path:paths.get(photo.id)||''})});
 },
 retrySavedPhotos(){return this.readSavedPhotos();},
 chooseCity(){this.choosingCity=true;wx.navigateTo({url:'/pages/regions/index?returnTo=previous'});},
 district(e){const d=this.data.districts[Number(e.detail.value)];if(d){this.setData({'form.districtCode':d.code});this.syncRegion();this.updateDirtyAlert();}},area(e){const name=this.data.areas[Number(e.detail.value)];if(name){this.setData({'form.district':name});this.updateDirtyAlert();}},
 field(e){const k=e.currentTarget.dataset.key;if(['title','detail','price'].includes(k))this.setData({['form.'+k]:e.detail.value});else if(['subject','evidenceReference','applicationBody','reportReason'].includes(k))this.setData({[k]:e.detail.value});this.updateDirtyAlert();},
 businessField(e){const key=e.currentTarget.dataset.key,f=this.data.workflow.fields.find(x=>x.key===key);if(!f)return;let value=e.detail.value;if(f.type==='select')value=f.options[Number(value)];if(f.type==='datetime'){const part=e.currentTarget.dataset.part,old=this.data.form.fields[key]?flow.date(this.data.form.fields[key]):flow.date(new Date().toISOString()).slice(0,10)+' 09:00';value=(part==='date'?value:old.slice(0,10))+'T'+(part==='time'?value:old.slice(11))+':00+08:00';}this.setData({['form.fields.'+key]:value});this.renderFields();this.updateDirtyAlert();},
 async choosePhotos(){if(this.data.busy||this.data.photos.length>=6)return;try{const uid=await flow.login(),version=this.version;const r=await new Promise((resolve,reject)=>wx.chooseMedia({count:6-this.data.photos.length,mediaType:['image'],sizeType:['compressed'],success:resolve,fail:reject}));for(const file of r.tempFiles||[]){const image=await api.uploadImage(file.tempFilePath,uid+':'+(wx.getStorageSync('city_life_v2_auth_token')||''));if(!flow.alive(this,uid,version))return;this.setData({photos:[...this.data.photos,{id:image.id,path:file.tempFilePath}],'form.imageIds':[...this.data.form.imageIds,image.id]});this.updateDirtyAlert();}}catch(e){api.showError(e);}},
 dirty(){return this.data.mode==='form'&&this.loadedClean&&JSON.stringify(this.data.form)!==this.cleanForm;},
 publicationConsentChanged(e){require('../../utils/publication-consent').changed(this,e);},
 recovery(){if(!this._recovery||this._recoveryKey!==this.data.clientKey){this._recovery?.dispose();this._recoveryKey=this.data.clientKey;const uid=flow.owner()||'guest',id=this.data.clientKey;this._recovery=require('../../utils/form-recovery').controller(this,{owner:uid,id,revision:this._recoveryRecord?.revision,active:()=>!this.disposed&&(flow.owner()||'guest')===uid&&this.data.clientKey===id,dirty:()=>this.dirty(),snapshot:()=>({id,family:'industry',projectId:this.data.workflow.projectId,catalogVersion:require('../../utils/classification-contract').source.version,workflowPolicy:this.data.workflow.policy,entryId:this.data.entryId,sourceRevision:this.data.revision,payload:this.data.form,photos:this.data.photos})},wx);}return this._recovery;},
 restoreRecovery(){const record=this._recoveryRecord;if(!record||this._recoveryRestored)return;this._recoveryRestored=true;if((flow.owner()||'guest')!==this._recoveryOwner||record.catalogVersion&&record.catalogVersion!==require('../../utils/classification-contract').source.version||record.workflowPolicy&&record.workflowPolicy!==this.data.workflow.policy||record.projectId!==this.data.workflow.projectId||this.data.entryId&&record.sourceRevision!==this.data.revision){this.setData({recoveryError:'原业务已更新，恢复内容仍保存在草稿箱。请先核对最新版本，避免覆盖。'});return;}this.setData({form:JSON.parse(JSON.stringify(record.payload)),photos:record.photos||[],clientKey:record.id});this.renderFields();this.syncRegion();},
 updateDirtyAlert(preserve=false){if(!(preserve===true&&this.data.previewing&&this._previewSnapshot===JSON.stringify(this.data.form))){require('../../utils/publication-consent').reset(this);this.setData({previewing:false});}if(this.dirty()){wx.enableAlertBeforeUnload?.({message:'表单仅自动保存在本机，请手动保存草稿后离开'});this.recovery().schedule();}else wx.disableAlertBeforeUnload?.();},
 async previewForm(){if(this.data.busy||this.data.pending||this.data.loading||this.data.publishHold||this.data.sourceChanged)return;const error=require('../../utils/industry-preview').error(this.data.workflow,this.data.form,this.data.areas);if(error){this.setData({error});return;}const uid=flow.owner(),version=this.version;const images=await Promise.all(this.data.form.imageIds.map(async id=>{const cached=this.data.photos.find(p=>p.id===id)?.path;try{return {id,path:cached||await api.privateImage(id)};}catch{return {id,path:''};}}));if(this.disposed||version!==this.version||uid!==flow.owner())return;if(images.some(p=>!p.path)){this.setData({error:'部分原图读取失败，请重试预览后提交'});return;}require('../../utils/publication-consent').reset(this);this._previewSnapshot=JSON.stringify(this.data.form);this.setData({previewing:true,error:'',previewFields:require('../../utils/industry-preview').fields(this.data.workflow,this.data.form),previewImages:images});wx.pageScrollTo?.({scrollTop:0,duration:0});},
 editForm(){if(!this.data.busy){require('../../utils/publication-consent').reset(this);this._previewSnapshot=null;this.setData({previewing:false});}},
 previewPhoto(e){const urls=this.data.previewImages.map(p=>p.path).filter(Boolean);if(urls.length)wx.previewImage({urls,current:e.currentTarget.dataset.path||urls[0]});},
 leaveWith(action){if(this.data.busy||this.leavePrompt)return;if(!this.dirty())return action();const uid=flow.owner(),wasGuest=!uid;this.leavePrompt=true;wx.showActionSheet({itemList:['保存草稿并离开','放弃本次修改并离开','继续编辑'],success:async r=>{if(this.disposed||uid!==flow.owner())return;if(r.tapIndex===0){const result=await this.save({currentTarget:{dataset:{action:'draft'}}});if(result?.entry&&!this.disposed&&(wasGuest||uid===flow.owner())){wx.disableAlertBeforeUnload?.();action();}}else if(r.tapIndex===1){wx.disableAlertBeforeUnload?.();this._recovery?.clear();this.loadedClean=false;action();}},complete:()=>{this.leavePrompt=false;}});},
 removePhoto(e){const id=e.currentTarget.dataset.id;this.setData({photos:this.data.photos.filter(x=>x.id!==id),'form.imageIds':this.data.form.imageIds.filter(x=>x!==id)});this.updateDirtyAlert();},
 acceptSavedEntry(entry){
  this._recovery?.clear();
  this._recovery=null;
  this._recoveryRecord=null;
  this.loadedClean=false;
  this.loadedOwn=false;
  this.options={own:entry.id,projectId:entry.project_id};
  this.setData({previewing:false,recoveryNotice:'',recoveryError:''});
  wx.disableAlertBeforeUnload?.();
 },
 async act(method,url,body,keyed=false){try{const r=await flow.write(this,method,url,body,{keyed});if(!r.live)return;if(r.result.entry)this.acceptSavedEntry(r.result.entry);const version=this.version,uid=flow.owner();
  const credential=url==='/api/v1/industry/credentials';
  if(credential)this.setData({credential:credentialView(r.result),subject:'',evidenceReference:''});
  await this.load();if(flow.alive(this,uid,version))wx.showToast({title:credential?'主体核验已提交':body.action==='draft'?'草稿已保存':'业务记录已更新',icon:'none'});return r.result;}catch(e){
   require('../../utils/publication-consent').recover(this,e);
   if(!this.disposed&&e.code==='PROJECT_MATERIAL_REQUIRED'){
    this.editForm();
    await this.load();
   }
   if(!this.disposed&&method==='PUT'&&['INDUSTRY_CHANGED','INDUSTRY_DRAFT_COPY_REQUIRED'].includes(e.code))await this.load();
   api.showError(e);
  }},
 async save(e){
  const action=e.currentTarget.dataset.action,{entryId,entryStatus,workflow}=this.data;
  if(this.data.busy||this.data.pending||this.savingEntry||!workflow||entryStatus==='closed')return;
  this.savingEntry=true;
  try{
   if(action==='submit'){
    if(this.data.sourceChanged)return;
    if(this.data.publishHold){this.setData({error:this.data.publishHold});return;}
    if(!this.data.previewing||this._previewSnapshot!==JSON.stringify(this.data.form)){
     this.setData({error:'请先预览当前内容，再确认提交审核'});return;
    }
    if(!require('../../utils/publication-consent').requireConsent(this))return;
    const uid=flow.owner(),version=this.version,snapshot=this._previewSnapshot;
    const revision=this.data.revision,consent=this.data.publicationConsent;
    const warning=entryId&&entryStatus!=='draft'?'内容修改会撤回展示，已有申请将结束，须重新核对新版。':'通过审核后才会公开。';
    if(!await flow.confirm('提交“'+workflow.projectName+'”审核？'+warning)||
     this.disposed||uid!==flow.owner()||version!==this.version||entryId!==this.data.entryId||revision!==this.data.revision||
     this.data.publishHold||this.data.sourceChanged||!this.data.previewing||snapshot!==JSON.stringify(this.data.form)||consent!==this.data.publicationConsent)return;
   }
   const copy=action==='draft'&&entryId&&(entryStatus!=='draft'||this.data.sourceChanged),target=copy?'':entryId;
   const body={...this.data.form,projectId:workflow.projectId,clientKey:copy?'industry_'+flow.ticket():this.data.clientKey,action,
    ...(action==='submit'?{publicationConsent:this.data.publicationConsent}:{}),...(target?{revision:this.data.revision}:{})};
   return await this.act(target?'PUT':'POST','/api/v1/industry/entries'+(target?'/'+target:''),body);
  }finally{this.savingEntry=false;}
 },
 chooseMerchant(e){this.setData({selectedMerchant:this.data.managedMerchants[Number(e.detail.value)]||null});},
 async connectService(){if(this.dirty()){this.setData({error:'请先保存并审核本次内容修改，再连接可预约服务。'});return;}const merchant=this.data.selectedMerchant;if(!merchant){this.setData({error:'请先选择实际负责的已核验商家'});return;}if(await flow.confirm('将已审核的原内容连接到“'+merchant.name+'”的服务目录？服务文字、图片和本项目范围还需独立审核，通过后才接受时段预约；本操作不收现金。'))return this.act('POST','/api/v1/industry/entries/'+this.data.entryId+'/service',{merchantId:merchant.id,revision:this.data.revision,confirmed:true});},
 openServiceCenter(){return this.leaveWith(()=>require('../../utils/navigation').personalCenter('service'));},
 bookService(){const id=this.data.publicItem?.bookableServiceId;if(id)wx.navigateTo({url:'/pages/booking/index?id='+encodeURIComponent(id)});},
 async applyCredential(){
  const c=this.data.credential;
  const notice=c?.displayStatus==='verified'?'重新提交后，本项目依赖该资质的内容将暂停公开，直到新材料核验通过。确认提交？':'提交本项目主体、授权及专项资质的材料工单引用，等待人工核验。';
  if(await flow.confirm(notice))return this.act('POST','/api/v1/industry/credentials',{
   projectId:this.data.workflow.projectId,subject:this.data.subject||c?.subject||this.data.form.fields.subject||this.data.form.fields.organizer||'',
   evidenceReference:this.data.evidenceReference,...(c?{revision:c.revision}:{})
  });
 },
 openCredential(e){const id=e.currentTarget.dataset.id||this.data.credential?.id;if(id)wx.navigateTo({url:'/pages/industry/index?target='+encodeURIComponent(id)});},
 openCredentialProject(e){const projectId=e.currentTarget.dataset.project;if(projectId)wx.navigateTo({url:'/pages/industry/index?projectId='+encodeURIComponent(projectId)});},
 copyRecordNumber(e){const id=e.currentTarget.dataset.id;if(id)wx.setClipboardData({data:id});},
 async close(){if(await flow.confirm('结束该业务并结束尚在处理的申请？'))return this.act('POST','/api/v1/industry/entries/'+this.data.entryId+'/close',{revision:this.data.revision,response:'本人主动结束该业务，并通知尚未结束的申请者'});},
 async apply(){const item=this.data.publicItem;if(item&&await flow.confirm('提交申请说明给组织者或服务方？不填写手机号、证件号、银行卡或简历附件。'))return this.act('POST','/api/v1/industry/entries/'+item.id+'/responses',{body:this.data.applicationBody},true);},
 async report(){
  const item=this.data.publicItem,started=flow.owner(),version=this.version;
  if(!item||!await flow.confirm('提交内容问题，平台将核查并保留本人处理记录。')||
   this.disposed||started!==flow.owner()||version!==this.version)return;
  try{
   const result=await flow.write(this,'POST','/api/v1/industry/entries/'+item.id+'/reports',{reason:this.data.reportReason,expectedRevision:item.revision});
   if(result.live)this.showReportReceipt(result.result.id);
  }catch(error){
   if(this.disposed||started!==flow.owner()||version!==this.version)return;
   api.showError(error);
   if(error.code==='INDUSTRY_CHANGED'){
    this.setData({reportOpen:false});
    await this.load();
   }
  }
 },
 showReportReceipt(id){
  this.setData({reportOpen:false,reportReason:'',reportReceipt:id||''});
  wx.showToast({title:'举报已提交',icon:'success'});
 },
 openReportRecord(){require('../../utils/report-navigation').open(this.data.reportReceipt);},
 copySource(){const source=this.data.publicItem?.fields.find(x=>x.key==='sourceUrl');if(source)wx.setClipboardData({data:source.value});},preview(e){const urls=this.data.publicItem?.images||[];if(urls.length)wx.previewImage({urls,current:e.currentTarget.dataset.url||urls[0]});},
 tab(e){if(this.data.busy)return;this.version++;this.options={};this.setData({tab:e.currentTarget.dataset.tab,mode:'workspace',items:[],offset:0,hasMore:false});return this.load();},
 openBusiness(e){const row=this.data.items.find(x=>x.id===e.currentTarget.dataset.id);if(!row)return;const suffix=row.businessCaseId?'id='+encodeURIComponent(row.businessCaseId):'sourceKind=contact&sourceId='+encodeURIComponent(row.contact_id||row.id);wx.navigateTo({url:'/pages/business/index?'+suffix});},
 openChat(e){wx.navigateTo({url:'/pages/chat/index?id='+encodeURIComponent(e.currentTarget.dataset.id)});},myWorkspace(){return this.leaveWith(()=>{this.options={};this.loadedClean=false;this.setData({mode:'workspace',tab:'mine',workspaceTabs:null});return this.load();});},
 openOwn(e){this.options={own:e.currentTarget.dataset.id};this.loadedOwn=false;return this.load();},openPublic(e){this.options={id:e.currentTarget.dataset.id};return this.load();},
 responseInput(e){this.setData({['responseDrafts.'+e.currentTarget.dataset.id]:e.detail.value});},
 async resolve(e){const id=e.currentTarget.dataset.id,status=e.currentTarget.dataset.status,row=this.data.items.find(x=>x.id===id);if(row&&await flow.confirm('确认'+(status==='accepted'?'接受':status==='rejected'?'拒绝':'撤回')+'这次申请？'))return this.act('POST','/api/v1/industry/responses/'+id,{status,revision:row.revision,response:this.data.responseDrafts[id]||undefined});},
 async resume(){
  const pending=flow.pending(this);
  try{
   const r=await flow.resume(this);
   if(!r?.live)return;
   if(pending?.url.endsWith('/reports'))return this.showReportReceipt(r.result.id);
   if(r.result.entry)this.acceptSavedEntry(r.result.entry);
   await this.load();
  }catch(e){require('../../utils/publication-consent').recover(this,e);api.showError(e);}
 },
 async clearPending(){if(await flow.confirm('请先刷新业务记录核对原结果。清除本机请求不会撤销已提交业务；确认已核对？')){flow.abandon();this.setData({pending:null});}},
 more(){return this.load(true);},back(){if(this.data.previewing){this.editForm();return;}this.leaveWith(()=>wx.navigateBack({delta:1,fail:()=>wx.switchTab({url:'/pages/publish/index'})}));}
});
