const api=require('../../utils/api'),auth=require('../../utils/auth-intent');

function privacyRequired(){
 if(typeof wx.getPrivacySetting!=='function')return Promise.resolve(false);
 return new Promise((resolve,reject)=>wx.getPrivacySetting({
  success:result=>resolve(!!result.needAuthorization),
  fail:()=>reject(Error('暂时无法核对微信隐私授权，请重试。'))
 }));
}

Page({
 data:{docs:null,loading:true,loadError:'',canRetry:true,busy:false,error:'',reason:'',needPrivacy:false},
 onLoad(){this.intent=auth.restore();this.setData({reason:this.intent.reason});},
 onShow(){require('../../utils/visit-tracking').record('pages/login/index');require('../../utils/theme').apply(this);if(!this.data.busy&&(!this.data.docs||this.data.loadError))return this.load();},
 onUnload(){this.disposed=true;if(!this.finishing)auth.leave(this.intent?.nonce);},
 async load(){
  if(this.loading||this.disposed)return;
  if(api.requiresDeviceEndpoint()){
   this.setData({loading:false,canRetry:false,loadError:'当前调试版本使用电脑本地接口，真机登录需要可访问的 HTTPS 服务。'});
   return;
  }
  this.loading=true;
  this.setData({loading:true,loadError:'',canRetry:true});
  try{
   const response=await api.request('GET','/api/v1/legal');
   if(this.disposed)return;
   const configured=response.configured&&(response.wechatAvailable||response.smsAvailable);
   const localPreview=api.canUsePreviewLogin(response)&&!configured;
   const docs={...response,localPreview};
   const previous=this.data.docs;
   const changed=!previous||['hash','configured','wechatAvailable','smsAvailable','localPreview'].some(key=>previous[key]!==docs[key]);
   const needPrivacy=configured?await privacyRequired():false;
   if(this.disposed)return;
   this.setData({...(changed?{docs}:{}),needPrivacy,
    loadError:configured||localPreview?'':'登录方式暂不可用，可稍后重试或先游客浏览。'});
  }catch(e){if(!this.disposed)this.setData({loadError:e.message});}
  finally{this.loading=false;if(!this.disposed)this.setData({loading:false});}
 },
 retry(){
  if(this.data.busy||this.data.loading)return;
  this.setData({error:''});
  return this.load();
 },
 async login(e){
  const {docs,busy,loading,loadError,needPrivacy}=this.data;
  const {preview=false,sms,privacyGranted=false}=e?.detail||{};
  if(busy||loading||loadError||!docs)return;
  const available=preview?docs.localPreview:docs.configured&&(sms?docs.smsAvailable:docs.wechatAvailable);
  if(!available||needPrivacy&&!privacyGranted)return;
  this.setData({busy:true,error:'',...(privacyGranted?{needPrivacy:false}:{})});
  try{
   const result=await api.completeLogin(this.intent.nonce,{
    consent:true,termsVersion:docs.termsVersion,privacyVersion:docs.privacyVersion,legalHash:docs.hash
   },sms,preview);
   if(this.disposed)return;
   this.finishing=true;
   await auth.finish(this.intent.nonce,result);
  }catch(e){
   this.finishing=false;
   if(e.code==='AUTH_RETURN_FAILED')this.intent=auth.restore(this.intent);
   if(e.code==='LEGAL_CONSENT_REQUIRED')await this.load();
   if(!this.disposed)this.setData({error:e.code==='AUTH_CANCELLED'?'本次登录已取消，可继续浏览或重试。':e.message});
  }finally{if(!this.disposed)this.setData({busy:false});}
 },
 modeChanged(){if(this.data.error)this.setData({error:''});},
 smsPrivacy(){this.setData({needPrivacy:false});},
 guest(){this.finishing=true;auth.guest();},
 legal(e){if(['terms','privacy'].includes(e.detail.kind))wx.navigateTo({url:'/pages/legal/index?kind='+e.detail.kind});},
 back(){this.guest();}
});
