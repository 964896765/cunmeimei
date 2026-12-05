const {serviceCity,findDistrict}=require('../../utils/geography');
const context=require('../../utils/geo-context');
const options=[{code:'',name:'全市范围'},...serviceCity.districts];

Page({
 data:{cityName:serviceCity.name,districts:options,selectedDistrict:'',profileOnly:false,locating:false,gpsChoice:null,error:''},
 onLoad(opts={}){
  this.returnToPrevious=opts.returnTo==='previous';
  this.setData({profileOnly:opts.purpose==='profile'});
 },
 onShow(){require('../../utils/visit-tracking').record('pages/regions/index');
  require('../../utils/theme').apply(this);
  this.setData({selectedDistrict:context.current().districtCode});
 },
 chooseDistrict(event){this.choose(event.currentTarget.dataset.code);},
 chooseLocation(){if(this.data.gpsChoice)this.choose(this.data.gpsChoice.code);},
 choose(districtCode){
  if(!options.some(option=>option.code===districtCode))return;
  const cityCode=serviceCity.code;
  if(!this.data.profileOnly){
   try{context.select(cityCode,districtCode);}
   catch(error){this.setData({error:error.message});return;}
   try{wx.removeStorageSync('city_life_v06_selected_area');}catch{}
  }
  if(this.returnToPrevious&&getCurrentPages().length>1){
   this.getOpenerEventChannel?.()?.emit?.('citySelected',{cityCode,districtCode});
   wx.navigateBack();
  }else wx.switchTab({url:'/pages/home/index'});
 },
 async locate(){
  if(this.data.locating)return;
  this.setData({locating:true,error:'',gpsChoice:null});
  try{
   const {districtCode}=await context.locate(()=>!this.unloaded);
   if(this.unloaded)return;
   this.setData({gpsChoice:{code:districtCode,name:findDistrict(districtCode)?.name||serviceCity.name}});
  }catch(error){if(!this.unloaded)this.setData({error:error.message||'定位暂不可用，可手动选择区县。'});}
  finally{if(!this.unloaded)this.setData({locating:false});}
 },
 onUnload(){this.unloaded=true;}
});
