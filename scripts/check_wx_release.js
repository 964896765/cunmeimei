'use strict';
// PRE-SUBMISSION CHECK ONLY. A pass is not a WeChat compilation, audit or store approval.
const fs=require('node:fs');
const path=require('node:path');
const {parseArgs}=require('node:util');
const packageLimit=2*1024*1024;
function checkWxRelease(project,runtime,privateProject={}){
 const errors=[];
 if(!/^wx[0-9a-f]{16}$/i.test(project?.appid||''))errors.push('REAL_APPID_REQUIRED');
 if(project?.setting?.urlCheck!==true)errors.push('DOMAIN_CHECK_MUST_BE_ENABLED');
 if(privateProject?.setting?.urlCheck===false)errors.push('PRIVATE_DOMAIN_CHECK_MUST_BE_ENABLED');
 if(runtime?.mode!=='server')errors.push('SERVER_MODE_REQUIRED');
 if(runtime?.devLogin!==false)errors.push('DEV_LOGIN_MUST_BE_DISABLED');
 const url=String(runtime?.apiBaseUrl||'');
 try{const parsed=new URL(url),host=parsed.hostname.toLowerCase();
  const publicDomain=!require('node:net').isIP(host.replace(/^\[|\]$/g,''))&&host.length<=253&&host.split('.').length>=2&&host.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))&&!/(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(host);
  if(parsed.protocol!=='https:'||!publicDomain||parsed.username||parsed.password||parsed.port||parsed.search||parsed.hash||parsed.pathname!=='/')errors.push('HTTPS_PUBLIC_API_REQUIRED');}
 catch{errors.push('HTTPS_PUBLIC_API_REQUIRED');}
 return {ok:errors.length===0,errors};
}
function checkPackageSizes(project,root){
 const client=path.resolve(root,project.miniprogramRoot||'miniprogram');
 const app=JSON.parse(fs.readFileSync(path.join(client,'app.json'),'utf8'));
 const packages=(app.subPackages||[]).map(item=>item.root.replace(/\/$/,''));
 const sizes=Object.fromEntries(['main',...packages].map(name=>[name,0]));
 const rules=project.packOptions?.ignore||[];
 const excludes=(name,rule)=>{
  if(rule.type==='folder')return name.startsWith(rule.value+'/');
  if(rule.type==='prefix')return name.startsWith(rule.value);
  if(rule.type==='suffix')return name.endsWith(rule.value);
  return rule.type==='file'&&name===rule.value;
 };
 for(const file of fs.readdirSync(client,{withFileTypes:true,recursive:true})){
  if(!file.isFile())continue;
  const filename=path.join(file.parentPath??file.path,file.name);
  const name=path.relative(client,filename).split(path.sep).join('/');
  if(rules.some(rule=>excludes(name,rule)))continue;
  const owner=packages.find(subpackage=>name.startsWith(subpackage+'/'))||'main';
  sizes[owner]+=fs.statSync(filename).size;
 }
 const overLimit=Object.keys(sizes).filter(name=>sizes[name]>=packageLimit);
 return {ok:overLimit.length===0,limitBytes:packageLimit,sizes,overLimit};
}

async function probeLoginApi(origin,fetcher=fetch){
 const failures=[];
 const checks=[
  ['/api/v1/ready','API_NOT_READY',data=>data?.ready===true],
  ['/api/v1/legal','WECHAT_LOGIN_NOT_READY',data=>data?.configured===true&&data?.productionReady===true&&data?.wechatAvailable===true&&data?.localPreviewAvailable===false]
 ];
 await Promise.all(checks.map(async ([route,code,accept])=>{
  try{
   const response=await fetcher(new URL(route,origin),{redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!response.ok||!accept(await response.json()))failures.push(code);
  }catch{failures.push(code);}
 }));
 return {ok:failures.length===0,errors:failures.sort()};
}
async function probeGeographyApi(origin,fetcher=fetch){
 try{
  const route='/api/v1/geo/reverse?latitude=32.01&longitude=112.13';
  const response=await fetcher(new URL(route,origin),{redirect:'error',signal:AbortSignal.timeout(8000)});
  const result=await response.json();
  const ok=response.ok&&result.cityCode==='420600';
  const errors=ok?[]:[result.error==='GEOCODER_NOT_CONFIGURED'?'GEOCODER_NOT_CONFIGURED':'XIANGYANG_GEOCODER_UNAVAILABLE'];
  return {ok,errors,status:response.status};
 }catch{return {ok:false,errors:['XIANGYANG_GEOCODER_UNAVAILABLE']};}
}
async function main(){
 const {values,positionals}=parseArgs({allowPositionals:true,options:{'probe-login':{type:'boolean'},'probe-geography':{type:'boolean'}}});
 if(positionals.length>1)throw Error('Specify at most one release project directory.');
 const root=positionals[0]?path.resolve(positionals[0]):path.resolve(__dirname,'..');
 const project=JSON.parse(fs.readFileSync(path.join(root,'project.config.json'),'utf8'));
 const runtime=require(path.join(root,'miniprogram/utils/runtime.js'));
 const privatePath=path.join(root,'project.private.config.json');
 const privateProject=fs.existsSync(privatePath)?JSON.parse(fs.readFileSync(privatePath,'utf8')):{};
 const configuration=checkWxRelease(project,runtime,privateProject);
 const sourcePackages=checkPackageSizes(project,root);
 const [loginApi,geographyApi]=await Promise.all([
  values['probe-login']&&configuration.ok?probeLoginApi(runtime.apiBaseUrl):null,
  values['probe-geography']&&configuration.ok?probeGeographyApi(runtime.apiBaseUrl):null
 ]);
 const errors=[...configuration.errors,...(sourcePackages.ok?[]:['SOURCE_PACKAGE_SIZE_LIMIT_EXCEEDED']),
  ...(loginApi?.errors||[]),...(geographyApi?.errors||[])];
 const report={ok:errors.length===0,errors,sourcePackages,...(loginApi?{loginApi}:{}),...(geographyApi?{geographyApi}:{})};
 console.log(JSON.stringify(report,null,2));
 if(!report.ok)process.exitCode=1;
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={checkWxRelease,checkPackageSizes,probeLoginApi,probeGeographyApi};
