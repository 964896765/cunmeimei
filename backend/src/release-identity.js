'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {version}=require('../package.json');

function read(){
 const identity={version};
 let manifest;
 try{
  manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../../RELEASE_MANIFEST.json'),'utf8'));
 }catch(error){
  if(error.code==='ENOENT')return identity;
  throw error;
 }
 if(typeof manifest.commit!=='string'||!/^[0-9a-f]{40}$/.test(manifest.commit)||
    manifest.releaseId!==version+'-g'+manifest.commit.slice(0,12)||
    !Array.isArray(manifest.migrations)||!/^\d{3}_[a-z0-9_]+\.sql$/.test(manifest.migrations.at(-1)))
  throw Error('Invalid release manifest');
 return {...identity,releaseId:manifest.releaseId,commit:manifest.commit,expectedMigration:manifest.migrations.at(-1)};
}

module.exports={read};
