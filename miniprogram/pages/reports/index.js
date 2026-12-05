'use strict';
const api=require('../../utils/api');
const navigation=require('../../utils/report-navigation');
const {context}=require('../../utils/tab-bar');
const owner=()=>wx.getStorageSync('city_life_user_id')||'';
const endpoint='/api/v1/me/report-records';
const sources=[['','全部来源'],['content','普通信息与会话'],['industry','行业项目'],['home','同城资讯'],['memorial','纪念馆']];
const states=[['','全部状态'],['pending','待核查'],['handled','已处理'],['dismissed','未采纳']];
const labels={publication:'信息举报',service:'服务举报',user:'会话用户举报',message:'站内消息举报',industry:'行业举报',home:'资讯纠错',impersonation:'纪念馆冒用',privacy:'纪念馆隐私',rights:'纪念馆权利',other:'纪念馆核查'};
const reasons={false_info:'信息失实',spam:'垃圾广告',unsafe:'存在安全风险',other:'其他问题'};
function time(value){
 if(!value)return '';
 const date=new Date(value);
 return Number.isFinite(date.getTime())?new Date(date.getTime()+8*3600000).toISOString().slice(0,16).replace('T',' '):'';
}
function present(row){
 const label=row.status==='pending'?'待核查':row.status==='handled'?'已处理':'未采纳';
 return {...row,title:labels[row.kind]||'举报记录',label,date:time(row.createdAt),reviewed:time(row.reviewedAt),
  reasonLabel:reasons[row.reason]||'',tone:row.status==='handled'?'completed':row.status==='dismissed'?'rejected':'pending'};
}
Page({
 data:{id:'',signedIn:false,loading:false,error:'',items:[],item:null,nextCursor:null,
  sourceLabels:sources.map(x=>x[1]),stateLabels:states.map(x=>x[1]),sourceIndex:0,stateIndex:0},
 onLoad(options={}){this.setData({id:options.id||''});},
 onShow(){require('../../utils/visit-tracking').record('pages/reports/index');
  require('../../utils/theme').apply(this);
  const key=context();
  if(this.account!==key)this.setData({items:[],item:null,nextCursor:null});
  this.account=key;
  this.setData({signedIn:api.hasSession()});
  if(this.data.signedIn)return this.load();
  this.setData({item:null,items:[],nextCursor:null,error:'',loading:false});
 },
 onHide(){this.version=(this.version||0)+1;},
 onUnload(){this.version=(this.version||0)+1;this.disposed=true;},
 async signIn(){
  if(this.data.loading)return;
  this.setData({loading:true,error:''});
  try{await api.login({reason:'登录后查看本人的举报与答复'});}
  catch(error){if(!this.disposed)this.setData({error:error.message});}
  finally{if(!this.disposed)this.setData({signedIn:api.hasSession(),loading:false});}
  if(!this.disposed&&api.hasSession())return this.load();
 },
 async load(more=false){
  if(this.disposed||!api.hasSession()||more&&(this.data.loading||!this.data.nextCursor))return;
  const version=this.version=(this.version||0)+1,account=context(),uid=owner(),{id,sourceIndex,stateIndex,nextCursor}=this.data;
  const suffix=id?'/'+encodeURIComponent(id):'?source='+sources[sourceIndex][0]+'&status='+states[stateIndex][0]+
   (more?'&cursor='+encodeURIComponent(nextCursor):'');
  const current=()=>!this.disposed&&version===this.version&&context()===account;
  this.setData({error:'',loading:true});
  try{
   const response=await api.request('GET',endpoint+suffix,null,true,uid);
   if(!current())return;
   if(id)this.setData({item:present(response.item)});
   else this.setData({items:[...(more?this.data.items:[]),...response.items.map(present)],nextCursor:response.nextCursor});
  }catch(error){
   if(current())this.setData({error:error.message,...(more?{}:{item:null,items:[],nextCursor:null})});
  }finally{if(current())this.setData({loading:false});}
 },
 retry(){return this.load();},
 more(){return this.load(true);},
 changeSource(event){this.setData({sourceIndex:Number(event.detail.value),items:[],nextCursor:null});return this.load();},
 changeState(event){this.setData({stateIndex:Number(event.detail.value),items:[],nextCursor:null});return this.load();},
 open(event){navigation.open(event.currentTarget.dataset.id);},
 all(){this.setData({id:'',item:null,items:[],nextCursor:null});return this.load();},
 copyNumber(){const id=this.data.item?.id;if(id)wx.setClipboardData({data:id});},
 back(){wx.navigateBack({fail:()=>wx.switchTab({url:'/pages/me/index'})});}
});
