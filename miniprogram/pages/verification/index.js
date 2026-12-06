'use strict';
const api=require('../../utils/api'),tabs=require('../../utils/tab-bar');
const actionLabels={risk_normal:'账号行为限制已解除',risk_suspicious:'账号行为观察',risk_severe:'账号行为限制',
 identity_revoked:'身份核验已撤销',qualification_revoked:'业务资质已撤销'};
const appealEffects={lifted:'本次复核已解除原行为处置。曾停止展示的信息需按原流程办理。',
 different_action:'本次仅复核所申诉的记录，当前另有有效的行为处置。',already_ended:'申诉对应的行为处置已结束。',
 reverification_required:'请按原业务要求重新核验，资格以核验结果为准。',upheld:'复核维持原处置。'};
Page({
 data:{loading:true,busy:false,error:'',status:{},projectName:'',hasProject:false,permissionResume:false,purpose:'',smsMode:'',actions:[],appeals:[],appealMode:false,actionMode:false,appealDetail:null,actionDetail:null,appealError:''},
 onLoad(q){
  if(q.appealId){this._appealId=q.appealId;this.setData({appealMode:true});return;}
  if(q.actionId){this._actionId=q.actionId;this.setData({actionMode:true});return;}
  this._permissionResume=q.resume==='permission';this.setData({permissionResume:this._permissionResume,purpose:require('../../utils/auth-intent').phoneReason()});this._categoryId=q.categoryId||'';const project=require('../../utils/classification').find(this._categoryId);if(project)this.setData({projectName:project.name,hasProject:true});},
 onShow(){require('../../utils/visit-tracking').record('pages/verification/index');
  this._disposed=false;
  if(this._owner&&this._owner!==tabs.context())this.setData({status:{},smsMode:'',actions:[],appeals:[],appealDetail:null,actionDetail:null});
  require('../../utils/theme').apply(this);
  if(this.data.appealMode||this.data.actionMode)this.refreshRecord();else this.refresh();
 },
 onUnload(){this._disposed=true;if(this._permissionResume)require('../../utils/auth-intent').cancelPhone();},
 async refresh(){const owner=this._owner=tabs.context();this.setData({loading:true,error:''});try{const s=await api.request('GET','/api/v1/me/trust',null,true);if(this._disposed||owner!==tabs.context())return;this.setData({status:s,actions:(s.actions||[]).filter(a=>['risk_severe','risk_suspicious','identity_revoked','qualification_revoked'].includes(a.action)),appeals:s.appeals||[]});}catch(e){if(!this._disposed)this.setData({error:e.message});}finally{if(!this._disposed)this.setData({loading:false});}},
 async refreshRecord(){
  const owner=this._owner=tabs.context(),current=()=>!this._disposed&&owner===tabs.context();
  const appeal=this.data.appealMode,record=appeal?this._appealId:this._actionId;
  this.setData({loading:true,appealError:'',appealDetail:null,actionDetail:null});
  try{
   const {item}=await api.request('GET','/api/v1/me/trust/'+(appeal?'appeals/':'actions/')+encodeURIComponent(record),null,true);
   if(!current())return;
   const action=appeal?item.originalAction:item.action;
   const actionTitle=actionLabels[action]||'账号处置';
   const effectText=appeal?(appealEffects[item.effect]||(item.status==='pending'?'':'历史记录未保存执行结果')):'';
   const currentScope=[item.currentRestriction?.publish?'发布':'',item.currentRestriction?.contact?'联系':''].filter(Boolean).join('、');
   const untilText=require('../../utils/workflow-client').date(item.effect?.until);
   this.setData({actionTitle,effectText,currentScope,untilText,
    ...(appeal?{appealDetail:item}:{actionDetail:item})});
  }catch(e){if(current())this.setData({appealError:e.message});}
  finally{if(current())this.setData({loading:false});}
 },
 async authorizePhone(e){if(this.data.busy||!this.data.status.phoneProviderAvailable)return;if(!e.detail.code){this.setData({error:'你未授权手机号，可以取消、稍后重试或继续浏览。不会自动取得号码。'});return;}const owner=tabs.context();this.setData({busy:true,error:''});try{await api.request('POST','/api/v1/me/phone/wechat',{code:e.detail.code},true);if(this._disposed||owner!==tabs.context())return;await this.refresh();if(this.data.status.phoneVerified)this.finish();}catch(e){if(!this._disposed)this.setData({error:e.message});}finally{if(!this._disposed)this.setData({busy:false});}},
 chooseSms(e){
  if(this.data.busy||!this.data.status.smsAvailable||!this.data.status.wechatLinked)return;
  const requested=e.currentTarget.dataset.mode;
  this.setData({smsMode:this.data.smsMode===requested?'':requested,error:''});
 },
 async verifySms(e){
  if(this.data.busy||!this.data.smsMode)return;
  const owner=tabs.context(),changing=this.data.smsMode==='change';
  this.setData({busy:true,error:''});
  try{
   await api.verifySmsPhone(e.detail);
   if(this._disposed||owner!==tabs.context())return;
   this.setData({smsMode:''});
   await this.refresh();
   if(!this.data.status.phoneVerified)return;
   if(changing&&!this._permissionResume&&!this._categoryId)wx.showToast({title:'手机号已更换'});
   else this.finish();
  }catch(e){if(!this._disposed&&owner===tabs.context())this.setData({error:e.message});}
  finally{if(!this._disposed)this.setData({busy:false});}
 },
 finish(){if(!this.data.status.phoneVerified)return;if(this._permissionResume){require('../../utils/auth-intent').finishPhone();return;}const project=require('../../utils/classification').find(this._categoryId);if(project)wx.redirectTo({url:'/pages/publish-form/index?categoryId='+encodeURIComponent(project.id)});else wx.navigateBack();},
 goBack(){if(!this.data.busy)wx.navigateBack({delta:1,fail:()=>wx.switchTab({url:'/pages/me/index'})});},
 revoke(){
  if(this.data.busy)return;
  const owner=tabs.context(),active=()=>!this._disposed&&owner===tabs.context();
  wx.showModal({title:'解除手机号验证？',content:'解除后将关闭已公开的手机号，其他设备需要重新登录。',success:async r=>{
   if(!r.confirm||!active()||this.data.busy)return;
   this.setData({busy:true,error:''});
   try{await api.revokeVerifiedPhone(this.data.status.phoneReauthRequired);if(active())await this.refresh();}
   catch(e){if(active())this.setData({error:e.message});}
   finally{if(active())this.setData({busy:false});}
  }});
 },
 openAction(e){const id=e.currentTarget.dataset.id;if(id)wx.navigateTo({url:'/pages/verification/index?actionId='+encodeURIComponent(id)});},
 openAppeal(e){const id=e.currentTarget.dataset.id;if(id)wx.navigateTo({url:'/pages/verification/index?appealId='+encodeURIComponent(id)});},
 appeal(e){
  if(this.data.busy)return;
  const id=e.currentTarget.dataset.id,owner=tabs.context(),active=()=>!this._disposed&&owner===tabs.context();
  wx.showModal({title:'提交处置申诉',editable:true,placeholderText:'说明申诉理由，请勿填写证件或手机号',success:async r=>{
   if(!r.confirm||!active()||this.data.busy)return;
   this.setData({busy:true});
   try{
    const {appeal}=await api.request('POST','/api/v1/me/trust/appeals',{actionId:id,reason:r.content||''},true);
    if(!active())return;
    if(this.data.actionMode)this.setData({'actionDetail.appealId':appeal.id,'actionDetail.appealStatus':appeal.status});
    else await this.refresh();
    if(active())this.openAppeal({currentTarget:{dataset:{id:appeal.id}}});
   }catch(error){if(active())api.showError(error);}
   finally{if(active())this.setData({busy:false});}
  }});
 }
});
