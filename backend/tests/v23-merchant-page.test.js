'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const file=path.join(__dirname,'../../miniprogram/pages/merchant/index.js');
const template=fs.readFileSync(path.join(__dirname,'../../miniprogram/pages/merchant/index.wxml'),'utf8');
function mount({request,keepRefresh=false}){
 let options;
 const copied=[],dialed=[],routes=[];
 const api={online:()=>true,hasSession:()=>true,request,showError:()=>{}};
 const context={Page(o){options=o;},require(id){
  if(id.endsWith('utils/api'))return api;
  if(id.endsWith('utils/region'))return {selected:()=> '中心街道'};
  if(id.endsWith('utils/storage'))return {};
  throw Error('unexpected require '+id);
 },wx:{showToast:()=>{},setClipboardData:({data})=>copied.push(data),makePhoneCall:({phoneNumber})=>dialed.push(phoneNumber),navigateTo:({url})=>routes.push(url),getStorageSync:key=>key==='city_life_user_id'?'merchant-page-test-owner':'merchant-page-test-token'}};
 vm.runInNewContext(fs.readFileSync(file,'utf8'),context,{filename:file});
 const page={...options,data:{...options.data,loaded:true,publishingApproved:true,name:'维修店',category:'维修',district:'中心街道'},setData(x,done){Object.assign(this.data,x);done?.();},copied,dialed,routes};
 if(!keepRefresh)page.refresh=async()=>{};
 return page;
}

test('V0.23 miniapp: repeated taps cannot trigger concurrent merchant requests',async()=>{
 let called=0,done;
 const pending=new Promise(resolve=>{done=resolve;});
 const page=mount({request:async()=>{called++;await pending;return {application:{id:'first'}};}});
 const one=page.submit();
 assert.equal(page.data.submitting,true);
 await page.submit();
 assert.equal(called,1);
 done();await one;
 assert.equal(page.data.submitting,false);
 assert.match(template,/disabled="\{\{submitting\|\|loading/);
});

test('V0.23 miniapp: network failure unlocks submission button',async()=>{
 let failed=0;
 const page=mount({request:async()=>{failed++;throw Error('network error');}});
 await page.submit();
 assert.equal(page.data.submitting,false);
 await page.submit();
 assert.equal(failed,2,'a deliberate new submission should be allowed after failure');
});

test('production intake opens the exact application and offers a way to complete offline review',async()=>{
 const id='11111111-1111-4111-8111-111111111111',calls=[];
 const page=mount({keepRefresh:true,request:async(method,route)=>{
  calls.push(route);
  if(route.startsWith('/api/v1/me/merchant-application?'))
   return {application:{id,name:'维修店',status:'needs_documents',reviewerNote:'请补充登记主体资料',updatedAt:'2026-12-02T01:00:00.000Z'}};
  if(route==='/api/v1/config')return {areas:['中心街道'],categories:[{id:'merchant',enabled:true}],features:{publishingApproved:false,licenseUpload:'disabled_pending_security_review'}};
  if(route==='/api/v1/me/merchants')return {items:[]};
  if(route==='/api/v1/legal')return {contactPhone:'0710 1234567',contactEmail:'support@example.test'};
  throw Error(route);
 }});
 page.onLoad({applicationId:id});
 await page.refresh();
 assert.equal(calls[0],'/api/v1/me/merchant-application?id='+id);
 assert.equal(page.data.mode,'status');
 assert.equal(page.data.request.note,'请补充登记主体资料');
 assert.equal(page.data.request.updatedText,'2026-12-02 09:00');
 assert.equal(page.evidenceAllowed(),false);
 assert.equal(page.data.publishingApproved,false);
 page.copyNumber();
 await page.toggleSupport();
 page.copyEmail();
 page.callSupport();
 assert.deepEqual(page.copied,[id,'support@example.test']);
 assert.deepEqual(page.dialed,['07101234567']);
 page.openHistory();
 assert.deepEqual(page.routes,['/pages/merchant/index?view=history']);
 assert.match(template,/反馈办理问题/);
});
