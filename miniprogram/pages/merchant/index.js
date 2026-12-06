const regionPref=require('../../utils/region');
const db=require('../../utils/storage');
const api=require('../../utils/api');

const labels={pending:'待初审',in_review:'人工核验中',needs_documents:'待补充材料',rejected:'未通过',approved:'已通过'};
const nextSteps={
 pending:'先保留申请编号。平台初审后会在这里更新办理要求，并通过站内消息通知。',
 in_review:'请留意审核答复。需要线下核验时，可凭申请编号联系平台确认收件方式。',
 needs_documents:'请按下方审核答复准备材料，联系平台并报出申请编号。材料由核验人员登记后，进度会更新。',
 rejected:'请核对审核答复。符合要求后，可修改资料重新申请。',
 approved:'申请已通过。可进入商家工作台管理门店服务和预约。'
};
const owner=()=>wx.getStorageSync('city_life_user_id')||'';
const context=()=>owner()+':'+(wx.getStorageSync('city_life_v2_auth_token')||'');
const live=(page,session)=>!page._disposed&&context()===session;
function dateText(value){
 if(!value)return '';
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return '';
 return new Date(date.getTime()+8*3600000).toISOString().slice(0,16).replace('T',' ');
}
function present(application){
 if(!application)return null;
 const {status,qualification}=application;
 const qualifications={
  current:'当前有效',revoked:'已撤销',expired:'已到期',undated:'待补录有效期',inactive:'门店已停用'
 };
 const paused=['revoked','expired','inactive'].includes(qualification?.status);
 return {...application,statusText:labels[status]||'待确认',nextStep:nextSteps[status]||'请刷新进度或联系平台核对。',
  createdText:dateText(application.createdAt),updatedText:dateText(application.updatedAt),
  qualificationText:qualifications[qualification?.status]||'',
  validUntilText:dateText(qualification?.validUntil),revokedAtText:dateText(qualification?.revokedAt),
  ...(paused?{nextStep:'门店和可预约服务已暂停对外展示。可凭原申请编号联系平台复核，已有业务记录仍可查询。'}:{}),
  received:!!application.offlineEvidenceId||!!application.evidenceReference,
  note:status==='approved'?'':application.reviewerNote||''};
}

Page({
 data:{loading:false,loaded:false,loadError:'',mode:'apply',name:'',category:'餐饮',district:'',
  categories:['餐饮','零售','家政','维修','其他'],districts:[],request:null,merchants:[],registrationCode:'',licenseHolder:'',
  evidenceReference:'',notice:'',demoBookings:0,online:api.online(),submitting:false,savingEvidence:false,uploading:false,
  licenseUploaded:false,licenseEnabled:false,publishingApproved:false,needsPhone:false,canReapply:false,targeted:false,records:[],
  nextCursor:null,historyLoading:false,historyError:'',supportOpen:false,supportLoading:false,supportError:'',support:null},
 onLoad(options={}){
  this.applicationId=options.applicationId||'';
  this.view=options.view==='history'?'history':'default';
  this.setData({targeted:!!this.applicationId});
 },
 onShow(){require('../../utils/visit-tracking').record('pages/merchant/index');
  require('../../utils/theme').apply(this);
  const session=context();
  if(this._session!==session){
   this.reapplying=false;
   this.submittingAttempt=null;
   this.setData({mode:this.view==='history'?'history':'apply',name:'',category:'餐饮',district:'',request:null,merchants:[],records:[],
    nextCursor:null,registrationCode:'',licenseHolder:'',evidenceReference:'',licenseUploaded:false,licenseEnabled:false,
    needsPhone:false,canReapply:false,loaded:false,submitting:false,savingEvidence:false,uploading:false,supportOpen:false});
  }
  this._session=session;
  return this.refresh();
 },
 onUnload(){this._disposed=true;},
 async refresh(){
  if(!api.online()){
   const s=db.getStore();
   this.setData({loaded:true,request:s.merchantRequest,notice:s.merchantNotice,demoBookings:s.bookings.length,mode:s.merchantRequest?'status':'apply'});
   return;
  }
  const version=this._listVersion=(this._listVersion||0)+1;
  let session=context();
  this.setData({loading:true,loadError:''});
  try{
   if(!api.hasSession())await api.login();
   if(this._disposed||version!==this._listVersion)return;
   session=this._session=context();
   const uid=owner();
   if(this.view==='history'){
    this.setData({mode:'history',historyLoading:false});
    await this.loadHistory();
    return;
   }
   const suffix=this.applicationId?'?id='+encodeURIComponent(this.applicationId):'';
   const [r,c,m]=await Promise.all([
    api.request('GET','/api/v1/me/merchant-application'+suffix,null,true,uid),
    api.request('GET','/api/v1/config'),
    api.request('GET','/api/v1/me/merchants',null,true,uid)
   ]);
   if(!live(this,session)||version!==this._listVersion)return;
   if(this.applicationId&&r.application?.id!==this.applicationId)throw Error('暂时无法读取这份申请，请从入驻记录重新打开。');
   const a=present(r.application),districts=c.areas||[];
   const merchants=(m.items||[]).map(item=>({...item,validUntilText:dateText(item.qualificationValidUntil)}));
   if(a?.merchantId)a.canManage=merchants.some(merchant=>merchant.id===a.merchantId);
   const preferred=regionPref.selected(districts);
   const district=districts.includes(this.data.district)?this.data.district:districts.includes(preferred)?preferred:districts[0]||'';
   const canReapply=!this.applicationId&&!merchants.length&&a?.status==='rejected';
   if(!canReapply)this.reapplying=false;
   const mode=this.applicationId?'status':merchants.length?'operate':!a||this.reapplying?'apply':'status';
   this.setData({loaded:true,request:a,merchants,districts,district,mode,canReapply,registrationCode:a?.registrationCode||'',
    licenseHolder:a?.licenseHolder||'',evidenceReference:a?.evidenceReference||'',licenseUploaded:!!a?.licenseFileId,
    licenseEnabled:c.features?.licenseUpload==='private_development',
    publishingApproved:c.features?.publishingApproved===true&&!!c.categories?.some(item=>item.id==='merchant'&&item.enabled&&!item.restricted)});
  }catch(e){if(live(this,session)&&version===this._listVersion)this.setData({loadError:e.message});}
  finally{if(live(this,session)&&version===this._listVersion)this.setData({loading:false});}
 },
 async loadHistory(more=false){
  more=more===true;
  if(this.data.historyLoading||more&&!this.data.nextCursor)return;
  const session=context(),version=this._listVersion;
  this.setData({historyLoading:true,historyError:''});
  try{
   const suffix=more?'?cursor='+encodeURIComponent(this.data.nextCursor):'';
   const data=await api.request('GET','/api/v1/me/merchant-applications'+suffix,null,true,owner());
   if(!live(this,session)||version!==this._listVersion)return;
   this.setData({loaded:true,records:[...(more?this.data.records:[]),...(data.items||[]).map(present)],nextCursor:data.nextCursor||null});
  }catch(e){if(live(this,session)&&version===this._listVersion)this.setData({historyError:e.message});}
  finally{if(live(this,session)&&version===this._listVersion)this.setData({historyLoading:false});}
 },
 moreHistory(){return this.loadHistory(true);},
 openHistory(){wx.navigateTo({url:'/pages/merchant/index?view=history'});},
 openApplication(e){
  const id=e.currentTarget.dataset.id||this.data.request?.id;
  if(id)wx.navigateTo({url:'/pages/merchant/index?applicationId='+encodeURIComponent(id)});
 },
 input(e){this.setData({[e.currentTarget.dataset.field]:e.detail.value});},
 chooseCategory(e){this.setData({category:this.data.categories[Number(e.detail.value)]});},
 chooseDistrict(e){this.setData({district:this.data.districts[Number(e.detail.value)]});},
 startReapply(){
  const {request,districts,categories}=this.data;
  if(!this.data.canReapply||this.data.loading||!this.data.publishingApproved)return;
  this.reapplying=true;
  this.setData({mode:'apply',name:request.name,category:categories.includes(request.category)?request.category:categories[0],
   district:districts.includes(request.district)?request.district:this.data.district});
 },
 cancelReapply(){this.reapplying=false;this.setData({mode:'status'});},
 openVerification(){require('../../utils/verification').open();},
 async submit(){
  if(this.data.submitting||this.data.loading||!this.data.loaded||this.data.mode!=='apply')return;
  if(api.online()&&!this.data.publishingApproved)return;
  const name=this.data.name.trim();
  if(name.length<2){wx.showToast({title:'请填写商家名称',icon:'none'});return;}
  const session=context(),attempt={};
  this.submittingAttempt=attempt;
  this.setData({submitting:true});
  try{
   const input={name,category:this.data.category,district:this.data.district};
   if(api.online()){
    const {application}=await api.request('POST','/api/v1/merchant-applications',input,true,owner());
    if(!live(this,session))return;
    this.reapplying=false;
    this.setData({request:present(application),mode:'status',canReapply:false,needsPhone:false});
    wx.showToast({title:'已提交申请'});
   }else{
    db.requestMerchant(input);
    wx.showToast({title:'演示申请已保存'});
   }
   if(live(this,session))await this.refresh();
  }catch(e){
   if(!live(this,session))return;
   if(e.code==='PHONE_VERIFICATION_REQUIRED')this.setData({needsPhone:true});
   api.showError(e);
  }finally{if(live(this,session)&&this.submittingAttempt===attempt)this.setData({submitting:false});}
 },
 async toggleSupport(){
  if(this.data.supportOpen){this.setData({supportOpen:false});return;}
  this.setData({supportOpen:true},()=>wx.pageScrollTo?.({selector:'#verification-support',duration:220}));
  if(!this.data.support&&!this.data.supportLoading)await this.loadSupport();
 },
 async loadSupport(){
  if(this.data.supportLoading)return;
  this.setData({supportLoading:true,supportError:''});
  try{
   const data=await api.request('GET','/api/v1/legal');
   if(this._disposed)return;
   const phone=String(data.contactPhone||'').replace(/[ ()-]/g,'');
   const email=String(data.contactEmail||'').trim();
   this.setData({support:{phone:/^\+?[0-9]{7,18}$/.test(phone)?phone:'',email:/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)?email:''}});
  }catch(e){if(!this._disposed)this.setData({supportError:e.message});}
  finally{if(!this._disposed)this.setData({supportLoading:false});}
 },
 copyNumber(){const id=this.data.request?.id;if(id)wx.setClipboardData({data:id});},
 copyEmail(){const email=this.data.support?.email;if(email)wx.setClipboardData({data:email});},
 callSupport(){
  const phoneNumber=this.data.support?.phone;
  if(phoneNumber)wx.makePhoneCall({phoneNumber});
 },
 submitEvidence(){
  const {request,registrationCode,licenseHolder,evidenceReference}=this.data;
  if(!this.evidenceAllowed()||this.data.savingEvidence)return;
  const session=context(),id=request.id;
  wx.showModal({title:'确认提交主体资料',content:'请只登记经营主体和线下核验材料编号，避免填写无关个人资料。',success:async({confirm})=>{
   if(!confirm||!live(this,session)||!this.evidenceAllowed(id)||this.data.savingEvidence)return;
   this.setData({savingEvidence:true});
   try{
    await api.request('POST','/api/v1/merchant-applications/'+encodeURIComponent(id)+'/evidence',{registrationCode,licenseHolder,evidenceReference},true,owner());
    if(!live(this,session))return;
    wx.showToast({title:'已提交人工核验'});
    await this.refresh();
   }catch(e){if(live(this,session))api.showError(e);}
   finally{if(live(this,session))this.setData({savingEvidence:false});}
  }});
 },
 evidenceAllowed(id=this.data.request?.id){
  const {request,licenseEnabled,loading}=this.data;
  return api.online()&&licenseEnabled&&!loading&&!!id&&request?.id===id&&['pending','in_review','needs_documents'].includes(request.status);
 },
 chooseLicense(){
  if(!this.evidenceAllowed()||this.data.uploading)return;
  const session=context(),id=this.data.request.id,active=()=>live(this,session)&&this.evidenceAllowed(id);
  require('../../utils/image-picker').chooseImages({count:1,sourceType:['album','camera'],success:res=>{
   if(!active()||this.data.uploading)return;
   const image=res.tempFiles&&res.tempFiles[0];
   if(!image)return;
   if(image.size>2*1024*1024){wx.showToast({title:'图片不得超过 2MB',icon:'none'});return;}
   this.setData({uploading:true});
   wx.getFileSystemManager().readFile({filePath:image.tempFilePath,success:async r=>{
    try{
     if(!active())return;
     await api.uploadLicense(id,r.data,undefined,session);
     if(!active())return;
     wx.showToast({title:'材料已私有上传',icon:'success'});
     await this.refresh();
    }catch(e){if(active())api.showError(e);}
    finally{if(live(this,session))this.setData({uploading:false});}
   },fail:()=>{if(live(this,session)){this.setData({uploading:false});wx.showToast({title:'图片读取失败',icon:'none'});}}});
  }});
 },
 goPanel(e){const mid=e.currentTarget.dataset.id,kind=e.currentTarget.dataset.kind;if(!['services','bookings'].includes(kind))return;wx.navigateTo({url:'/pages/merchant-'+kind+'/index?merchantId='+encodeURIComponent(mid)});},
 openWorkbench(){wx.navigateTo({url:'/pages/merchant/index'});},
 demo(){if(api.online())return;this.setData({mode:'demo'});},
 back(){this.setData({mode:this.data.request?'status':'apply'});},
 saveNotice(){if(api.online())return;db.saveMerchantNotice(this.data.notice);wx.showToast({title:'已本地保存',icon:'success'});}
});
