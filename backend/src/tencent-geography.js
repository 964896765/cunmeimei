'use strict';
const geo=require('./geography');
const {ApiError}=require('./rules');

const displayCenters=geo.cities.map(city=>geo.centerForCity(city.code)).filter(Boolean);
function distance(a,b){
 const radians=Math.PI/180,lat=(b.latitude-a.latitude)*radians,lng=(b.longitude-a.longitude)*radians;
 const value=Math.sin(lat/2)**2+Math.cos(a.latitude*radians)*Math.cos(b.latitude*radians)*Math.sin(lng/2)**2;
 return 6371*2*Math.asin(Math.min(1,Math.sqrt(value)));
}
function provider(key,fetcher=global.fetch){
 return {
  async center(code){
   geo.cityReference(code);
   const center=geo.centerForCity(code);
   if(!center)throw new ApiError(404,'CITY_CENTER_UNAVAILABLE','尚未取得所选城市中心');
   return {...center,source:'administrative_display_center'};
  },
  async reverse(latitude,longitude){
   if(!key)throw new ApiError(503,'GEOCODER_NOT_CONFIGURED','自动定位解析尚未配置，可手动选择城市');
   const url=new URL('https://apis.map.qq.com/ws/geocoder/v1/');
   url.search=new URLSearchParams({location:latitude+','+longitude,get_poi:'0',key}).toString();
   let result;
   try{
    const response=await fetcher(url,{signal:AbortSignal.timeout(6000)});
    if(!response.ok)throw Error();
    const data=await response.json();
    if(data.status!==0||!data.result?.ad_info?.adcode)throw Error();
    result=data.result;
   }catch{throw new ApiError(502,'GEOCODER_UNAVAILABLE','地理服务暂不可用，请手动选择城市');}
   const raw=String(result.ad_info.adcode),city=geo.cityForCode(raw);
   if(!city)throw new ApiError(422,'CITY_OUTSIDE_CATALOG','定位城市不在当前已核验目录中，请手动选择');
   const district=geo.findDistrict(raw);
   const nearby=displayCenters.filter(center=>center.code!==city.code)
    .map(center=>({code:center.code,name:center.name,distance:distance({latitude,longitude},center)}))
    .filter(center=>center.distance<300).sort((a,b)=>a.distance-b.distance).slice(0,12)
    .map(({code,name})=>({code,name}));
   return {cityCode:city.code,cityName:city.name,districtCode:district?.cityCode===city.code?district.code:'',
    districtName:district?.cityCode===city.code?district.name:'',nearby};
  }
 };
}
module.exports={provider};
