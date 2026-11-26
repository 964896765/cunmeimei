'use strict';
const goodsIntents=Object.freeze(['出售','求购','交换']);
const goodsConditions=Object.freeze(['全新','几乎全新','正常使用','需维修']);
const schemas={
 used:{businessCode:'GOODS',version:1,fields:[{key:'condition',label:'物品成色',type:'select',options:goodsConditions,placeholder:'请选择成色'},{key:'itemCategory',type:'text',render:false}]},
 housing:{businessCode:'PROPERTY',version:1,fields:[{key:'intent',label:'发布类型',type:'select',options:['出租','求租'],placeholder:'请选择出租或求租'},{key:'area',label:'面积（㎡）',type:'number',inputType:'digit',placeholder:'填写面积'},{key:'layout',label:'户型',type:'text',placeholder:'如两室一厅'}]},
 community:{businessCode:'PUBLIC',version:1,fields:[{key:'topic',label:'信息主题（选填）',type:'text',maxLength:40,placeholder:'如遗失物品、发现地点'}],notice:'用于失物招领、寻物启事等实用信息，提交后由平台审核。'},
 service:{businessCode:'SERVICE',version:1,fields:[{key:'serviceType',type:'text',render:false},{key:'expectedDate',label:'期望日期（选填）',type:'date',placeholder:'选择日期'}],notice:'这里发布的是服务需求，可预约的商家服务请到发现页查看。'}
};
function get(kind){return Object.hasOwnProperty.call(schemas,kind)?schemas[kind]:null;}
function keys(kind){return [...(get(kind)?.fields||[]).map(x=>x.key),...(kind==='used'?['brand','model','goodsIntent','exchangeFor']:[]),...(['used','housing','service'].includes(kind)?['priceMode']:[])];}
function currentVersion(kind){return kind==='used'?'4':'3';}
function fieldsFor(kind,attributes={}){
 const fields=(get(kind)?.fields||[]).filter(x=>x.render!==false).map(x=>['2','3'].includes(attributes.templateVersion)&&['condition','intent','area','layout'].includes(x.key)?{...x,label:x.label+' *'}:x);
 if(kind!=='used')return fields;
 const mobile=attributes.categoryId==='C04G01S01';
 const buying=attributes.goodsIntent==='求购';
 const phone=mobile?[{key:'brand',label:buying?'期望品牌 *':'品牌 *',type:'text',placeholder:'如 Apple、华为、小米'},{key:'model',label:buying?'期望型号 *':'型号 *',type:'text',placeholder:'如 iPhone 15 Pro 256G'}]:[];
 if(attributes.templateVersion!=='4')return attributes.templateVersion==='3'?fields:[...phone,...fields];
 const condition={...fields[0],label:buying?'期望成色（选填）':'物品成色 *'};
 return [{key:'goodsIntent',label:'发布意图 *',type:'select',options:goodsIntents},...phone,condition,
  ...(attributes.goodsIntent==='交换'?[{key:'exchangeFor',label:'希望交换的物品 *',type:'text',placeholder:'填写目标物品或可接受的范围'}]:[])];
}
function versionMatches(kind,a){
 const schema=get(kind);
 if(a.templateVersion==='4')return kind==='used'&&a.templateCode===schema.businessCode;
 if(a.goodsIntent||a.exchangeFor)return false;
 return !a.templateCode&&!a.templateVersion||!!schema&&a.templateCode===schema.businessCode&&['1','2','3'].includes(a.templateVersion);
}
function formError(kind,value,{enforceCurrent=false}={}){
 const a=value.attributes||{};
 if((value.title||'').trim().length<4)return '标题至少填写4个字。';
 if((value.detail||'').trim().length<10)return '详细描述至少填写10个字。';
 if(!enforceCurrent&&!['2','3','4'].includes(a.templateVersion))return '';
 if(!a.cityCode||!a.districtCode)return '请选择这条信息所属的城市与区县或镇街。';
 const goodsV4=kind==='used'&&a.templateVersion==='4',buying=goodsV4&&a.goodsIntent==='求购',exchange=goodsV4&&a.goodsIntent==='交换';
 if(goodsV4&&!goodsIntents.includes(a.goodsIntent))return '请选择出售、求购或交换。';
 if(kind!=='community'){
  if(!['amount','negotiable'].includes(a.priceMode))return '请选择填写金额或面议。';
  if(a.priceMode==='amount'&&!(exchange&&!value.price)&&!/^(0|[1-9]\d{0,8})(\.\d{1,2})?$/.test(value.price||''))return '请填写有效金额，最多保留两位小数。';
  if(a.priceMode==='negotiable'&&value.price!=='面议')return '面议状态与金额不一致，请重新选择。';
 }
 if(kind==='used'){
  if((!buying||a.condition)&&!goodsConditions.includes(a.condition))return '请选择物品成色。';
  if(!buying&&!(value.imageIds||[]).length)return '请至少添加一张物品照片。';
  if((a.templateVersion==='2'||goodsV4)&&a.categoryId==='C04G01S01'&&(!a.brand?.trim()||!a.model?.trim()))return '请填写手机品牌和型号。';
  if(exchange&&!a.exchangeFor?.trim())return '请填写希望交换的物品。';
  if(!exchange&&a.exchangeFor)return '只有交换信息可以填写目标物品。';
 }
 if(kind==='housing'){
  if(!['出租','求租'].includes(a.intent))return '请选择出租或求租。';
  if(!/^\d{1,5}(\.\d{1,2})?$/.test(a.area||'')||Number(a.area)<=0)return '请填写有效面积。';
  if(!a.layout?.trim())return '请填写户型。';
 }
 return '';
}
module.exports={get,keys,fieldsFor,formError,versionMatches,currentVersion,goodsIntents,formVersion:3,kinds:Object.freeze(Object.keys(schemas))};
