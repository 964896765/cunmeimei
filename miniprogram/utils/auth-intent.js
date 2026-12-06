'use strict';
const KEY='city_life_auth_intent_v1',tabs=['home','discover','publish','messages','me'].map(x=>'pages/'+x+'/index');
let pending=null,phone=null,returning='',resumed=null;
const error=(code,message)=>Object.assign(Error(message),{code});
function current(){return typeof getCurrentPages==='function'?getCurrentPages().slice(-1)[0]:null;}
const allowedRoute=route=>route==='charity/index'||/^pages\/[a-z-]+\/index$/.test(route);
function origin(){const page=current();let route=page?.route||'pages/me/index';if(!allowedRoute(route)||['pages/login/index','pages/legal/index'].includes(route))route='pages/me/index';const safe={};for(const [k,v]of Object.entries(page?.options||{}))if(['id','categoryId','projectId','own','target','merchantId','tab','type','cityCode','districtCode','recordId','reportId','noticeId','applicationId','serviceId','commentId','mode','focusId','focusKind','restore','draftId','sharedId','sourceKind','sourceId'].includes(k)&&typeof v==='string'&&v.length<=128)safe[k]=v;
 if(route==='pages/my-posts/index'&&page?.options?.from==='publish')safe.from='publish';
 if(route==='pages/industry/index'&&['dealings','materials','progress','aftercare'].includes(page?.options?.group))safe.group=page.options.group;
 if(route==='pages/business/index'&&['all','active','closed','disputed'].includes(page?.options?.filter))safe.filter=page.options.filter;
 return {route,url:'/'+route+(Object.keys(safe).length?'?'+Object.entries(safe).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&'):''),view:['saved','points','profile','account','privacy','history','service'].includes(page?.data?.mode)?page.data.mode:'',section:['privacy','notifications','data'].includes(page?.data?.settingsSection)?page.data.settingsSection:'privacy',pointsView:['rewards','ledger','appeals','rules'].includes(page?.data?.pointsView)?page.data.pointsView:'rewards'};}
function request(options={}){
 if(pending)return pending.promise;
 const intent={...origin(),nonce:'auth_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2),createdAt:Date.now(),reason:options.reason||'登录后继续刚才的操作',expectedOwner:wx.getStorageSync('city_life_user_id')||''};let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});const opening=pending={intent,promise,resolve,reject,opened:false};
 try{wx.setStorageSync(KEY,intent);}catch{pending=null;reject(error('AUTH_CONTEXT_SAVE_FAILED','无法保留返回信息，请清理空间后重试'));return promise;}
 // A native failure callback can arrive after the login page has already opened.
 const canFallback=()=>pending===opening&&!opening.opened;
 wx.navigateTo({url:'/pages/login/index',fail(){
  if(!canFallback())return;
  wx.redirectTo({url:'/pages/login/index',fail(){
   if(canFallback())cancel('登录页面暂时无法打开，请重试');
  }});
 }});
 return promise;
}
function restore(fallback){if(pending){pending.opened=true;return pending.intent;}const saved=fallback||wx.getStorageSync(KEY);const valid=saved&&typeof saved.nonce==='string'&&/^auth_[a-z0-9_]+$/.test(saved.nonce)&&typeof saved.expectedOwner==='string'&&Number.isFinite(saved.createdAt)&&Date.now()>=saved.createdAt&&Date.now()-saved.createdAt<15*60000&&allowedRoute(saved.route||'')&&!['pages/login/index','pages/legal/index'].includes(saved.route)&&typeof saved.url==='string'&&saved.url.split('?')[0]==='/'+saved.route;const intent=valid?saved:{...origin(),nonce:'auth_'+Date.now(),createdAt:Date.now(),reason:'微信登录后继续',expectedOwner:wx.getStorageSync('city_life_user_id')||''};let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});promise.catch(()=>{});pending={intent,promise,resolve,reject,cold:true};return intent;}
const isCurrent=nonce=>!!pending&&pending.intent.nonce===nonce;
function returnTo(intent,done,preserve=true){
 let settled=false;
 const complete=e=>{if(settled)return;settled=true;returning='';done(e);};
 const failed=()=>complete(error('AUTH_RETURN_FAILED','已登录，但原页面暂时无法返回，请重新打开后操作'));
 const pages=typeof getCurrentPages==='function'?getCurrentPages():[],previous=pages[pages.length-2];
 returning=preserve&&previous?.route===intent.route?intent.route:'';
 function verifyArrival(onMissing,attempt=0){
  if(settled)return;
  if(current()?.route===intent.route){complete();return;}
  if(attempt<5)setTimeout(()=>verifyArrival(onMissing,attempt+1),100);
  else onMissing();
 }
 const navigate=()=>{
  const success=()=>verifyArrival(failed);
  if(tabs.includes(intent.route))wx.switchTab({url:'/'+intent.route,success,fail:failed});
  else wx.redirectTo({url:intent.url,success,fail:failed});
 };
 if(previous?.route===intent.route)wx.navigateBack({delta:1,success:()=>verifyArrival(navigate),fail:navigate});
 else navigate();
}
function finish(nonce,result){if(!isCurrent(nonce))throw error('AUTH_CANCELLED','原登录操作已取消');const active=pending;pending=null;wx.removeStorageSync(KEY);const changed=active.intent.expectedOwner&&active.intent.expectedOwner!==result.userId;resumed=changed?null:active.intent;return new Promise((resolve,reject)=>returnTo(active.intent,e=>{if(e){active.reject(e);reject(e);return;}if(changed)active.reject(error('ACCOUNT_CHANGED','登录账号已变化，请重新核对原操作'));else{active.resolve(result.token);if(active.cold){notifyReplay(active.intent.route,{});wx.showToast?.({title:'已返回，请核对后继续操作',icon:'none'});}}resolve();},!changed));}
function cancel(message='已取消登录，可继续游客浏览'){if(!pending)return;const active=pending;pending=null;wx.removeStorageSync(KEY);active.reject(error('AUTH_CANCELLED',message));}
function leave(nonce){if(isCurrent(nonce))cancel();}
function guest(){const intent=pending?.intent||origin();cancel();returnTo(intent,()=>{});}
function requestPhone(options={}){if(phone)return phone.promise;let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});phone={promise,resolve,reject,intent:origin(),owner:wx.getStorageSync('city_life_user_id')||'',reason:options.reason||'这项业务需要单独验证手机号'};wx.navigateTo({url:'/pages/verification/index?resume=permission',fail(){cancelPhone();}});return promise;}
function finishPhone(){if(!phone)return;const p=phone;phone=null;if(p.owner!==wx.getStorageSync('city_life_user_id')){p.reject(error('ACCOUNT_CHANGED','账号已变化，请重新操作'));return;}returnTo(p.intent,e=>e?p.reject(e):p.resolve(true));}
function cancelPhone(){if(phone){const p=phone;phone=null;p.reject(error('PHONE_AUTH_CANCELLED','未完成手机号验证，可继续浏览或稍后重试'));}}
function phoneReason(){return phone?.reason||'';}
function notifyReplay(route,result){const run=()=>{const page=current();if(page?.route!==route)return;if(typeof page.onAuthResumed==='function')page.onAuthResumed(result,resumed?.route===route?resumed:{});else if(typeof page.onShow==='function')page.onShow();};if(wx.nextTick)wx.nextTick(run);else setTimeout(run,0);}
module.exports={request,restore,isCurrent,finish,cancel,leave,guest,current,origin,requestPhone,finishPhone,cancelPhone,phoneReason,notifyReplay,isReturning:route=>returning===route};
