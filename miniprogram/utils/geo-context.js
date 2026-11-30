'use strict';
const {serviceCity,openCity,findDistrict}=require('./geography');
const KEY='city_life_browse_city';
function current(){
 const saved=wx.getStorageSync(KEY);
 const district=saved?.cityCode===serviceCity.code?findDistrict(saved.districtCode):null;
 const selected=district?.cityCode===serviceCity.code?district:null;
 return {cityCode:serviceCity.code,districtCode:selected?.code||'',label:serviceCity.name+(selected?' · '+selected.name:'')};
}
function select(cityCode,districtCode=''){
 if(!openCity(cityCode))throw Error('目前仅开放襄阳市');
 if(districtCode&&findDistrict(districtCode)?.cityCode!==cityCode)throw Error('请选择襄阳市内的区县');
 wx.setStorageSync(KEY,{cityCode,districtCode,source:'manual'});
 return current();
}
async function locate(active=()=>true){
 const position=await new Promise((resolve,reject)=>wx.getLocation({
  type:'gcj02',success:resolve,fail:()=>reject(Error('暂未取得定位，请检查位置权限后重试。'))
 }));
 if(!active())throw Error('定位已取消');
 const {latitude,longitude}=position;
 if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180)throw Error('定位结果无效，请重试。');
 const api=require('./api');
 const result=await api.request('GET','/api/v1/geo/reverse?latitude='+latitude+'&longitude='+longitude);
 if(!openCity(result.cityCode))throw Error('当前位置不在襄阳市内，仍可手动浏览襄阳。');
 const district=findDistrict(result.districtCode);
 return {latitude,longitude,districtCode:district?.cityCode===serviceCity.code?district.code:''};
}
module.exports={current,select,locate,KEY};
