'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {requestMonitor,assertRequestHealth}=require('../src/platform-monitor');

test('the health window records actual error rates and stops alerting on expired samples',()=>{
 let now=1200000;
 const monitor=requestMonitor(()=>now);
 for(let i=0;i<25;i++)monitor.record({surface:'public_api',scope:'map',status:i<5?502:200,durationMs:i<2?1020:30,outcome:'finished'});
 monitor.record({surface:'admin_web',status:500,durationMs:1,outcome:'finished'});
 const x=monitor.summary();
 assert.equal(x.items.length,1);
 assert.equal(x.items[0].requests,25);
 assert.equal(x.items[0].errors,5);
 assert.equal(x.items[0].slow,2);
 assert.throws(()=>assertRequestHealth(x),e=>e.code==='API_ERROR_RATE_HIGH_MAP');
 now+=15*60000;
 assert.deepEqual(assertRequestHealth(monitor.summary(),'API_ERROR_RATE_HIGH_MAP'),{observedRequests:0,deferResolution:true});
 for(let i=0;i<20;i++)monitor.record({surface:'public_api',scope:'map',status:429,durationMs:27,outcome:'finished'});
 assert.equal(assertRequestHealth(monitor.summary(),'API_ERROR_RATE_HIGH_MAP').deferResolution,true);
 for(let i=0;i<20;i++)monitor.record({surface:'public_api',scope:'map',status:200,durationMs:27,outcome:'finished'});
 assert.deepEqual(assertRequestHealth(monitor.summary(),'API_ERROR_RATE_HIGH_MAP'),{observedRequests:40});
});

test('only fresh measured proxy, backup and certificate evidence satisfies the snapshot monitor',()=>{
 const {assertSnapshotHealth}=require('../src/platform-monitor');
 const now=new Date().toISOString(),future=new Date(Date.now()+40*86400000).toISOString();
 const valid={stale:false,nginx:'pass',apiProxy:'pass',backupAt:now,apiCertificateUntil:future};
 assert.deepEqual(assertSnapshotHealth(valid),{});
 for(const [sample,code] of [[null,'OPS_SNAPSHOT_STALE'],[{...valid,stale:true},'OPS_SNAPSHOT_STALE'],
  [{...valid,nginx:'fail'},'OPS_PROXY_CHECK_FAILED'],[{...valid,apiProxy:null},'OPS_PROXY_CHECK_FAILED'],
  [{...valid,backupAt:null},'OPS_BACKUP_UNVERIFIED'],
  [{...valid,adminCertificateUntil:now},'OPS_CERTIFICATE_DUE']]){
  assert.throws(()=>assertSnapshotHealth(sample),error=>error.code===code);
 }
});
