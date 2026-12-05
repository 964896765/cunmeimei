'use strict';
const api=require('./api');
const key='city_life_visit_statistics_v1';
const enabled=()=>wx.getStorageSync(key)?.enabled===true;
function randomBytes(length){
 return new Promise((resolve,reject)=>wx.getRandomValues({length,success:event=>resolve(new Uint8Array(event.randomValues)),fail:reject}));
}
const hex=bytes=>Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
async function setEnabled(value){
 if(!value){wx.removeStorageSync(key);return false;}
 if(!api.online()||typeof wx.getRandomValues!=='function')throw Error('当前微信版本暂不支持访问统计');
 const visitor=hex(await randomBytes(16));
 wx.setStorageSync(key,{enabled:true,visitor});
 return true;
}
async function record(page){
 try{
  if(!api.online())return;
  const consent=wx.getStorageSync(key);
  if(!consent?.enabled||!consent.visitor)return;
  const bytes=await randomBytes(16);
  if(wx.getStorageSync(key)?.visitor!==consent.visitor)return;
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  const value=hex(bytes),id=[value.slice(0,8),value.slice(8,12),value.slice(12,16),value.slice(16,20),value.slice(20)].join('-');
  const region=require('./geo-context').current();
  await api.recordVisit({id,visitor:consent.visitor,page,region:region.districtCode||region.cityCode||''});
 }catch{}
}
module.exports={enabled,setEnabled,record};
