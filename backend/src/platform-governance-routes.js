'use strict';
const {ApiError}=require('./rules');
const catalog=require('../../miniprogram/utils/classification-contract');
const {topics}=require('./wechat-notices');

async function routes({p,m,req,res,url,repo,admin,body,json,legalConfig,wechatSubscriptions,externalAlerts}){
 const base='/admin/api/governance/';
 if(!p.startsWith(base)||!['GET','POST'].includes(m))return false;
 if(!repo.platformBrand)throw new ApiError(503,'GOVERNANCE_UNAVAILABLE','此功能需要 PostgreSQL 和最新数据库迁移');
 const kind=p.slice(base.length),session=admin(req),search=url.searchParams,read=m==='GET';
 const page=Number(search.get('page')||1);
 if(!Number.isInteger(page)||page<1||page>500)throw new ApiError(400,'INVALID_PAGE','页码无效');
 const input=read?null:await body(req);
 let result;
 switch(kind){
  case 'brand':
   result=read?await repo.platformBrand():await repo.changePlatformBrand(input,session);
   break;
  case 'agreements':
   result=read?await repo.adminLegal(search.get('kind')||'terms',(page-1)*10,legalConfig):await repo.publishPlatformLegal(input,session,legalConfig);
   break;
  case 'materials':{
   const project=read?search.get('project'):input.projectId;
   if(read&&!project){
    const q=(search.get('q')||'').trim().slice(0,80).toLowerCase();
    const matched=catalog.projects.filter(x=>[x.id,x.name,x.categoryName,x.group,...x.aliases].some(y=>typeof y==='string'&&y.toLowerCase().includes(q)));
    result={items:matched.slice((page-1)*20,page*20).map(x=>({id:x.id,name:x.name,category:x.categoryName,group:x.group})),hasMore:matched.length>page*20};
   }else{
    const entry=catalog.find(project);
    if(!entry?.groupId)throw new ApiError(404,'PROJECT_NOT_FOUND','分类不存在');
    result={project:{id:entry.id,name:entry.name,category:entry.categoryName,group:entry.group},
     item:read?await repo.materialRule(project):await repo.saveMaterialRule(project,input,session)};
   }
   break;
  }
  case 'wechat':{
   if(!read){result=await repo.changeWechatPolicy(input,session,wechatSubscriptions);break;}
   const policy=await repo.wechatPolicy(),items=await repo.wechatDeliveryHistory((page-1)*20);
   result={topics:Object.entries(topics).map(([topic,data])=>{
    const configured=wechatSubscriptions?.topics[topic],row=policy.find(x=>x.topic===topic);
    return {topic,label:data.label,templateId:configured?.template||null,enabled:!!configured&&row?.enabled!==false,revision:row?.revision||0};
   }),items:items.slice(0,20),hasMore:items.length>20};
   break;
  }
  case 'alerts':{
   if(!read){result=await repo.changeAlertPolicy(input,session,!!externalAlerts);break;}
   const items=await repo.alertDeliveryHistory((page-1)*20);
   result={configured:!!externalAlerts,policy:await repo.alertPolicy(),items:items.slice(0,20),hasMore:items.length>20};
   break;
  }
  case 'visits':
   if(!read)return false;
   result=search.get('overview')==='1'?await repo.visitHeadline():await repo.visitStats(Number(search.get('days')||30),search.get('route')||'',search.get('region')||'');
   break;
  default:return false;
 }
 json(res,200,result);
 return true;
}
module.exports={routes};
