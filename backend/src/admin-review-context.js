'use strict';

const {uuid}=require('./rules');
const {redact}=require('./trust-policy');
const {find}=require('../../miniprogram/utils/classification-contract');

const clean=(value,length)=>redact(value).trim().slice(0,length);
const images=values=>(Array.isArray(values)?values:[]).filter(uuid).slice(0,6);

function preview(kind,detail){
 const data=kind==='industry'?detail.payload:detail;
 if(!data||!['publication','service','industry','homecontent'].includes(kind))return null;
 const description=data.detail??data.description??data.body??data.summary;
 return {
  title:clean(data.title,100),
  text:clean(description,5000),
  district:clean(data.district,80),
  price:clean(data.price,80),
  imageIds:images(data.imageIds??[data.imageId]),
  ...(kind==='homecontent'?{source:clean(data.sourceName,120),placement:data.kind}:{})
 };
}

async function taskContext(client,task,detail,permissions){
 const {kind,id,metadata}=task;
 const detailScope=permissions.includes('operations');
 const previewData=detailScope?preview(kind,detail):null;
 const projectId=metadata.projectId||detail.attributes?.categoryId||detail.industryLink?.project_id||'';
 const project=find(projectId);
 const context={
  district:previewData?.district||clean(metadata.district,80),
  project:project?{id:project.id,name:project.name,category:project.categoryName}:null,
  publisher:null,merchant:null,preview:previewData
 };
 if(['publication','industry','qualification','merchant'].includes(kind)&&task.userId){
  const {rows:[user]}=await client.query('SELECT id,display_name AS name FROM app_users WHERE id=$1',[task.userId]);
  if(user)context.publisher={id:user.id,name:clean(user.name,80)};
 }
 if(kind==='industryreport'&&detailScope&&uuid(metadata.entryId)){
  const {rows:[user]}=await client.query(`SELECT u.id,u.display_name AS name FROM industry_entries e
   JOIN app_users u ON u.id=e.user_id WHERE e.id=$1`,[metadata.entryId]);
  if(user)context.publisher={id:user.id,name:clean(user.name,80),role:'被举报内容发布人'};
 }
 if(kind==='service'&&metadata.merchantId){
  const {rows:[merchant]}=await client.query(`SELECT m.id,m.name,m.district,a.id AS "applicationId",u.id AS "publisherId",u.display_name AS "publisherName"
   FROM verified_merchants m JOIN merchant_applications a ON a.id=m.application_id JOIN app_users u ON u.id=a.user_id WHERE m.id=$1 AND NOT m.is_test`,[metadata.merchantId]);
  if(merchant){
   const {publisherId,publisherName,...business}=merchant;
   context.merchant={...business,name:clean(business.name,100)};
   context.publisher={id:publisherId,name:clean(publisherName,80),role:'入驻申请人'};
  }
 }
 if(kind==='merchant')context.merchant={name:clean(task.title,100),applicationId:id};
 return context;
}

module.exports={taskContext};
