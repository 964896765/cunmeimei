'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {checkWxRelease}=require('../../scripts/check_wx_release');
// Explicit fixtures keep this unit test independent of a developer's active AppID/mode.
const config={appid:'touristappid',setting:{urlCheck:false}};
const runtime={mode:'demo',devLogin:false,apiBaseUrl:''};
test('V0.8 release checker blocks the intentional demo configuration',()=>{
 const report=checkWxRelease(config,runtime);
 assert.equal(report.ok,false);
 for(const key of ['REAL_APPID_REQUIRED','DOMAIN_CHECK_MUST_BE_ENABLED','SERVER_MODE_REQUIRED'])assert.ok(report.errors.includes(key));
});
test('release checks reject IPs, local hosts and private domain-check overrides',()=>{
 const project={appid:'wx1234567890abcdef',setting:{urlCheck:true}};
 const runtime={mode:'server',devLogin:false,apiBaseUrl:'https://api.example.cn'};
 for(const host of ['localhost','127.0.0.2','10.0.0.1','192.168.1.2','[::1]','[::ffff:127.0.0.1]','2130706433','api.local','api.internal','api.test','api.invalid','api','api.example.cn.','-api.example.cn']){
  assert.ok(checkWxRelease(project,{...runtime,apiBaseUrl:'https://'+host}).errors.includes('HTTPS_PUBLIC_API_REQUIRED'),host);
 }
 assert.ok(checkWxRelease(project,runtime,{setting:{urlCheck:false}}).errors.includes('PRIVATE_DOMAIN_CHECK_MUST_BE_ENABLED'));
 assert.equal(checkWxRelease(project,runtime,{setting:{urlCheck:true}}).ok,true);
});
test('V0.8 release checker requires real HTTPS API and forbids dev login',()=>{
 const base={appid:'wx1234567890abcdef',setting:{urlCheck:true}};
 const ok={mode:'server',devLogin:false,apiBaseUrl:'https://api.example.cn'};
 assert.deepEqual(checkWxRelease(base,ok),{ok:true,errors:[]});
 assert.ok(checkWxRelease(base,{...ok,apiBaseUrl:'http://127.0.0.1:3100'}).errors.includes('HTTPS_PUBLIC_API_REQUIRED'));
 assert.ok(checkWxRelease(base,{...ok,devLogin:true}).errors.includes('DEV_LOGIN_MUST_BE_DISABLED'));
 assert.ok(checkWxRelease({...base,setting:{urlCheck:false}},ok).errors.includes('DOMAIN_CHECK_MUST_BE_ENABLED'));
});
test('release preparation rejects a local endpoint before creating the output directory',()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const {prepare}=require('../../scripts/prepare_wx_release');
 const output=path.join(os.tmpdir(),'citylife-rejected-'+require('node:crypto').randomUUID());
 assert.throws(()=>prepare({output,appid:'wx1234567890abcdef',apiBase:'http://127.0.0.1:3101'}),/HTTPS_PUBLIC_API_REQUIRED/);
 assert.equal(fs.existsSync(output),false);
});

test('first login probe requires database readiness and official login capability',async()=>{
 const {probeLoginApi}=require('../../scripts/check_wx_release');
 const origin='https://api.example.cn';
 const calls=[];
 const legal={configured:true,productionReady:true,wechatAvailable:true,localPreviewAvailable:false};
 const fetcher=async (url,options)=>{
  assert.equal(url.origin,origin);
  assert.equal(options.redirect,'error');
  calls.push(url.pathname);
  return {ok:true,json:async()=>url.pathname==='/api/v1/ready'?{ready:true}:legal};
 };
 assert.deepEqual(await probeLoginApi(origin,fetcher),{ok:true,errors:[]});
 assert.deepEqual(calls.sort(),['/api/v1/legal','/api/v1/ready']);
 const incomplete=await probeLoginApi(origin,async url=>{
  if(url.pathname==='/api/v1/ready')throw Error('network unavailable');
  return {ok:true,json:async()=>({...legal,localPreviewAvailable:true})};
 });
 assert.deepEqual(incomplete,{ok:false,errors:['API_NOT_READY','WECHAT_LOGIN_NOT_READY']});
});

test('Xiangyang release probe requires the correct district-level city result',async()=>{
 const {probeGeographyApi}=require('../../scripts/check_wx_release');
 const origin='https://api.example.cn';
 const run=async (status,body)=>probeGeographyApi(origin,async (url,options)=>{
  assert.equal(url.origin,origin);
  assert.equal(url.pathname,'/api/v1/geo/reverse');
  assert.equal(options.redirect,'error');
  return {ok:status===200,status,json:async()=>body};
 });
 assert.deepEqual(await run(200,{cityCode:'420600'}),{ok:true,errors:[],status:200});
 assert.deepEqual((await run(200,{cityCode:'441900'})).errors,['XIANGYANG_GEOCODER_UNAVAILABLE']);
 assert.deepEqual((await run(503,{error:'GEOCODER_NOT_CONFIGURED'})).errors,['GEOCODER_NOT_CONFIGURED']);
});

test('independent admin site serves every script and stylesheet referenced by its entry point',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const root=path.resolve(__dirname,'../..');
 const nginx=fs.readFileSync(path.join(root,'infrastructure/nginx/dgqfl-admin.conf.example'),'utf8');
 const allowed=new RegExp(nginx.match(/location ~ (\S+) \{/)[1]);
 const html=fs.readFileSync(path.join(root,'backend/admin/index.html'),'utf8');
 const assets=[...html.matchAll(/(?:src|href)="(\/admin\/[^"]+\.(?:js|css))"/g)].map(([,asset])=>asset);
 assert.ok(assets.length>0);
 for(const asset of assets){
  assert.ok(allowed.test(asset),asset);
  assert.ok(fs.existsSync(path.join(root,'backend',asset)),asset);
 }
});
