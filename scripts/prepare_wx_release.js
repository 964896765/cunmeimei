'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {parseArgs} = require('node:util');
const {checkWxRelease,checkPackageSizes} = require('./check_wx_release');

function prepare({output,apiBase,appid}, root=path.resolve(__dirname,'..')) {
  if(!output||!apiBase||!appid)throw Error('Provide --output, --api-base and --appid');
  const destination = path.resolve(output);
  const client = path.join(root,'miniprogram');
  const relative = path.relative(client,destination);
  if(!relative||!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)) {
    throw Error('Choose an output directory outside the source mini program');
  }
  if(fs.existsSync(destination))throw Error('Choose a new output directory for the release project');
  const project = JSON.parse(fs.readFileSync(path.join(root,'project.config.json'),'utf8'));
  project.appid = appid;
  project.setting = {...project.setting,urlCheck:true,uploadWithSourceMap:false};
  const runtime = {mode:'server',apiBaseUrl:apiBase.replace(/\/$/,''),devLogin:false};
  const validation = checkWxRelease(project,runtime);
  if(!validation.ok)throw Error('WeChat release configuration rejected: '+validation.errors.join(', '));
  const packages=checkPackageSizes(project,root);
  if(!packages.ok)throw Error('WeChat source package limit exceeded: '+packages.overLimit.map(name=>name+' ('+packages.sizes[name]+' bytes)').join(', '));
  fs.mkdirSync(destination);
  fs.cpSync(client,path.join(destination,'miniprogram'),{recursive:true,errorOnExist:true});
  fs.writeFileSync(path.join(destination,'project.config.json'),JSON.stringify(project,null,2)+'\n');
  fs.writeFileSync(path.join(destination,'miniprogram/utils/runtime.js'),'module.exports = '+JSON.stringify(runtime,null,2)+';\n');
  return destination;
}

if(require.main===module){
  try {
    const {values} = parseArgs({options:{output:{type:'string'},'api-base':{type:'string'},appid:{type:'string'}}});
    console.log(prepare({output:values.output,apiBase:values['api-base'],appid:values.appid}));
  } catch(error) {
    console.error(error.message);
    process.exitCode=1;
  }
}

module.exports = {prepare};
