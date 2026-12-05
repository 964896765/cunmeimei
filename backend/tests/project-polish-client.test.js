'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function client(name,handler){
 let definition;const storage=new Map([['city_life_user_id','one'],['city_life_v2_auth_token','token']]),routes=[],calls=[],modals=[],timers=new Map();let city={cityCode:'441900',label:'东莞市'},timer=0;
 const api={online:()=>true,hasSession:()=>!!storage.get('city_life_v2_auth_token'),login:async()=>{},showError(){},request:async(method,url,data)=>{calls.push({method,url,data});return handler(method,url,data);}};
 const wx={getStorageSync:k=>storage.get(k)||'',setStorageSync:(k,v)=>storage.set(k,v),showToast(){},showModal:v=>modals.push(v),navigateTo:v=>routes.push(v.url),switchTab:v=>routes.push(v.url),setClipboardData(){},stopPullDownRefresh(){}};
 const sandbox={Page:v=>definition=v,wx,getCurrentPages:()=>[{}],setTimeout:fn=>{timers.set(++timer,fn);return timer;},clearTimeout:id=>timers.delete(id),require:n=>n.endsWith('/visit-tracking')?{record(){}}:n.endsWith('/page-layout')?{show(){},hide(){},measure(){},header(){},scroll(){}}:n.endsWith('/feed-query')?require('../../miniprogram/utils/feed-query'):n.endsWith('/public-cache')?require('../../miniprogram/utils/public-cache'):n.endsWith('/api')?api:n.endsWith('/geo-context')?{current:()=>city}:n.endsWith('/theme')?{apply(){}}:n.endsWith('/shortcuts')?{load:()=>[],items:x=>x,pages:()=>[{id:'empty',items:[]}]}:n.endsWith('/navigation')?{detail:id=>routes.push('/pages/detail/index?id='+id)}:n.endsWith('/presentation')?{media:x=>'http://local'+x,item:x=>({...x,cover:x.images?.[0]||''})}:{} };
 vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../miniprogram/pages',name,'index.js'),'utf8'),sandbox);
 const page={data:structuredClone(definition.data),setData(v,done){Object.assign(this.data,v);done?.();}};for(const [key,value]of Object.entries(definition))if(typeof value==='function')page[key]=value.bind(page);
 return {page,api,storage,routes,calls,modals,timers,city:value=>{city=value;}};
}
const news={id:'10000000-0000-4000-8000-000000000001',kind:'news',title:'本机测试资讯',sourceName:'隔离来源',body:'第一段\n第二段',startsAt:new Date(Date.now()-10000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString()};

test('home keeps real public information in the feed and filters expired records', async () => {
 const records=[{id:'hero',images:['https://example.test/approved-photo.jpg'],title:'实际公开信息'},{id:'text-only',images:[],title:'另一条公开信息'},{id:'expired',images:[],expiresAt:'2020-01-01T00:00:00Z'}];
 const c=client('home',async(method,url)=>url.includes('/config')?{areas:[]}:url.includes('/feed?')?{items:records}:{banners:[],news:[news]});
 await c.page.load();
 assert.deepEqual(c.page.data.featured.map(item=>item.id),['hero','text-only']);
 assert.ok(c.calls.some(call=>call.url.includes('sort=recommended')));
});
test('home reads actual content, preserves cities and discards late responses after city changes',async()=>{
 const gate=deferred(),c=client('home',async(m,u)=>u.includes('/config')?{areas:['中心街道']}:gate.promise);const work=c.page.load();c.city({cityCode:'310100',label:'上海市'});gate.resolve({news:[news],banners:[]});await work;assert.equal(c.page.data.news.length,0);
 c.api.request=async(m,u)=>u.includes('/config')?{areas:[]}:{news:[news],banners:[]};await c.page.load();assert.equal(c.page.data.region,'上海市');assert.equal(c.page.data.news[0].id,news.id);
});
test('home preserves eligible ad images and reports cached content when a refresh fails',async()=>{
 let fail=false;const c=client('home',async(m,u)=>{if(u.includes('/config'))return {areas:[]};if(fail)throw Error('network');return {news:[news],banners:[{...news,kind:'ad',imageId:'image-1'},{...news,id:'expired',endsAt:'2020-01-01T00:00:00Z'}]};});
 await c.page.load();assert.equal(c.page.data.banners.length,1);fail=true;await c.page.load();assert.equal(c.page.data.banners.length,1);assert.ok(c.page.data.banners[0].cover);assert.equal(c.page.data.cached,true);assert.ok(c.page.data.error);assert.equal(c.page.data.loading,false);
});

test('home refresh keeps the active guide or banner and follows a reordered banner by ID', async () => {
 let response={banners:[],news:[]};
 const c=client('home',async()=>response);
 await c.page.load();
 c.page.changeBanner({detail:{current:2}});
 const refresh=c.page.load();
 assert.equal(c.page.data.bannerIndex,2);
 await refresh;
 assert.equal(c.page.data.bannerIndex,2);

 const first={...news,id:'first-banner'}, second={...news,id:'second-banner'}, third={...news,id:'third-banner'};
 response={banners:[first,second,third],news:[]};
 await c.page.load();
 assert.equal(c.page.data.bannerIndex,0);
 c.page.changeBanner({detail:{current:1}});
 response={banners:[first,third,second],news:[]};
 await c.page.load();
 assert.equal(c.page.data.bannerIndex,2);
 assert.equal(c.page.data.banners[c.page.data.bannerIndex].id,second.id);
 response={banners:[first],news:[]};
 await c.page.load();
 c.page.changeBanner({detail:{current:2}});
 assert.equal(c.page.data.bannerIndex,0);
});

test('home names Xiangyang on the first guide and keeps three distinct packaged photos', async () => {
 const c=client('home',async()=>({banners:[],news:[],items:[]}));
 await c.page.onShow();
 assert.equal(c.page.data.guides[0].title,'发现襄阳');
 const guides=c.page.data.guides;
 assert.equal(guides.length,3);
 assert.equal(new Set(guides.map(guide=>guide.photo)).size,3);
 for(const guide of guides)assert.ok(fs.existsSync(path.join(__dirname,'../../miniprogram',guide.photo)));
 c.page.guideImageError({currentTarget:{dataset:{id:'service'}}});
 assert.equal(c.page.data.failedGuidePhotos.service,true);
 assert.equal(c.page.data.failedGuidePhotos.nearby,undefined);
 assert.equal(c.page.data.failedGuidePhotos.share,undefined);
});

test('home restores cached ads after reopening, filters their schedule and isolates cities', async () => {
 const c=client('home',async()=>{throw Error('network');});
 const active={...news,kind:'ad',imageId:'image-1'};
 c.storage.set('city_life_public_cache_v1',[{key:'home:'+c.page.context(),at:Date.now(),value:{banners:[active,{...active,id:'expired',endsAt:'2020-01-01T00:00:00Z'},{...active,id:'future',startsAt:'2099-01-01T00:00:00Z',endsAt:'2099-02-01T00:00:00Z'}],news:[]}}]);
 await c.page.load();
 assert.deepEqual(c.page.data.banners.map(item=>item.id),[active.id]);
 assert.equal(c.page.data.cached,true);
 c.city({cityCode:'310100',label:'上海市'});
 await c.page.load();
 assert.equal(c.page.data.banners.length,0);
});

test('home removes a withdrawn ad when a successful response returns no placements', async () => {
 const c=client('home',async(method,url)=>url.includes('/config')?{areas:[]}:{banners:[{...news,kind:'ad',imageId:'image-1'}],news:[]});
 await c.page.load();
 c.api.request=async(method,url)=>url.includes('/config')?{areas:[]}:{banners:[],news:[]};
 await c.page.load();
 assert.equal(c.page.data.banners.length,0);
 c.api.request=async()=>{throw Error('network');};
 c.page.contentContext=undefined;
 await c.page.load();
 assert.equal(c.page.data.banners.length,0);
});
test('home backgrounding cancels refresh timers and prevents delayed private context from rendering',async()=>{
 const c=client('home',async(m,u)=>u.includes('/config')?{areas:[]}:{news:[news],banners:[]});c.page.visible=true;await c.page.load();assert.equal(c.timers.size,1);c.page.onHide();assert.equal(c.timers.size,0);
});
test('banner navigation rechecks current eligibility and cannot open after the user changes city',async()=>{
 const gate=deferred(),c=client('home',()=>gate.promise);c.page.visible=true;const opening=c.page.openBanner({currentTarget:{dataset:{id:news.id}}});c.city({cityCode:'310100',label:'上海市'});gate.resolve({item:{targetId:'target'}});await opening;assert.equal(c.routes.length,0);
});

test('home saves once during concurrent taps and ignores older hydration after a mutation',async()=>{
 const stale=deferred(),saving=deferred();
 const c=client('home',async(method,url)=>method==='PUT'?saving.promise:stale.promise);
 c.page.visible=true;c.page.version=1;
 c.page.setData({featured:[{id:'record',isSaved:false,favoriteKnown:true}]});
 const hydrate=c.page.hydrateSaved(c.page.data.featured,1,c.page.context());
 const save=c.page.toggleSaved({detail:{id:'record'}});
 await c.page.toggleSaved({detail:{id:'record'}});
 assert.equal(c.calls.filter(call=>call.method==='PUT').length,1);
 saving.resolve({saved:true});await save;
 stale.resolve({savedIds:[]});await hydrate;
 assert.equal(c.page.data.featured[0].isSaved,true);
 assert.equal(c.page.data.feed[0].isSaved,true);
});

test('home verifies unknown saved state before toggling and discards account-switched responses',async()=>{
 const c=client('home',async(method)=>method==='GET'?{savedIds:['record']}:{saved:false});
 c.page.visible=true;c.page.version=1;
 c.page.setData({featured:[{id:'record',favoriteKnown:false}]});
 await c.page.toggleSaved({detail:{id:'record'}});
 assert.equal(c.calls[1].method,'DELETE');
 assert.equal(c.page.data.featured[0].isSaved,false);
 const gate=deferred();c.api.request=()=>gate.promise;
 const saving=c.page.toggleSaved({detail:{id:'record'}});
 c.storage.set('city_life_user_id','two');gate.resolve({saved:true});await saving;
 assert.equal(c.page.data.featured[0].isSaved,false);
});

test('home login reloads the authenticated account before the first save action',async()=>{
 const c=client('home',async(method,url)=>url.includes('/config')?{areas:[]}:url.includes('/feed?')?{items:[{id:'record'}]}:url.includes('/saved-state')?{savedIds:['record']}:method==='DELETE'?{saved:false}:{banners:[],news:[]});
 c.page.visible=true;c.storage.delete('city_life_v2_auth_token');
 c.page.setData({featured:[{id:'record',isSaved:false,favoriteKnown:true}]});
 c.api.login=async()=>{c.storage.set('city_life_user_id','logged-in');c.storage.set('city_life_v2_auth_token','new-token');};
 await c.page.toggleSaved({detail:{id:'record'}});
 assert.equal(c.calls.filter(call=>call.method==='DELETE').length,1);
 assert.equal(c.calls.filter(call=>call.method==='PUT').length,0);
 assert.equal(c.page.data.featured[0].isSaved,false);
});

test('home does not mutate saved state after verification fails',async()=>{
 const c=client('home',async()=>{throw Error('network');});
 c.page.visible=true;c.page.version=1;c.page.setData({featured:[{id:'record',favoriteKnown:false}]});
 await c.page.toggleSaved({detail:{id:'record'}});
 assert.equal(c.calls.length,1);assert.equal(c.calls[0].method,'GET');
 assert.equal(c.page.data.featured[0].favoriteKnown,false);
 assert.equal(c.page.favoritePending.size,0);
});
test('information pagination deduplicates and retains earlier rows when the next page fails',async()=>{
 let fail=false;const c=client('information',async()=>{if(fail)throw Error('offline');return {items:[news],hasMore:true};});await c.page.load(true);await c.page.load(false);assert.equal(c.page.data.items.length,1);fail=true;await c.page.load(false);assert.equal(c.page.data.items.length,1);assert.ok(c.page.data.error);
});
test('information hides disabled content on retry and rejects late private report results after account changes',async()=>{
 const gate=deferred(),c=client('information',()=>gate.promise);c.page.setData({reportId:'10000000-0000-4000-8000-000000000003'});const load=c.page.load();c.storage.set('city_life_user_id','two');gate.resolve({report:{reason:'old account text'}});await load;assert.equal(c.page.data.report,null);
 const d=client('information',async()=>{throw Error('disabled');});d.page.setData({id:news.id,item:news});await d.page.load();assert.equal(d.page.data.item,null);
});
test('information report confirmation does not submit under a different account',async()=>{
 const c=client('information',async()=>({id:'report'}));c.page.setData({item:news});const work=c.page.report();c.storage.set('city_life_user_id','two');c.modals[0].success({confirm:true,content:'说明错误信息和原始来源'});await work;assert.equal(c.calls.filter(c=>c.method==='POST').length,0);
});
