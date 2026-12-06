'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const tick=()=>new Promise(r=>setImmediate(r));
function client({platform='ios',apiBaseUrl='http://127.0.0.1:3101'}={}){
 const store=new Map(),requests=[],routes=[],faults={};let pages=[{route:'pages/detail/index',options:{id:'public-id',secret:'never-persist'},data:{comment:'private draft'}}],api,broker,loginCalls=0;
 const wx={getDeviceInfo:()=>({platform}),getStorageSync:k=>store.get(k)||'',setStorageSync:(k,v)=>{if(faults.key===k)throw Error('storage unavailable');store.set(k,v);},removeStorageSync:k=>store.delete(k),nextTick:f=>f(),login:o=>{loginCalls++;o.success({code:'temporary-code'});},request:o=>requests.push(o),navigateTo:o=>{routes.push(o.url);faults.openFailed=o.fail;if(!faults.openNoop)pages.push({route:o.url.slice(1).split('?')[0]});},navigateBack:o=>{if(faults.backNoop){o.success?.();return;}if(faults.navigation){o.fail?.({});return;}pages.pop();pages.at(-1)?.onShow?.();o.success?.();},switchTab:o=>{pages=[{route:o.url.slice(1)}];o.success?.();},redirectTo:o=>{routes.push(o.url);if(faults.navigation){o.fail?.({});return;}pages[pages.length-1]={route:o.url.slice(1).split('?')[0]};o.success?.();}};
 const load=(file,requireFn)=>{const s={module:{exports:{}},wx,getCurrentPages:()=>pages,require:requireFn,setTimeout,Uint8Array,ArrayBuffer};vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../miniprogram/utils/'+file+'.js'),'utf8'),s);return s.module.exports;};
 broker=load('auth-intent',()=>{});api=load('api',name=>name==='./auth-intent'?broker:{mode:'server',devLogin:false,devUser:'fixture-preview',apiBaseUrl});
 return {store,requests,routes,api,get broker(){return broker;},faults,cold(saved){pages=[{route:'pages/login/index'}];store.set('city_life_auth_intent_v1',saved);broker=load('auth-intent',()=>{});},get pages(){return pages;},get loginCalls(){return loginCalls;},answer(i,statusCode,data){requests[i].success({statusCode,data});},async accept(userId='owner-a'){const intent=broker.restore(),r=await api.completeLogin(intent.nonce,{consent:true});await broker.finish(intent.nonce,r);}};
}
test('test login requires a DevTools loopback connection and explicit server capability',async()=>{
 const advertised={localPreviewAvailable:true};
 const local=client({platform:'devtools'});
 assert.equal(local.api.canUsePreviewLogin(advertised),true);
 assert.equal(local.api.requiresDeviceEndpoint(),false);
 assert.equal(local.api.canUsePreviewLogin({localPreviewAvailable:false}),false);
 assert.equal(client().api.canUsePreviewLogin(advertised),false);
 assert.equal(client().api.requiresDeviceEndpoint(),true);
 assert.equal(client({apiBaseUrl:'https://example.test'}).api.requiresDeviceEndpoint(),false);
 assert.equal(client({platform:'devtools',apiBaseUrl:'https://example.test'}).api.canUsePreviewLogin(advertised),false);
 const intent=local.broker.restore();
 const result=local.api.completeLogin(intent.nonce,{},undefined,true);
 assert.equal(local.requests[0].url,'http://127.0.0.1:3101/api/v1/dev/login');
 assert.equal(local.loginCalls,0);
 local.answer(0,200,{userId:'local-preview-id',token:'temporary-preview-token-123'});
 assert.equal((await result).userId,'local-preview-id');
});
test('guests browse without wx.login; restricted requests share visible login and keep only safe return context',async()=>{
 const c=client(),pub=c.api.request('GET','/api/v1/feed');c.answer(0,200,{items:[]});await pub;assert.equal(c.loginCalls,0);assert.equal(c.routes.length,0);
 const a=c.api.request('POST','/save',{body:'do not persist'},true),b=c.api.request('GET','/private',null,true);assert.equal(c.routes.length,1);assert.equal(c.loginCalls,0);const stored=JSON.stringify([...c.store.values()]);assert.ok(!stored.includes('private draft'));assert.ok(!stored.includes('do not persist'));assert.ok(!stored.includes('secret'));
 const accepted=c.accept();await tick();c.answer(1,200,{userId:'owner-a',token:'realistic-session-token-0001'});await accepted;await tick();assert.equal(c.pages.at(-1).route,'pages/detail/index');assert.equal(c.requests.length,4);c.answer(2,200,{saved:true});c.answer(3,200,{ok:true});assert.ok((await a).saved);assert.ok((await b).ok);
});
test('cancelling login does not dispatch the original write or accept a late exchange',async()=>{
 const c=client(),p=c.api.request('POST','/mutation',{private:'draft'},true),result=p.catch(e=>e);const accepting=c.accept().catch(e=>e);await tick();c.broker.guest();c.answer(0,200,{userId:'owner-a',token:'realistic-session-token-0001'});assert.equal((await accepting).code,'AUTH_CANCELLED');assert.equal((await result).code,'AUTH_CANCELLED');assert.equal(c.api.hasSession(),false);assert.equal(c.requests.length,1);
});
test('independent phone refusal never repeats a write; verified phone returns and retries once',async()=>{
 for(const accept of [false,true]){const c=client();c.store.set('city_life_user_id','owner-a');c.store.set('city_life_v2_auth_token','realistic-session-token-0001');const p=c.api.request('POST','/publication',{draft:'held'},true).catch(e=>e);c.answer(0,403,{error:'PHONE_VERIFICATION_REQUIRED'});await tick();assert.ok(c.routes[0].includes('verification'));assert.equal(c.loginCalls,0);if(accept){c.broker.finishPhone();await tick();c.answer(1,201,{id:'created'});assert.equal((await p).id,'created');}else{c.broker.cancelPhone();assert.equal((await p).code,'PHONE_AUTH_CANCELLED');assert.equal(c.requests.length,1);}}
});
test('reauthentication as a different owner never replays previous account data',async()=>{
 const c=client();c.store.set('city_life_user_id','owner-a');c.store.set('city_life_v2_auth_token','expired-session-token-0001');const p=c.api.request('POST','/mutation',{draft:'previous-owner'},true).catch(e=>e);c.answer(0,401,{error:'SESSION_EXPIRED'});await tick();const accepted=c.accept('owner-b');await tick();c.answer(1,200,{userId:'owner-b',token:'realistic-session-token-0002'});await accepted;assert.equal((await p).code,'ACCOUNT_CHANGED');assert.equal(c.requests.length,2);
});
test('login return signals onShow to preserve in-progress detail action, then clears signal',async()=>{
 const c=client();let returning=false;c.pages[0].onShow=()=>{returning=c.broker.isReturning('pages/detail/index');};const p=c.api.login();const accepted=c.accept();await tick();c.answer(0,200,{userId:'owner-a',token:'realistic-session-token-0001'});await accepted;await p;assert.equal(returning,true);assert.equal(c.broker.isReturning('pages/detail/index'),false);
});
test('failed return navigation rejects both callers and allows an explicit cold retry without replaying the write',async()=>{
 const c=client(),p=c.api.request('POST','/mutation',{private:'must not dispatch'},true).catch(e=>e),intent=c.broker.restore();c.faults.navigation=true;const accepted=c.accept().catch(e=>e);await tick();c.answer(0,200,{userId:'owner-a',token:'realistic-session-token-0001'});assert.equal((await accepted).code,'AUTH_RETURN_FAILED');assert.equal((await p).code,'AUTH_RETURN_FAILED');assert.equal(c.requests.length,1);assert.equal(c.broker.restore(intent).route,'pages/detail/index');c.faults.navigation=false;const retry=c.accept();await tick();c.answer(1,200,{userId:'owner-a',token:'realistic-session-token-0002'});await retry;assert.equal(c.requests.length,2);assert.equal(c.pages.at(-1).route,'pages/detail/index');
});
test('a late login navigation failure neither reopens login nor interrupts a later attempt',async()=>{
 const c=client(),p=c.api.login();
 const lateFailure=c.faults.openFailed;
 c.broker.restore();
 lateFailure();
 assert.equal(c.routes.length,1);
 const accepted=c.accept();
 await tick();c.answer(0,200,{userId:'owner-a',token:'realistic-session-token-0001'});
 await accepted;await p;
 lateFailure();
 assert.equal(c.pages.at(-1).route,'pages/detail/index');
 const next=c.api.login({force:true}).catch(e=>e);
 lateFailure();
 assert.equal(c.routes.length,2);
 c.broker.cancel();
 assert.equal((await next).code,'AUTH_CANCELLED');
});
test('an actual failure to open login still uses the redirect fallback',async()=>{
 const c=client();
 c.faults.openNoop=true;
 const p=c.api.login().catch(e=>e);
 c.faults.openFailed();
 assert.equal(c.routes.length,2);
 assert.equal(c.pages.at(-1).route,'pages/login/index');
 c.broker.cancel();
 assert.equal((await p).code,'AUTH_CANCELLED');
});
test('a navigation success without returning to the original page falls back to its saved URL',async()=>{
 const c=client();c.pages[0].options={applicationId:'owned-application',noticeId:'owned-notice'};
 c.faults.backNoop=true;
 const p=c.api.login(),accepting=c.accept();
 await tick();c.answer(0,200,{userId:'owner-a',token:'realistic-session-token-0001'});
 await accepting;await p;
 assert.equal(c.pages.at(-1).route,'pages/detail/index');
 assert.equal(c.routes.at(-1),'/pages/detail/index?applicationId=owned-application&noticeId=owned-notice');
});
test('returning as another account refreshes the source page instead of preserving old private form state',async()=>{
 const c=client();c.store.set('city_life_user_id','owner-a');c.store.set('city_life_v2_auth_token','expired-session-token-0001');let preserved;c.pages[0].onShow=()=>{preserved=c.broker.isReturning('pages/detail/index');};const p=c.api.request('POST','/mutation',{},true).catch(e=>e);c.answer(0,401,{error:'SESSION_EXPIRED'});await tick();const accepted=c.accept('owner-b');await tick();c.answer(1,200,{userId:'owner-b',token:'realistic-session-token-0002'});await accepted;assert.equal((await p).code,'ACCOUNT_CHANGED');assert.equal(preserved,false);
});
test('cold login returns to safe original route without replaying lost write bodies',async()=>{
 const c=client(),old=c.api.request('POST','/mutation',{private:'lost draft'},true).catch(e=>e),saved=c.store.get('city_life_auth_intent_v1');c.broker.cancel();await old;c.cold(saved);const intent=c.broker.restore();assert.equal(intent.route,'pages/detail/index');let coldReturn;c.pages[0].onShow=()=>{coldReturn=c.broker.isReturning('pages/detail/index');};const p=c.accept();await tick();c.answer(0,200,{userId:'owner-a',token:'realistic-session-token-0001'});await p;assert.equal(c.pages.at(-1).route,'pages/detail/index');assert.equal(c.requests.length,1);assert.equal(c.broker.isReturning('pages/detail/index'),false);
});
test('partially failed session persistence cannot leave a new owner with an old token',async()=>{
 const c=client(),p=c.api.login().catch(e=>e);c.faults.key='city_life_v2_auth_token';const accepted=c.accept().catch(e=>e);await tick();c.answer(0,200,{userId:'owner-a',token:'realistic-session-token-0001'});assert.equal((await accepted).code,'SESSION_STORAGE_FAILED');assert.equal(c.store.has('city_life_user_id'),false);assert.equal(c.api.hasSession(),false);c.broker.cancel();await p;
});
test('expired account browsing history belongs to guest and cannot append to the former owner',()=>{
 const c=client(),uuid='12345678-1234-1234-1234-123456789abc';c.store.set('city_life_user_id','owner-a');c.store.set('city_life_v2_auth_token','expired');c.store.set('city_life_session_expires_at',Date.now()-1);const sandbox={module:{exports:{}},wx:{getStorageSync:k=>c.store.get(k),setStorageSync:(k,v)=>c.store.set(k,v)},require:()=>c.api};vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../miniprogram/utils/recent.js'),'utf8'),sandbox);sandbox.module.exports.record(uuid);assert.equal(c.store.has('city_life_recent_owner-a'),false);assert.equal(c.store.get('city_life_recent_guest')[0],uuid);
});
test('phone provider refreshes invalid access token once and sanitizes transport errors',async()=>{
 const {createPhoneVerifier}=require('../src/wechat-phone');let tokens=0,calls=0;const verifier=createPhoneVerifier('isolated-app','secret',async url=>({ok:true,json:async()=>url.includes('/token?')?{access_token:'token-'+(++tokens),expires_in:7200}:++calls===1?{errcode:42001}:{phone_info:{purePhoneNumber:'13900000001',countryCode:'86',watermark:{appid:'isolated-app'}}}}));assert.equal(await verifier('authorization-code'),'13900000001');assert.equal(tokens,2);assert.equal(calls,2);
 let count=0;await assert.rejects(createPhoneVerifier('appid','secret',async url=>{count++;return {ok:true,json:async()=>url.includes('/token?')?{access_token:'mock-token',expires_in:7200}:{errcode:42001}};})('code'),e=>e.code==='WECHAT_PHONE_REJECTED');assert.equal(count,4);
 await assert.rejects(createPhoneVerifier('appid','secret',async()=>{throw Error('secret URL');})('code'),e=>e.code==='WECHAT_PHONE_UNAVAILABLE'&&!e.message.includes('secret'));
});
test('versioned consent fails closed and provider returns identity without credentials',async()=>{
 const {documents,consent}=require('../src/legal-documents'),docs=documents({operatorName:'Test operator',contactEmail:'privacy@example.test'});assert.throws(()=>consent({},docs),e=>e.code==='LEGAL_CONSENT_REQUIRED');assert.throws(()=>consent({consent:true,legalHash:'stale'},docs));assert.throws(()=>consent({},documents({operatorName:' ',contactEmail:' '})),e=>e.code==='LEGAL_NOT_CONFIGURED');const accepted={consent:true,termsVersion:docs.termsVersion,privacyVersion:docs.privacyVersion,legalHash:docs.hash};assert.equal(consent(accepted,docs).hash,docs.hash);assert.notEqual(documents({operatorName:'Different operator',contactEmail:docs.contactEmail}).hash,docs.hash);
 const {provider}=require('../src/wechat-login');assert.equal(await provider('appid','server-secret',async()=>({ok:true,json:async()=>({openid:'isolated-openid',session_key:'never-return'})}))('code'),'isolated-openid');
 for(const [errcode,expected]of [[45011,'WECHAT_LOGIN_LIMIT'],[40163,'WECHAT_CODE_USED'],[40029,'WECHAT_CODE_INVALID'],[40013,'WECHAT_CONFIG_INVALID'],[40125,'WECHAT_CONFIG_INVALID'],[-1,'WECHAT_UNAVAILABLE']])await assert.rejects(provider('appid','secret',async()=>({ok:true,json:async()=>({errcode,errmsg:'sensitive fixture information'})}))('code'),e=>e.code===expected&&!e.message.includes('sensitive'));
 await assert.rejects(provider('appid','secret',async()=>{throw Error('sensitive upstream URL');})('code'),e=>e.code==='WECHAT_UNAVAILABLE'&&!e.message.includes('sensitive'));
});
