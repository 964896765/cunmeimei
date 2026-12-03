'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {documents,consent}=require('../src/legal-documents');
const {blocks}=require('../../miniprogram/utils/legal-content');

test('current agreements show the known official contact and omit unconfigured address and phone',()=>{
 const docs=documents({contactEmail:'【填写平台隐私保护联系邮箱】'});
 assert.equal(docs.configured,false);
 assert.match(docs.operatorName,/东莞市石排青方睐软件中心/);
 assert.equal((docs.terms.match(/^## 第/gm)||[]).length,14);
 assert.equal((docs.privacy.match(/^## 第/gm)||[]).length,13);
 assert.match(docs.terms,/chenjun@qingfanglai\.cn/);
 assert.match(docs.privacy,/chenjun@qingfanglai\.cn/);
 assert.doesNotMatch(docs.terms+docs.privacy,/联系地址：|联系电话：|【填写/);
 assert.ok(!docs.terms.includes('{{'));
 assert.equal(docs.termsVersion,'terms-1.3-20261202');
 assert.equal(docs.privacyVersion,'privacy-1.6-20261203');
 assert.match(docs.privacy,/\*\*版本：V1\.6\*\*\n\*\*更新日期：2026年12月3日\*\*/);
 assert.match(docs.privacy,/捐助凭证编号或报名志愿服务/);
 assert.match(docs.terms,/当前开放地区为湖北省襄阳市/);
 assert.match(docs.terms,/帮助与反馈/);
 assert.match(docs.privacy,/腾讯地图/);
 assert.match(docs.privacy,/导出我的数据/);
 assert.match(docs.privacy,/阿里云国内短信服务处理该次短信的接收号码和验证码/);
});

test('contact and agreement changes are included in the login consent hash',()=>{
 const before=documents({operatorName:'隔离测试主体',contactEmail:'privacy@example.test'});
 const after=documents({operatorName:'隔离测试主体',contactEmail:'privacy@example.test',contactAddress:'隔离测试地址',contactPhone:'测试电话'});
 assert.notEqual(before.hash,after.hash);
 assert.throws(()=>consent({consent:true,termsVersion:before.termsVersion,privacyVersion:before.privacyVersion,legalHash:before.hash},after),{code:'LEGAL_CONSENT_REQUIRED'});
 assert.equal(consent({consent:true,termsVersion:after.termsVersion,privacyVersion:after.privacyVersion,legalHash:after.hash},after).hash,after.hash);
 assert.match(after.privacy,/联系地址：隔离测试地址/);
 assert.throws(()=>consent({consent:true,termsVersion:'terms-1.0-20261113',privacyVersion:'privacy-1.1-20261124',legalHash:after.hash},after),{code:'LEGAL_CONSENT_REQUIRED'});
});

test('legal reading preserves text while rendering headings, emphasis and list markers as native text',()=>{
 const value=blocks('# 标题\n\n## 第一条\n**版本：V1.0**\n- 内容\n<script>text only</script>');
 assert.deepEqual(value.map(block=>block.kind),['heading-1','heading-2','paragraph','bullet','paragraph']);
 assert.equal(value[2].text,'版本：V1.0');
 assert.equal(value[4].text,'<script>text only</script>');
});

test('the About reader and login use the same terms and privacy content and consent versions',async()=>{
 const docs={...documents({contactEmail:'privacy@example.test'}),wechatAvailable:true};
 const requests=[],accepted=[];
 const api={
  canUsePreviewLogin:()=>false,
  requiresDeviceEndpoint:()=>false,
  async request(method,url){requests.push([method,url]);return docs;},
  async completeLogin(nonce,payload){accepted.push(payload);return {userId:'test-account'};}
 };
 function createPage(name){
  let page;
  const modules={api,'auth-intent':{restore:()=>({nonce:'test',reason:''}),finish:async()=>{}},'legal-content':{blocks}};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../miniprogram/pages',name,'index.js'),'utf8'),{
   Page:definition=>{page=definition;},
   require:name=>modules[name.split('/').at(-1)],
   wx:{}
  });
  page.setData=values=>Object.assign(page.data,values);
  return page;
 }
 const login=createPage('login');
 login.onLoad();
 await login.load();
 for(const kind of ['terms','privacy']){
  const reader=createPage('legal');
  reader.onLoad({kind});
  await reader.load();
  assert.equal(reader.data.body,login.data.docs[kind]);
 }
 await login.login();
 assert.deepEqual(requests,[['GET','/api/v1/legal'],['GET','/api/v1/legal'],['GET','/api/v1/legal']]);
 assert.equal(accepted[0].termsVersion,docs.termsVersion);
 assert.equal(accepted[0].privacyVersion,docs.privacyVersion);
 assert.equal(accepted[0].legalHash,docs.hash);
});
