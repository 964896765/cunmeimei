'use strict';
const vm=require('node:vm'),fs=require('node:fs');
const geography=require('../../../miniprogram/utils/geography');
module.exports=function clientGeo(wx,reverse=async()=>({cityCode:geography.serviceCity.code})){
 const sandbox={module:{exports:{}},wx,require:name=>name==='./geography'?geography:{request:reverse}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../../../miniprogram/utils/geo-context'),'utf8'),sandbox);
 return sandbox.module.exports;
};
