const api=require('../../utils/api');
const {blocks}=require('../../utils/legal-content');
const titles={terms:'用户协议',privacy:'隐私政策',publication:'信息发布须知',memorial:'纪念馆资料处理说明'};

Page({
 data:{title:titles.privacy,body:'',blocks:[],loading:true,error:''},
 onLoad(options={}){
  this.kind=Object.hasOwn(titles,options.kind)?options.kind:'privacy';
  this.memorialTheme=this.kind==='memorial';
  this.setData({title:titles[this.kind]});
 },
 onShow(){require('../../utils/visit-tracking').record('pages/legal/index');require('../../utils/theme').apply(this);return this.load();},
 onUnload(){this.disposed=true;},
 async load(){
  this.setData({loading:true,error:''});
  try{
   const {kind}=this;
   const endpoint=kind==='publication'?'/api/v1/publication-notice':kind==='memorial'?'/api/v1/memorial/policy':'/api/v1/legal';
   const document=await api.request('GET',endpoint);
   const body=(kind==='terms'||kind==='privacy')?document[kind]:document.content;
   if(!body)throw Error('规则内容暂时无法获取，请重试。');
   if(!this.disposed)this.setData({body,blocks:blocks(body),configured:document.configured!==false});
  }catch(error){
   if(!this.disposed)this.setData({error:error.message});
  }finally{
   if(!this.disposed)this.setData({loading:false});
  }
 },
 back(){wx.navigateBack({delta:1,fail:()=>wx.switchTab({url:'/pages/home/index'})});},
 openPlatformPrivacy(){
  const unavailable=()=>wx.showToast({title:'微信隐私保护指引暂不可打开',icon:'none'});
  if(typeof wx.openPrivacyContract==='function')wx.openPrivacyContract({fail:unavailable});
  else unavailable();
 }
});
