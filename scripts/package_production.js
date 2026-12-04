'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {parseArgs}=require('node:util');

const root=path.resolve(__dirname,'..');
const run=(tool,args,cwd=root)=>execFileSync(tool,args,{cwd,windowsHide:true,encoding:'utf8',maxBuffer:12*1024*1024}).trim();
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const files=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(item=>{
 const file=path.join(dir,item.name);
 if(item.isDirectory())return files(file);
 if(!item.isFile())throw Error('Unexpected file type: '+path.relative(dir,file));
 return [file];
});
const relative=(base,file)=>path.relative(base,file).split(path.sep).join('/');

function checksums(dir,selected,output){
 const manifest=selected.map(file=>hash(path.join(dir,file))+'  '+file).join('\n')+'\n';
 fs.writeFileSync(output,manifest);
}

function verify(server,archive,folder){
 const expected=files(server).map(file=>relative(server,file)).sort();
 const listed=run('tar',['-tzf',archive]).split(/\r?\n/).filter(line=>!line.endsWith('/'));
 assert.deepEqual(listed.map(file=>file.slice(folder.length+1)).sort(),expected);
 const extracted=path.join(path.dirname(server),'unpack');
 fs.mkdirSync(extracted);
 run('tar',['-xzf',archive,'-C',extracted]);
 for(const name of expected)assert.equal(hash(path.join(extracted,folder,name)),hash(path.join(server,name)),name);
}

async function packageProduction(output,evidenceFile){
 const commit=run('git',['rev-parse','HEAD']);
 const parent=path.resolve(output);
 const configNames=['DEPLOYMENT_GUIDE.md','ENV_CONFIGURATION.md','ROLLBACK_GUIDE.md','WORKBENCH_UPDATE.md'];
 fs.mkdirSync(parent,{recursive:true});
 const temp=fs.realpathSync(os.tmpdir());
 const work=fs.mkdtempSync(path.join(temp,'cunmeimei-bundle-'));
 const transfer=path.join(work,'source.tar');
 const source=path.join(work,'source');
 fs.mkdirSync(source);
 try{
  run('git',['archive','--format=tar','-o',transfer,commit,
   'backend/src','backend/admin','backend/legal','backend/migrations','backend/package.json','backend/package-lock.json','backend/.env.example',
   'apps/admin/build.mjs','miniprogram','project.config.json','scripts/prepare_wx_release.js','scripts/check_wx_release.js',
   'infrastructure/production','infrastructure/nginx','infrastructure/systemd','infrastructure/postgres']);
  run('tar',['-xf',transfer,'-C',source]);
  const backend=path.join(source,'backend');
  const {version}=JSON.parse(fs.readFileSync(path.join(backend,'package.json'),'utf8'));
  assert.match(version,/^\d+\.\d+\.\d+$/);
  const releaseId=version+'-g'+commit.slice(0,12);
  const folder='cunmeimei-production-'+releaseId+'-linux-x64';
  const archiveName=folder+'.tar.gz';
  const archiveChecksum=archiveName+'.sha256';
  const server=path.join(work,folder);
  fs.mkdirSync(server);
  const finalNames=[archiveName,archiveChecksum,'miniprogram-release','RELEASE_MANIFEST.json','ACCEPTANCE_REPORT.md','SHA256SUMS',...configNames];
  for(const item of finalNames)if(fs.existsSync(path.join(parent,item)))throw Error('Use a new output directory. Existing item: '+item);

  for(const part of ['src','admin','legal','migrations','package.json','package-lock.json','.env.example']){
   fs.cpSync(path.join(backend,part),path.join(server,'backend',part),{recursive:true});
  }
  for(const part of ['postgres','production','systemd']){
   fs.cpSync(path.join(source,'infrastructure',part),path.join(server,'infrastructure',part),{recursive:true});
  }
  fs.mkdirSync(path.join(server,'infrastructure/nginx'));
  for(const site of ['api','admin']){
   const name='dgqfl-'+site+'.conf.example';
   fs.copyFileSync(path.join(source,'infrastructure/nginx',name),path.join(server,'infrastructure/nginx',name));
  }
  for(const part of ['utils','data']){
   fs.cpSync(path.join(source,'miniprogram',part),path.join(server,'miniprogram',part),{
    recursive:true,filter:file=>fs.statSync(file).isDirectory()||file.endsWith('.js')
   });
  }
  run(process.execPath,[path.join(source,'apps/admin/build.mjs')],source);
  fs.cpSync(path.join(source,'apps/admin/dist'),path.join(server,'admin-dist'),{recursive:true});

  const project=JSON.parse(fs.readFileSync(path.join(source,'project.config.json'),'utf8'));
  const mini=path.join(work,'miniprogram-release');
  await require(path.join(source,'scripts/prepare_wx_release')).prepare({
   output:mini,appid:project.appid,apiBase:'https://api.dgqfl.xyz'
  },source,require('../backend/node_modules/sharp'));
  const {checkWxRelease,checkPackageSizes}=require(path.join(source,'scripts/check_wx_release'));
  const miniConfig=JSON.parse(fs.readFileSync(path.join(mini,'project.config.json'),'utf8'));
  assert.equal(checkWxRelease(miniConfig,require(path.join(mini,'miniprogram/utils/runtime'))).ok,true);
  const sourcePackages=checkPackageSizes(miniConfig,mini);
  assert.equal(sourcePackages.ok,true);
  fs.cpSync(mini,path.join(server,'miniprogram-release'),{recursive:true});

  const platform=Object.fromEntries(fs.readFileSync(path.join(server,'infrastructure/production/runtime.conf'),'utf8')
   .trim().split(/\r?\n/).map(line=>line.split('=')));
  const release={
   releaseId,version,commit,runtimeIdentity:true,committedAt:run('git',['show','-s','--format=%cI',commit]),
   platform:'Ubuntu 22.04 x86_64',apiOrigin:'https://api.dgqfl.xyz',adminOrigin:'https://admin.dgqfl.xyz',
   runtime:platform,migrations:fs.readdirSync(path.join(backend,'migrations')).filter(name=>/\.sql$/.test(name)).sort(),
   wechat:{appid:project.appid,apiOrigin:'https://api.dgqfl.xyz',packages:sourcePackages.sizes}
  };
  const evidence=evidenceFile?JSON.parse(fs.readFileSync(evidenceFile,'utf8')):{};
  const evidenceRows=Object.entries(evidence).map(([name,value])=>'- '+name+'：'+value);
  const report=['# 部署验收结果','', '当前版本 '+releaseId,'Git '+commit,'',
   '- 已通过：Git 快照文件筛选、后台静态构建、微信候选配置和源码包体检查。',
   '- 已通过：Linux 部署包解压，文件清单和每项 SHA256 与打包输入一致。',
   ...evidenceRows,
   '', '待实际执行的现场验收','',
   '- ECS 上的现有运行环境、真实配置、systemd 运行和 Nginx 公网切换。',
   '- 管理站域名、证书、管理员实办和微信合法请求域名。',
   '- 微信体验版上传、真实微信授权、身份一致性和业务持久化。',''
  ].join('\n');
  for(const name of configNames){
   const sourceFile=path.join(server,'infrastructure/production',name);
   const rendered=fs.readFileSync(sourceFile,'utf8').replaceAll('@RELEASE_ID@',releaseId)
    .replaceAll('@ARCHIVE_FOLDER@',folder).replaceAll('@ARCHIVE_NAME@',archiveName)
    .replaceAll('@LATEST_MIGRATION@',release.migrations.at(-1));
   fs.writeFileSync(sourceFile,rendered);
   fs.writeFileSync(path.join(server,name),rendered);
  }
  fs.writeFileSync(path.join(server,'ACCEPTANCE_REPORT.md'),report);
  fs.writeFileSync(path.join(server,'RELEASE_MANIFEST.json'),JSON.stringify(release,null,2)+'\n');
  const payload=files(server).map(file=>relative(server,file)).sort();
  assert.ok(payload.every(file=>!/(^|\/)(?:node_modules|\.git|\.env|api\.env|db-passwords)(\/|$)|\.(?:key|pem|dump)$/.test(file)));
  checksums(server,payload,path.join(server,'SHA256SUMS'));
  const archive=path.join(work,archiveName);
  run('tar',['-czf',archive,'-C',work,folder]);
  verify(server,archive,folder);
  fs.copyFileSync(archive,path.join(parent,archiveName),fs.constants.COPYFILE_EXCL);
  checksums(parent,[archiveName],path.join(parent,archiveChecksum));
  fs.cpSync(mini,path.join(parent,'miniprogram-release'),{recursive:true,errorOnExist:true});
  for(const name of [...configNames,'ACCEPTANCE_REPORT.md','RELEASE_MANIFEST.json']){
   fs.copyFileSync(path.join(server,name),path.join(parent,name),fs.constants.COPYFILE_EXCL);
  }
  const miniFiles=files(path.join(parent,'miniprogram-release')).map(file=>relative(parent,file)).sort();
  checksums(parent,[archiveName,archiveChecksum,...configNames,'ACCEPTANCE_REPORT.md','RELEASE_MANIFEST.json',...miniFiles],path.join(parent,'SHA256SUMS'));
  console.log(JSON.stringify({releaseId,commit,archive:path.join(parent,archiveName),bytes:fs.statSync(archive).size,
   sha256:hash(archive),miniprogram:path.join(parent,'miniprogram-release'),sourcePackages:sourcePackages.sizes},null,2));
 }finally{
  if(path.dirname(fs.realpathSync(work))===temp&&path.basename(work).startsWith('cunmeimei-bundle-')){
   fs.rmSync(work,{recursive:true,force:true});
  }
 }
}

try{
 const {values}=parseArgs({options:{output:{type:'string'},evidence:{type:'string'}}});
 packageProduction(values.output||path.join(root,'dist/production'),values.evidence)
  .catch(error=>{console.error(error.message);process.exitCode=1;});
}catch(error){console.error(error.message);process.exitCode=1;}
