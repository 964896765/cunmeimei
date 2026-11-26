'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {projects} = require('../miniprogram/utils/classification-contract');
const {contract,validate,version} = require('../backend/src/category-contracts');

const entries = projects.map(project=>contract(project.id));
const report = validate(entries);
for(const project of entries) {
  if(!fs.existsSync(path.join(__dirname,'../miniprogram',project.illustration))) {
    report.errors.push({projectId:project.projectId,code:'MISSING_ILLUSTRATION'});
  }
}
report.ok = report.errors.length===0;

const destination = process.argv[2];
if(destination&&report.ok) {
  const line = values => values.map(value=>'"'+String(value??'').replace(/"/g,'""')+'"').join(',');
  const headings = ['projectId','categoryId','groupId','name','policy','mode','intents','production','closedReason'];
  const rows = entries.map(entry=>line([entry.projectId,entry.categoryId,entry.groupId,entry.name,entry.policy,entry.mode,
    entry.intents.map(intent=>intent.name).join(' / '),entry.eligibility.production,entry.closedReason]));
  fs.mkdirSync(destination,{recursive:true});
  fs.writeFileSync(path.join(destination,'category-contracts.json'),JSON.stringify({version,entries},null,2)+'\n');
  fs.writeFileSync(path.join(destination,'category-contracts.csv'),'\uFEFF'+[line(headings),...rows].join('\n')+'\n');
  fs.writeFileSync(path.join(destination,'contract-validation.json'),JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report,null,2));
if(!report.ok)process.exitCode=1;
