'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function setup(request){const storage=new Map([['city_life_user_id','owner-a'],['city_life_v2_auth_token','token-a']]),calls=[];const api={hasSession:()=>true,login:async()=>{},request:async(method,url,body,...rest)=>{calls.push({method,url,body:structuredClone(body),rest});return request(method,url,body);}};const box={module:{exports:{}},require:()=>api,wx:{getStorageSync:k=>storage.get(k)||'',setStorageSync:(k,v)=>storage.set(k,structuredClone(v)),removeStorageSync:k=>storage.delete(k)},Date,Math,Set};vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../miniprogram/utils/workflow-client.js'),'utf8'),box);const page={version:1,data:{busy:false},updates:[],setData(v){Object.assign(this.data,v);this.updates.push(v);}};return {api,flow:box.module.exports,page,storage,calls};}
test('unknown write outcomes retain a durable owner-scoped request and replay the original key',async()=>{let fail=true;const s=setup(async()=>{if(fail)throw Error('network interrupted');return {order:{id:'original'}};});await assert.rejects(()=>s.flow.write(s.page,'POST','/api/v1/benefit-orders',{offerId:'offer-a',expectedCost:5},{keyed:true}));const pending=s.flow.pending();assert.ok(pending.body.clientKey);await assert.rejects(()=>s.flow.write(s.page,'POST','/api/v1/benefit-orders',{offerId:'different',expectedCost:5},{keyed:true}),/核对上次/);assert.equal(s.calls.length,1);fail=false;const r=await s.flow.resume(s.page);assert.equal(r.result.order.id,'original');assert.deepEqual(s.calls[0].body,s.calls[1].body);assert.equal(s.flow.pending(),null);});
test('a definite insufficient-points rejection clears the pending request without claiming success',async()=>{const s=setup(async()=>{const e=Error('积分余额不足');e.code='INSUFFICIENT_POINTS';throw e;});await assert.rejects(()=>s.flow.write(s.page,'POST','/api/v1/benefit-orders',{offerId:'one'},{keyed:true}));assert.equal(s.flow.pending(),null);assert.equal(s.page.data.busy,false);assert.ok(s.page.data.error.includes('不足'));});
test('definite stale or expired commerce actions release the retry slot',async()=>{
 for(const code of ['AD_CHANGED','ORDER_EXPIRED']){
  const s=setup(async()=>{throw Object.assign(Error('记录已变化，请刷新'),{code});});
  await assert.rejects(()=>s.flow.write(s.page,'POST','/api/v1/benefit-orders/order-a/cancel',{revision:1}));
  assert.equal(s.flow.pending(),null);
 }
});
test('a stale industry edit releases the retry slot so it can be saved as a copy',async()=>{
 const s=setup(async(method)=>{
  if(method==='PUT')throw Object.assign(Error('原业务已更新'),{code:'INDUSTRY_CHANGED'});
  return {entry:{id:'new-draft'}};
 });
 await assert.rejects(()=>s.flow.write(s.page,'PUT','/api/v1/industry/entries/original',{revision:1}),/已更新/);
 assert.equal(s.flow.pending(),null);
 const saved=await s.flow.write(s.page,'POST','/api/v1/industry/entries',{action:'draft'}, {keyed:true});
 assert.equal(saved.result.entry.id,'new-draft');
});
test('late results cannot populate a different account or a later page incarnation',async()=>{let resolve;const s=setup(()=>new Promise(r=>resolve=r));const write=s.flow.write(s.page,'POST','/api/v1/promotions',{title:'original'},{keyed:true});await new Promise(r=>setImmediate(r));s.storage.set('city_life_user_id','owner-b');s.page.version++;s.page.updates=[];resolve({id:'original'});const result=await write;assert.equal(result.live,false);assert.equal(s.page.updates.length,0);assert.equal(s.flow.pending(),null);});
test('failure to preserve the request prevents a business mutation from being dispatched',async()=>{const s=setup(async()=>({}));s.storage.set=(key)=>{if(key.startsWith('city_life_pending'))throw Error('quota exceeded');};await assert.rejects(()=>s.flow.write(s.page,'POST','/api/v1/industry/entries',{title:'fixture'},{keyed:true}),/quota/);assert.equal(s.calls.length,0);});

test('a confirmed nested business payload is captured before login and cannot change underneath its replay key',async()=>{const c=setup(async()=>({ok:true}));let finish;c.api.hasSession=()=>false;c.api.login=()=>new Promise(r=>finish=r);const input={title:'confirmed',fields:{detail:'original details'}},p=c.flow.write(c.page,'POST','/api/v1/industry/entries',input,{keyed:true});input.fields.detail='changed while login was open';c.api.hasSession=()=>true;finish('token-a');await p;assert.equal(c.calls[0].body.fields.detail,'original details');});

test('business progress opens the original booking from each participant workspace',async()=>{
 const file=path.resolve(__dirname,'../../miniprogram/pages/business/index.js');
 const opened=[],booking='12345678-1234-4123-8123-123456789abc';
 let definition;
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{Page:value=>definition=value,require:()=>({}),wx:{
  navigateTo:options=>opened.push(options.url)
 }});
 for(const owner of [true,false]){
  const page={data:{busy:false,body:'',date:'',time:'',item:{source_kind:'booking',is_owner:owner,booking_id:booking}}};
  await definition.original.call(page);
 }
 assert.deepEqual(opened,['/pages/merchant-bookings/index?id='+booking,'/pages/my-bookings/index?id='+booking]);
});
test('memorial retries use separate pending storage and preserve ordinary business requests', async () => {
 const state = setup(async () => { throw Error('network interrupted'); });
 await assert.rejects(() => state.flow.write(state.page, 'POST', '/api/v1/benefit-orders', { offerId: 'existing' }));
 const ordinary = state.flow.pending();
 state.page.workflowNamespace = 'memorial';
 assert.equal(state.flow.pending(state.page), null);
 await assert.rejects(() => state.flow.write(state.page, 'POST', '/api/v1/memorial/halls', { clientKey: 'memorial_fixture_key' }));
 assert.equal(state.flow.pending(state.page).url, '/api/v1/memorial/halls');
 assert.equal(state.flow.pending().url, ordinary.url);
 state.flow.abandon(state.page);
 assert.equal(state.flow.pending(state.page), null);
 assert.equal(state.flow.pending().url, ordinary.url);
});
