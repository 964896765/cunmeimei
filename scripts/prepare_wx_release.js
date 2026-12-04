'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {parseArgs} = require('node:util');
const {checkWxRelease,checkPackageSizes} = require('./check_wx_release');

async function optimizeMainIcons(destination,project,sharp){
  const mini=path.join(destination,'miniprogram');
  const icons=['assets/icons','assets/publish-industry'].flatMap(group=>{
    const directory=path.join(mini,group);
    return fs.readdirSync(directory,{withFileTypes:true})
      .filter(file=>file.isFile()&&file.name.endsWith('.png'))
      .map(file=>path.join(directory,file.name));
  });
  const before=checkPackageSizes(project,destination);
  // The IDE adds compiler output to the source estimate. Keep a 150 KiB allowance.
  const budget=before.limitBytes-150*1024;
  let saved=0;
  const ignored=project.packOptions?.ignore||[];
  const candidates=icons.map(file=>({
    file,name:path.relative(mini,file).split(path.sep).join('/'),bytes:fs.statSync(file).size,
  })).filter(({name})=>!ignored.some(rule=>rule.type==='prefix'?name.startsWith(rule.value):
    rule.type==='suffix'?name.endsWith(rule.value):rule.type==='folder'?name.startsWith(rule.value+'/'):name===rule.value))
    .sort((a,b)=>b.bytes-a.bytes||a.name.localeCompare(b.name,'en'));
  for(let offset=0;before.sizes.main-saved>budget&&offset<candidates.length;offset+=12){
    const reductions=await Promise.all(candidates.slice(offset,offset+12).map(async ({file,bytes})=>{
      const optimized=await sharp(file).png({palette:true,colours:128,quality:92,dither:0.5,effort:5}).toBuffer();
      if(optimized.length>=bytes)return 0;
      fs.writeFileSync(file,optimized);
      return bytes-optimized.length;
    }));
    saved+=reductions.reduce((total,bytes)=>total+bytes,0);
  }
}

function prepare({output,apiBase,appid}, root=path.resolve(__dirname,'..'),sharp) {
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
  sharp??=require('../backend/node_modules/sharp');
  fs.mkdirSync(destination);
  fs.cpSync(client,path.join(destination,'miniprogram'),{recursive:true,errorOnExist:true});
  fs.writeFileSync(path.join(destination,'project.config.json'),JSON.stringify(project,null,2)+'\n');
  fs.writeFileSync(path.join(destination,'miniprogram/utils/runtime.js'),'module.exports = '+JSON.stringify(runtime,null,2)+';\n');
  return optimizeMainIcons(destination,project,sharp).then(()=>{
    const packages=checkPackageSizes(project,destination);
    if(!packages.ok)throw Error('WeChat source package limit exceeded: '+packages.overLimit.map(name=>name+' ('+packages.sizes[name]+' bytes)').join(', '));
    return destination;
  });
}

if(require.main===module){
  try {
    const {values} = parseArgs({options:{output:{type:'string'},source:{type:'string'},'api-base':{type:'string'},appid:{type:'string'}}});
    prepare({output:values.output,apiBase:values['api-base'],appid:values.appid},values.source&&path.resolve(values.source))
      .then(result=>console.log(result)).catch(error=>{console.error(error.message);process.exitCode=1;});
  } catch(error) {
    console.error(error.message);
    process.exitCode=1;
  }
}

module.exports = {prepare};
