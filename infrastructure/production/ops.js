'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {randomBytes} = require('node:crypto');

const runtimeKeys = ['NODE_ENV', 'DATA_DRIVER', 'HOST', 'PORT', 'ALLOW_DEV_LOGIN'];
const fixed = {NODE_ENV:'production', DATA_DRIVER:'postgres', HOST:'127.0.0.1', PORT:'3101', ALLOW_DEV_LOGIN:'false'};
const identities = ['cunmeimei_migrate', 'cunmeimei_runtime', 'cunmeimei_backup'];
const privateDir = '/var/lib/cunmeimei/private';

function dbUrl(file, role, db = 'cunmeimei') {
 const passwords = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
 if (passwords.length !== identities.length || passwords.some(value => !/^[0-9a-f]{48}$/.test(value))) throw Error('Database credentials file is invalid');
 if (!/^(cunmeimei|restore_drill_[a-z0-9_]{1,40})$/.test(db) || !identities.includes(role)) throw Error('Unexpected database target');
 return 'postgresql://' + role + ':' + passwords[identities.indexOf(role)] + '@127.0.0.1:5432/' + db;
}

function writeConfig(backend, file, secrets) {
 const names = ['WECHAT_APPID','WECHAT_SECRET','PLATFORM_OPERATOR_NAME','PRIVACY_CONTACT_EMAIL','PLATFORM_CONTACT_ADDRESS',
  'PLATFORM_CONTACT_PHONE','ADMIN_ORIGIN','SERVICE_AREAS','TENCENT_MAP_KEY'];
 const values = fs.readFileSync(0,'utf8').replace(/\n$/,'').split('\n');
 if(values.length !== names.length || values.some(value => /[\u0000-\u001f\u007f]/.test(value))) throw Error('Each setting must occupy one line');
 const env = {...fixed,DATABASE_URL:dbUrl(secrets,'cunmeimei_runtime'),PRIVATE_UPLOAD_DIR:privateDir,
  PHONE_ENCRYPTION_KEY:randomBytes(32).toString('base64'),TRUSTED_PROXY_IPS:'127.0.0.1',
  PLATFORM_PUBLISH_APPROVED:'false',PLATFORM_CONTACT_APPROVED:'false',SMS_AUTH_ENABLED:'false',
  CHARITY_ENABLED:'false',MEMORIAL_PUBLIC_ENABLED:'false',...Object.fromEntries(names.map((name,i)=>[name,values[i].trim()]))};
 const {validateDeployment} = require(path.join(backend,'src/deployment-check'));
 const validation = validateDeployment(env, path.dirname(backend), {requireProduction:true});
 if(!validation.ok) throw Error('Production configuration blocked: '+validation.errors.join(', '));
 fs.writeFileSync(file,Object.entries(env).map(([key,value])=>key+'='+JSON.stringify(value)).join('\n')+'\n',{flag:'wx',mode:0o600});
}

function readConfig(file) {
 const result = {};
 for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)){
  if(!line.trim()||line.trimStart().startsWith('#'))continue;
  const match=/^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
  if(!match)throw Error('Invalid production environment line');
  const [,key,raw]=match;
  if(Object.hasOwn(result,key))throw Error('Duplicate environment key: '+key);
  let value;
  try{value=raw.startsWith('"')?JSON.parse(raw):raw;}
  catch{throw Error('Invalid environment value: '+key);}
  if(typeof value!=='string'||/[\u0000-\u001f\u007f]/.test(value))throw Error('Invalid environment value: '+key);
  result[key]=value;
 }
 if(runtimeKeys.some(key=>result[key]!==fixed[key])||result.PRIVATE_UPLOAD_DIR!==privateDir)throw Error('Unexpected service configuration for the production deployment');
 return result;
}

function stageSmsConfig(backend, file, target, mode, env) {
 const {credentialsValid,signature,template,endpoint}=require(path.join(backend,'src/aliyun-sms'));
 if(typeof credentialsValid!=='function')throw Error('Update to the SMS release before configuring credentials');
 if(!['enable','disable'].includes(mode))throw Error('Invalid SMS configuration operation');
 const updates={SMS_AUTH_ENABLED:String(mode==='enable')};
 if(mode==='enable'){
  const keys=fs.readFileSync(0,'utf8').replace(/\r?\n$/,'').split(/\r?\n/);
  if(keys.length!==2||!credentialsValid(...keys))throw Error('Invalid Alibaba Cloud AccessKey format');
  Object.assign(updates,{
   ALIBABA_CLOUD_ACCESS_KEY_ID:keys[0],
   ALIBABA_CLOUD_ACCESS_KEY_SECRET:keys[1],
   ALIBABA_CLOUD_SMS_SIGN_NAME:signature,
   ALIBABA_CLOUD_SMS_TEMPLATE_CODE:template,
   ALIBABA_CLOUD_SMS_ENDPOINT:endpoint,
   SMS_CODE_PEPPER:env.SMS_CODE_PEPPER||randomBytes(32).toString('base64'),
  });
 }
 stageConfig(backend,file,target,env,updates);
}

function stageMapConfig(backend,file,target,env){
 const [key,signingKey,...extra]=fs.readFileSync(0,'utf8').replace(/\r?\n$/,'').split(/\r?\n/);
 if(extra.length||!/^[A-Za-z0-9_-]{12,128}$/.test(key||'')||!/^([A-Za-z0-9_-]{12,128})?$/.test(signingKey??''))
  throw Error('Invalid Tencent WebService key format');
 stageConfig(backend,file,target,env,{TENCENT_MAP_KEY:key,TENCENT_MAP_SIGNING_KEY:signingKey||''});
}

function stageConfig(backend,file,target,env,updates){
 const {validateDeployment}=require(path.join(backend,'src/deployment-check'));
 const validation=validateDeployment({...env,...updates},path.dirname(backend),{requireProduction:true});
 if(!validation.ok)throw Error('Configuration preflight blocked: '+validation.errors.join(', '));
 const original=fs.readFileSync(file,'utf8');
 const rendered=original.replace(/^[A-Z][A-Z0-9_]*=.*$/gm,line=>{
  const key=line.slice(0,line.indexOf('='));
  if(!Object.hasOwn(updates,key))return line;
  const next=key+'='+JSON.stringify(updates[key]);
  delete updates[key];
  return next;
 });
 const extra=Object.entries(updates).map(([key,value])=>key+'='+JSON.stringify(value)).join('\n');
 fs.writeFileSync(target,rendered+(rendered.endsWith('\n')?'':'\n')+(extra?extra+'\n':''),{flag:'wx',mode:0o600});
}

function node(script, args, env) {
 const run=spawnSync(process.execPath,[script,...args],{env,stdio:'inherit'});
 if(run.error||run.signal||run.status!==0)throw Error('Failed: '+path.basename(script));
}

async function databaseStatus(backend, dsn, mode) {
 const {Pool}=require(path.join(backend,'node_modules/pg'));
 const pool=new Pool({connectionString:dsn,max:1,connectionTimeoutMillis:5000});
 try{
  if(mode==='admin-count'){
   const rows=(await pool.query('SELECT count(*)::int total FROM admin_accounts')).rows;
   console.log(rows[0].total);
   return;
  }
  const {checkMigrations,manifest}=require(path.join(backend,'src/schema-migrations'));
  const state=await checkMigrations(pool);
  if(state.altered.length||state.unexpected.length)throw Error('Database migration history differs from this release');
  if(state.ok)console.log('current');
  else if(state.missing.length!==manifest().length)console.log('pending');
  else{
   const {rows}=await pool.query("SELECT count(*)::int total FROM pg_tables WHERE schemaname='public' AND tablename<>'schema_migrations'");
   console.log(rows[0].total?'pending':'empty');
  }
 }finally{await pool.end();}
}

async function main(){
 const [action,backendPath,config,secrets,...args]=process.argv.slice(2);
 const backend=path.resolve(backendPath);
 if(action==='write-config')return writeConfig(backend,config,secrets);
 if(action==='schema-state')return databaseStatus(backend,dbUrl(secrets,'cunmeimei_migrate'),action);
 if(['backup-db','restore-db'].includes(action)){
  const {backup,restoreDrill}=require(path.join(backend,'src/database-recovery'));
  if(action==='backup-db')backup(dbUrl(secrets,'cunmeimei_backup'),args[0]);
  else restoreDrill(dbUrl(secrets,'cunmeimei_migrate',args[1]),args[0]);
  return;
 }
 if(action==='restore-schema-state'){
  if(!/^restore_drill_[a-z0-9_]{1,40}$/.test(args[0]||''))throw Error('Choose an isolated restore database');
  return databaseStatus(backend,dbUrl(secrets,'cunmeimei_migrate',args[0]),'schema-state');
 }
 const env=readConfig(config);
 if(env.DATABASE_URL!==dbUrl(secrets,'cunmeimei_runtime'))throw Error('Runtime database credentials do not match the managed credentials file');
 if(['claim-system-operation','finish-system-operation','observe-backend-process'].includes(action)){
  const {Pool}=require(path.join(backend,'node_modules/pg'));
  const queue=require(path.join(backend,'src/system-operation-queue'));
  const pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:5000});
  try{
   if(action==='claim-system-operation'){
    const item=await queue.claim(pool);
    if(item)console.log(item.id+' '+item.action);
   }else if(action==='observe-backend-process'){
    if(!['yes','no'].includes(args[1]))throw Error('Invalid availability history');
    await queue.observe(pool,args[0],args[1]==='yes');
   }else{
    if(!['passed','failed'].includes(args[1])||!await queue.finish(pool,args[0],args[1]==='passed',
     {code:args[2]||undefined,backupRef:args[3]||null})) throw Error('Unable to close system operation');
   }
  }finally{await pool.end();}
  return;
 }
 if(action==='stage-sms-config')return stageSmsConfig(backend,config,args[0],args[1],env);
 if(action==='stage-map-config')return stageMapConfig(backend,config,args[0],env);
 if(action==='preflight')return node(path.join(backend,'src/preflight.js'),[],env);
 if(action==='admin-count')return databaseStatus(backend,env.DATABASE_URL,action);
 if(action==='admin-origin'){console.log(env.ADMIN_ORIGIN);return;}
 if(action==='appid'){console.log(env.WECHAT_APPID);return;}
 if(action==='bootstrap-admin')return node(path.join(backend,'src/bootstrap-admin.js'),args,env);
 if(action==='migrate')return node(path.join(backend,'src/migrate.js'),[],{...env,DATABASE_URL:dbUrl(secrets,'cunmeimei_migrate')});
 throw Error('Unknown deployment operation');
}

main().catch(error=>{
 const message=typeof error.code==='string'&&/^(?:[0-9A-Z]{5}|E[A-Z]+)$/.test(error.code)
  ? 'Operation failed ('+error.code+'). Check local configuration, roles and database availability.' : error.message;
 console.error(message);process.exitCode=1;
});
