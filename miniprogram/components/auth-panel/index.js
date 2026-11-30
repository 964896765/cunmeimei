'use strict';
Component({
 properties:{docs:Object,loading:Boolean,loadError:String,canRetry:{type:Boolean,value:true},busy:Boolean,error:String,needPrivacy:Boolean,reason:String,themeColor:String,largeText:Boolean},
 data:{agreed:false,mode:'wechat'},
 observers:{
  'docs.hash'(){this.setData({agreed:false});},
  'docs.wechatAvailable,docs.smsAvailable'(wechat,sms){
   if(!this.choseMode&&!wechat&&sms)this.setData({mode:'sms'});
  }
 },
 methods:{
  ready(){const {docs,loading,loadError,busy}=this.properties;return !!docs&&!loading&&!loadError&&!busy;},
  agreement(e){if(this.ready())this.setData({agreed:e.detail.value.includes('consent')});},
  chooseMode(e){
   const {mode}=e.currentTarget.dataset;
   if(this.properties.busy||!['wechat','sms'].includes(mode)||mode===this.data.mode)return;
   this.choseMode=true;
   this.setData({mode});
   this.triggerEvent('modechange');
  },
  login(){
   const {needPrivacy,docs}=this.properties;
   if(this.ready()&&this.data.mode==='wechat'&&this.data.agreed&&!needPrivacy&&docs.configured&&docs.wechatAvailable)this.triggerEvent('login');
  },
  previewLogin(){if(this.ready()&&this.properties.docs.localPreview)this.triggerEvent('login',{preview:true});},
  privacyAgreed(){
   const {needPrivacy,docs}=this.properties;
   if(this.ready()&&this.data.mode==='wechat'&&this.data.agreed&&needPrivacy&&docs.configured&&docs.wechatAvailable)this.triggerEvent('login',{privacyGranted:true});
  },
  smsPrivacyAgreed(){if(this.ready()&&this.data.mode==='sms'&&this.data.agreed&&this.properties.docs.smsAvailable)this.triggerEvent('smsprivacy');},
  smsLogin(e){
   const {docs,needPrivacy}=this.properties;
   if(this.ready()&&this.data.mode==='sms'&&this.data.agreed&&!needPrivacy&&docs.configured&&docs.smsAvailable)this.triggerEvent('login',{sms:e.detail});
  },
  retry(){if(this.properties.canRetry&&!this.properties.loading&&!this.properties.busy)this.triggerEvent('retry');},
  guest(){this.triggerEvent('guest');},
  legal(e){if(!this.properties.busy)this.triggerEvent('legal',{kind:e.currentTarget.dataset.kind});}
 }
});
