'use strict';
const {hasRole}=require('./admin-permissions');
const {ApiError}=require('./rules'),policy=require('./trust-policy');
const fail=(status,code,message)=>{throw new ApiError(status,code,message);};
const conflictingPhone=alias=>`EXISTS(SELECT 1 FROM verified_phones other
 WHERE other.number_hmac=${alias}.number_hmac AND other.user_id<>${alias}.user_id)`;
async function guard(c,uid,action,value={},options={}){
 // Status changes still serialize, while notification foreign-key checks can proceed.
 const account=(await c.query('SELECT status,created_at FROM app_users WHERE id=$1 FOR NO KEY UPDATE',[uid])).rows[0];if(!account||account.status!=='active')fail(403,'ACCOUNT_RESTRICTED','账号目前不能执行此操作');
 const t=(await c.query('SELECT * FROM account_trust WHERE user_id=$1',[uid])).rows[0]||{},activeRisk=t.risk_until&&new Date(t.risk_until)>new Date(),risk=activeRisk?t.risk_level:'normal';
 if(activeRisk&&(action==='publish'?t.restrict_publish:t.restrict_contact))fail(403,'ACTION_RESTRICTED','此操作受到限制，可在个人中心查看原因并申诉');
 const local=(options.enabled!==true)||options.allowLocalTest&&(await c.query("SELECT 1 FROM app_identities WHERE user_id=$1 AND provider='dev_local' AND NOT EXISTS(SELECT 1 FROM app_identities WHERE user_id=$1 AND provider='wechat_miniapp')",[uid])).rows.length>0;
 if(!local){
  if(options.production&&action==='publish'&&!options.publishApproved)fail(503,'PLATFORM_PUBLISH_NOT_APPROVED','当前平台发布服务资格尚未确认');
  if(options.production&&action!=='publish'&&!options.contactApproved)fail(503,'PLATFORM_CONTACT_NOT_APPROVED','当前平台联系服务资格尚未确认');
  const phone=(await c.query(`SELECT ph.verified_until>now() AS active,
   $2::boolean AND ${conflictingPhone('ph')} AS conflict FROM verified_phones ph WHERE ph.user_id=$1`,[uid,options.production===true])).rows[0];
  if(phone?.conflict)fail(403,'PHONE_OWNERSHIP_REVIEW_REQUIRED','该手机号的历史归属需人工核验，已暂停使用此号码授权的功能');
  if(!phone?.active)fail(403,'PHONE_VERIFICATION_REQUIRED',action==='publish'?'发布前请先验证并绑定手机号':'联系或聊天前需要验证手机号');
  if(action==='publish'){
   if(value.newSubmission&&!require('../../miniprogram/utils/classification-contract').validateReference(value.attributes?.categoryId,value.attributes?.categoryVersion,value.type))fail(400,'CATEGORY_REQUIRED','请选择已开放的具体发布项目，不能省略分类绕过准入');
   if(value.type==='housing'){
    const qualified=await c.query("SELECT 1 FROM qualification_checks WHERE user_id=$1 AND scope IN ('housing',$2) AND status='verified' AND valid_until>now()",[uid,value.attributes?.categoryId||'']);
    if(!qualified.rows.length)fail(403,'QUALIFICATION_REQUIRED','此房源需要有效的房源证明或发布授权核验');
   }
  }
 }
 return {risk,newUser:new Date(account.created_at).valueOf()>Date.now()-7*86400e3,localTest:local};
}
async function audit(c,uid,action,reason,role,adminAccountId=null){
 const {rows:[record]}=await c.query('INSERT INTO trust_actions(user_id,action,reason,actor_role,admin_account_id) VALUES($1,$2,$3,$4,$5) RETURNING id',
  [uid,action,reason,role,adminAccountId]);
 await c.query('INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES($1,$2,$3,$4,$5)',
  [action,'account',uid,role+': '+reason,adminAccountId]);
 return record.id;
}
function attachTrustRepository(repo,pool){require('./trust-pagination').attachTrustPagination(repo,pool);
 repo.qualificationFor=async(uid,scope)=>(await pool.query('SELECT id,user_id AS "userId",scope,status,revision,valid_until AS "validUntil" FROM qualification_checks WHERE user_id=$1 AND scope=$2',[uid,scope])).rows[0]||null;
 const tx=async fn=>{const c=await pool.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
 repo.hasWechatIdentity=async uid=>!!(await pool.query("SELECT 1 FROM app_identities WHERE user_id=$1 AND provider='wechat_miniapp'",[uid])).rows.length;
 repo.matchesWechatIdentity=async(uid,openid)=>!!(await pool.query(
  "SELECT 1 FROM app_identities WHERE user_id=$1 AND provider='wechat_miniapp' AND provider_id=$2",[uid,openid])).rows.length;
 repo.trustOptions={};repo.configureTrust=options=>{repo.trustOptions={...options};};
 repo.assertTrust=(uid,action,value)=>tx(c=>guard(c,uid,action,value,repo.trustOptions));
 repo.trustStatus=async uid=>{
  const t=(await pool.query('SELECT * FROM account_trust WHERE user_id=$1',[uid])).rows[0]||{},
   p=(await pool.query(`SELECT masked_number,verified_until,revision,method,$2::boolean AND ${conflictingPhone('ph')} AS conflict
      FROM verified_phones ph WHERE user_id=$1`,[uid,repo.trustOptions.production===true])).rows[0],active=t.risk_until&&new Date(t.risk_until)>new Date();
  return {localTestOnly:!!repo.trustOptions.allowLocalTest&&!!(await pool.query("SELECT 1 FROM app_identities WHERE user_id=$1 AND provider='dev_local' AND NOT EXISTS(SELECT 1 FROM app_identities WHERE user_id=$1 AND provider='wechat_miniapp')",[uid])).rows.length,wechatLinked:await repo.hasWechatIdentity(uid),identityProviderAvailable:false,identityStatus:t.identity_status==='verified'&&new Date(t.identity_until)<=new Date()?'expired':t.identity_status||'unverified',identityMethod:t.identity_method||'',identityUntil:t.identity_until||null,revision:t.revision||0,phoneVerified:!!p&&!p.conflict&&new Date(p.verified_until)>new Date(),phoneBindingConflict:!!p?.conflict,maskedPhone:p?.masked_number||'',phoneMethod:p?.method||'',phoneUntil:p?.verified_until||null,qualifications:(await pool.query('SELECT scope,status,valid_until AS "validUntil" FROM qualification_checks WHERE user_id=$1 ORDER BY scope',[uid])).rows,validQualificationCount:(await pool.query("SELECT count(*)::int n FROM qualification_checks WHERE user_id=$1 AND status='verified' AND valid_until>now()",[uid])).rows[0].n,restriction:active?{publish:!!t.restrict_publish,contact:!!t.restrict_contact,until:t.risk_until}:null,actions:(await pool.query('SELECT id,action,reason,created_at AS "createdAt" FROM trust_actions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30',[uid])).rows,appeals:(await pool.query('SELECT id,action_id AS "actionId",reason,status,response,created_at AS "createdAt" FROM trust_appeals WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30',[uid])).rows};
 };
 // Identity-provider integration is deliberately unavailable. Manual business review
 // never creates an identity attestation, even for the verification administrator.
 repo.requestIdentity=async()=>fail(503,'IDENTITY_PROVIDER_NOT_CONFIGURED','合规身份核验服务尚未开通，请勿提交姓名或身份证号');
 repo.reviewIdentity=async()=>fail(503,'IDENTITY_PROVIDER_NOT_CONFIGURED','人工业务材料审核不能签发实名身份认证');
 async function lockPhoneAccount(c,uid,sessionHash){
  const account=(await c.query('SELECT status,phone_binding_revision FROM app_users WHERE id=$1 FOR UPDATE',[uid])).rows[0];
  if(account?.status!=='active')fail(403,'ACCOUNT_INACTIVE','账号已关闭或受限');
  if(sessionHash&&!(await c.query('SELECT 1 FROM app_sessions WHERE user_id=$1 AND token_sha256=$2 AND expires_at>now() FOR SHARE',[uid,sessionHash])).rowCount){
   fail(401,'SESSION_EXPIRED','登录已过期，请重新登录后验证');
  }
  return account;
 }
 async function phoneBindingChanged(c,uid,{sessionHash,revokeOtherSessions}){
  await c.query('UPDATE app_users SET phone_binding_revision=phone_binding_revision+1 WHERE id=$1',[uid]);
  if(revokeOtherSessions)await c.query('DELETE FROM app_sessions WHERE user_id=$1 AND ($2::text IS NULL OR token_sha256<>$2)',[uid,sessionHash||null]);
 }
 repo.verifyPhoneInTransaction=async(c,uid,number,method,reference,options={})=>{
  const account=await lockPhoneAccount(c,uid,options.sessionHash);
  if(options.expectedPhoneRevision!==undefined&&account.phone_binding_revision!==options.expectedPhoneRevision){
   fail(409,'SMS_CODE_STALE','手机号状态已变化，请重新获取验证码');
  }
  const previous=(await c.query('SELECT number_hmac,revision,verified_until>now() AS active FROM verified_phones WHERE user_id=$1',[uid])).rows[0];
  const sealed=policy.sealPhone(number,repo.trustOptions.phoneKey);
  const bindingChanged=previous?.number_hmac!==sealed.hmac;
  if(previous&&bindingChanged&&options.disallowReplacement){
   fail(409,'PHONE_CHANGE_REQUIRES_REAUTH','请使用旧号码和新号码的短信验证，或通过原微信账号确认解除后重新绑定');
  }
  if(method==='sms_otp'){
   const previousHmac=options.previousPhone&&policy.sealPhone(options.previousPhone,repo.trustOptions.phoneKey).hmac;
   if((previousHmac&&previous?.number_hmac!==previousHmac)||(previous&&previous.number_hmac!==sealed.hmac&&!previousHmac)){
    fail(409,'SMS_CHANGE_REQUIRED','请在已登录的手机号验证中心核对原号码并更换');
   }
  }
  // All phone writers share this lock. Legacy duplicate records stay untouched and cannot claim new SMS access.
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['verified-phone:'+sealed.hmac]);
  const blocked=await c.query("SELECT 1 FROM phone_binding_history h JOIN account_trust t ON t.user_id=h.user_id WHERE h.number_hmac=$1 AND h.user_id<>$2 AND t.risk_level='severe' AND t.risk_until>now() AND (t.restrict_publish OR t.restrict_contact) LIMIT 1",[sealed.hmac,uid]);if(blocked.rows.length)fail(403,'PHONE_REVIEW_REQUIRED','此号码存在待处理的限制记录，请联系人工复核');
  const enforceUnique=repo.trustOptions.uniquePhones===true||method==='sms_otp';
  if((await c.query("SELECT 1 FROM verified_phones WHERE number_hmac=$1 AND user_id<>$2 AND ($3 OR method='sms_otp') LIMIT 1",[sealed.hmac,uid,enforceUnique])).rowCount){
   fail(409,'PHONE_ALREADY_LINKED','该手机号无法与当前微信账号关联，请使用原微信账号或联系人工核对');
  }
  if(options.keepVerified&&previous?.active&&previous.number_hmac===sealed.hmac)return;
  await c.query("DELETE FROM phone_binding_history WHERE bound_at<now()-interval '180 days'");
  await c.query('INSERT INTO phone_binding_history(user_id,number_hmac) VALUES($1,$2) ON CONFLICT(user_id,number_hmac) DO UPDATE SET bound_at=now()',[uid,sealed.hmac]);
  await c.query("INSERT INTO verified_phones(user_id,encrypted_number,number_hmac,masked_number,method,evidence_reference,verified_until) VALUES($1,$2,$3,$4,$5,$6,now()+interval '180 days') ON CONFLICT(user_id) DO UPDATE SET encrypted_number=$2,number_hmac=$3,masked_number=$4,method=$5,evidence_reference=$6,verified_until=now()+interval '180 days',revision=verified_phones.revision+1,updated_at=now()",[uid,sealed.encrypted,sealed.hmac,sealed.masked,method,reference]);
  await c.query('UPDATE publication_contact_settings SET public_phone=false,phone_revision=NULL,consent_at=NULL,updated_at=now() WHERE publication_id IN (SELECT id FROM publications WHERE user_id=$1)',[uid]);
  if(bindingChanged)await phoneBindingChanged(c,uid,{sessionHash:options.sessionHash,revokeOtherSessions:!!previous});
  const revision=(await c.query('SELECT revision FROM verified_phones WHERE user_id=$1',[uid])).rows[0].revision;await c.query('INSERT INTO phone_authorization_events(user_id,action,phone_revision,privacy_version) VALUES($1,$2,$3,$4)',[uid,previous&&previous.number_hmac!==sealed.hmac?'rebound':'authorized',revision,require('./legal-documents').documents().privacyVersion]);
  await audit(c,uid,'phone_usage_verified','手机号使用权已核验，身份状态未自动变更',method==='wechat_phone'?'wechat_provider':method==='sms_otp'?'sms_provider':'verifier');
 };
 repo.verifyPhone=(uid,number,method,reference,options)=>tx(c=>repo.verifyPhoneInTransaction(c,uid,number,method,reference,options));
 repo.revokePhone=(uid,{sessionHash}={})=>tx(async c=>{
  await lockPhoneAccount(c,uid,sessionHash);
  const previous=(await c.query('DELETE FROM verified_phones WHERE user_id=$1 RETURNING revision',[uid])).rows[0];
  if(previous){
   await phoneBindingChanged(c,uid,{sessionHash,revokeOtherSessions:true});
   await c.query("INSERT INTO phone_authorization_events(user_id,action,phone_revision,privacy_version) VALUES($1,'withdrawn',$2,$3)",[uid,previous.revision,require('./legal-documents').documents().privacyVersion]);
   await audit(c,uid,'phone_withdrawn','本人撤回手机号验证并关闭原公开电话','owner');
  }
  await c.query('UPDATE publication_contact_settings SET public_phone=false,phone_revision=NULL,consent_at=NULL WHERE publication_id IN (SELECT id FROM publications WHERE user_id=$1)',[uid]);
 });
 repo.qualify=(uid,v,role)=>tx(async c=>{if(!hasRole(role,'verifier'))fail(403,'VERIFIER_REQUIRED','需要资质核验权限');await c.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[uid]);if(v.manuallyVerified!==true)fail(400,'VERIFICATION_CONFIRMATION_REQUIRED','必须完成材料核查');let publicationRevision=null;if(v.scope.startsWith('publication:')){const p=(await c.query('SELECT revision FROM publications WHERE id=$1 AND user_id=$2 FOR SHARE',[v.scope.slice(12),uid])).rows[0];if(!p)fail(400,'QUALIFICATION_SCOPE_MISMATCH','材料核验必须绑定该账号的对应信息');publicationRevision=p.revision;}const old=(await c.query('SELECT revision FROM qualification_checks WHERE user_id=$1 AND scope=$2',[uid,v.scope])).rows[0];if((old?.revision||0)!==v.revision)fail(409,'QUALIFICATION_CHANGED','材料核验状态已变化');await c.query("INSERT INTO qualification_checks(user_id,scope,reference,status,valid_until,publication_revision) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(user_id,scope) DO UPDATE SET reference=$3,status=$4,valid_until=$5,publication_revision=$6,revision=qualification_checks.revision+1",[uid,v.scope,policy.reference(v.reference),v.status,policy.future(v.validUntil),publicationRevision]);await audit(c,uid,'qualification_'+v.status,policy.note(v.reason),role);});
 repo.changeRisk=(uid,v,role,accountId=null)=>tx(async c=>{
  const {rows:[account]}=await c.query('SELECT status FROM app_users WHERE id=$1 FOR NO KEY UPDATE',[uid]);
  if(!account)fail(404,'NOT_FOUND','该用户不存在');
  if(account.status==='closed')fail(409,'ACCOUNT_CLOSED','账号已注销，处置记录仅可查阅');
  const {rows:[old]}=await c.query('SELECT revision FROM account_trust WHERE user_id=$1',[uid]);
  if((old?.revision||0)!==v.revision)fail(409,'TRUST_CHANGED','状态已更新');
  const severe=v.level==='severe',until=v.level==='normal'?null:policy.future(v.until,90);
  if(severe&&v.confirmed!==true)fail(400,'HUMAN_REVIEW_REQUIRED','严重处置须人工核实');
  const reason=policy.note(v.reason);
  const effect={until,restrictPublish:severe&&v.restrictPublish===true,restrictContact:severe&&v.restrictContact===true,
   publicationsClosed:0,industryApplicationsEnded:0,industryConversationsEnded:0};
  await c.query(`INSERT INTO account_trust(user_id,risk_level,risk_until,restrict_publish,restrict_contact)
   VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id) DO UPDATE
   SET risk_level=$2,risk_until=$3,restrict_publish=$4,restrict_contact=$5,revision=account_trust.revision+1,updated_at=now()`,
   [uid,v.level,until,effect.restrictPublish,effect.restrictContact]);
  const id=await audit(c,uid,'risk_'+v.level,reason,role,accountId);
  await c.query('UPDATE account_trust SET last_risk_action=$2 WHERE user_id=$1',[uid,id]);
  if(severe&&v.removePublished===true){
   const removalNote='平台因账号处置停止展示，可在站内消息查看处置及申诉。';
   const entries=(await c.query(`SELECT e.id,e.user_id FROM industry_entries e JOIN publications p ON p.id=e.id
    WHERE e.user_id=$1 AND p.user_id=$1 AND (e.status='published' OR p.status='published')
    ORDER BY e.id FOR UPDATE OF e`,[uid])).rows;
   for(const entry of entries){
    const result=await require('./industry').removeReportedIndustry(c,entry,removalNote);
    effect.industryApplicationsEnded+=result.applicationsEnded;
    effect.industryConversationsEnded+=result.conversationsEnded;
   }
   const ordinary=await c.query(`UPDATE publications p SET status='closed',moderation_reason=$2,
    reviewed_at=now(),updated_at=now(),revision=revision+1 WHERE p.user_id=$1 AND p.status='published'
    AND NOT EXISTS(SELECT 1 FROM industry_entries e WHERE e.id=p.id)`,[uid,removalNote]);
   effect.publicationsClosed=ordinary.rowCount+entries.length;
  }
  await c.query('UPDATE trust_actions SET risk_effect=$2 WHERE id=$1',[id,effect]);
  await c.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
   VALUES($1,$2,'可查看处置原因、实际影响及适用的申诉入口。','trust-action',$3)`,
   [uid,v.level==='normal'?'账号行为限制已更新':'账号处置结果',id]);
  return {id,effect};
 });
 repo.ownTrustAction=async(uid,id)=>{
  const {rows:[item]}=await pool.query(`SELECT a.id,a.action,a.reason,a.created_at AS "createdAt",a.risk_effect AS effect,
   coalesce(a.id=t.last_risk_action AND t.risk_until>now(),false) AS active,
   CASE WHEN t.risk_until>now() THEN jsonb_build_object('publish',t.restrict_publish,'contact',t.restrict_contact,'until',t.risk_until)
    END AS "currentRestriction",
   appeal.id AS "appealId",appeal.status AS "appealStatus"
   FROM trust_actions a LEFT JOIN account_trust t ON t.user_id=a.user_id
   LEFT JOIN LATERAL(SELECT id,status FROM trust_appeals WHERE user_id=a.user_id AND action_id=a.id
    ORDER BY (status='pending') DESC,created_at DESC,id DESC LIMIT 1) appeal ON true
   WHERE a.user_id=$1 AND a.id=$2 AND a.action IN ('risk_normal','risk_severe','risk_suspicious','identity_revoked','qualification_revoked')`,[uid,id]);
  if(!item)fail(404,'NOT_FOUND','未找到该账号的处置记录');
  return {...item,reason:policy.redact(item.reason)};
 };
 repo.appeal=(uid,actionId,reason)=>tx(async c=>{if(!(await c.query("SELECT 1 FROM trust_actions WHERE id=$1 AND user_id=$2 AND action IN ('risk_severe','risk_suspicious','identity_revoked','qualification_revoked')",[actionId,uid])).rows.length)fail(404,'ACTION_UNAVAILABLE','处置记录不属于当前账号');return (await c.query("INSERT INTO trust_appeals(user_id,action_id,reason) VALUES($1,$2,$3) ON CONFLICT(user_id,action_id) WHERE status='pending' DO UPDATE SET reason=EXCLUDED.reason, revision=trust_appeals.revision+CASE WHEN trust_appeals.reason<>EXCLUDED.reason THEN 1 ELSE 0 END RETURNING id,status",[uid,actionId,policy.note(reason)])).rows[0];});
 repo.ownAppealDetail=async(uid,id)=>{
  const {reviewer,_cursorTime,...item}=await repo.accountAppealDetail(uid,id);
  return item;
 };
 repo.reviewAppeal=(id,v,role,accountId=null)=>tx(async c=>{
  const {rows:[a]}=await c.query(`SELECT r.user_id,r.action_id,original.action FROM trust_appeals r
   JOIN trust_actions original ON original.id=r.action_id AND original.user_id=r.user_id WHERE r.id=$1`,[id]);
  if(!a)fail(404,'NOT_FOUND','申诉不存在');
  const {rows:[account]}=await c.query('SELECT status FROM app_users WHERE id=$1 FOR NO KEY UPDATE',[a.user_id]);
  const response=policy.note(v.response);
  const r=await c.query(`UPDATE trust_appeals SET status=$2,response=$3,revision=revision+1
   WHERE id=$1 AND revision=$4 AND status='pending' RETURNING user_id`,[id,v.status,response,v.revision]);
  if(!r.rowCount)fail(409,'APPEAL_CHANGED','申诉状态已变化');
  let effect='upheld';
  if(v.status==='accepted'){
   if(!['risk_severe','risk_suspicious'].includes(a.action))effect='reverification_required';
   else {
    const {rows:[state]}=await c.query(`SELECT last_risk_action,risk_until>now() AS active
     FROM account_trust WHERE user_id=$1`,[a.user_id]);
    effect='already_ended';
    if(account?.status==='active'&&state?.active){
     if(state.last_risk_action===a.action_id){
      await c.query(`UPDATE account_trust SET risk_level='normal',risk_until=NULL,
       restrict_publish=false,restrict_contact=false,revision=revision+1,updated_at=now() WHERE user_id=$1`,[a.user_id]);
      effect='lifted';
     }else effect='different_action';
    }
   }
  }
  const reviewId=await audit(c,a.user_id,'appeal_'+v.status,response,role,accountId);
  await c.query('UPDATE trust_appeals SET review_action_id=$2,review_effect=$3 WHERE id=$1',[id,reviewId,effect]);
  await c.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
   VALUES($1,'处置申诉已复核',$2,'trust-appeal',$3)`,
   [a.user_id,v.status==='accepted'?'申诉已获支持，请查看复核结果和实际影响。':'申诉未获支持，请查看复核结果。',id]);
  return {effect};
 });
 repo.trustDashboard=async()=>({users:(await pool.query(`SELECT u.id,u.display_name AS name,'unavailable' AS "identityStatus",EXISTS(SELECT 1 FROM app_identities i WHERE i.user_id=u.id AND i.provider='wechat_miniapp') AS "wechatLinked",ph.verified_until>now() AS "phoneVerified",t.revision,ph.masked_number AS "maskedPhone",t.risk_level AS "riskLevel",t.risk_until AS "riskUntil",t.restrict_publish AS "restrictPublish",t.restrict_contact AS "restrictContact" FROM app_users u LEFT JOIN account_trust t ON t.user_id=u.id LEFT JOIN verified_phones ph ON ph.user_id=u.id ORDER BY u.created_at DESC LIMIT 100`)).rows,qualifications:(await pool.query('SELECT id,user_id AS "userId",scope,status,revision,valid_until AS "validUntil" FROM qualification_checks ORDER BY created_at DESC LIMIT 100')).rows,risks:(await pool.query(`SELECT id,user_id AS "userId",target_type AS "targetType",target_id AS "targetId",signals,status FROM risk_cases WHERE status='pending' ORDER BY created_at DESC LIMIT 100`)).rows,appeals:(await pool.query(`SELECT id,user_id AS "userId",reason,status,revision FROM trust_appeals WHERE status='pending' ORDER BY created_at LIMIT 100`)).rows,audit:(await pool.query('SELECT id,user_id AS "userId",action,actor_role AS "actorRole",reason,created_at AS "createdAt" FROM trust_actions ORDER BY created_at DESC LIMIT 100')).rows});
 repo.recordContentChecks=(id,v,role)=>pool.query('INSERT INTO admin_audit_events(action,target_type,target_id,notes) VALUES($1,$2,$3,$4)',['content_checks_confirmed','publication',id,JSON.stringify({textReviewed:v.textReviewed===true,imagesReviewed:v.imagesReviewed===true,role})]);
 repo.isLocalTestUser=async uid=>!!repo.trustOptions.allowLocalTest&&!!(await pool.query("SELECT 1 FROM app_identities WHERE user_id=$1 AND provider='dev_local' AND NOT EXISTS(SELECT 1 FROM app_identities WHERE user_id=$1 AND provider='wechat_miniapp')",[uid])).rows.length;
 repo.assertMerchantVerifier=async(id,role)=>{if(!hasRole(role,'verifier'))fail(403,'VERIFIER_REQUIRED','商家材料核验需要独立核验角色');};
 repo.maskMerchantQueue=async(items,role)=>hasRole(role,'verifier')?items:items.map(({registrationCode,licenseHolder,evidenceReference,licenseFileId,...safe})=>({...safe,evidenceRestricted:true}));
 repo.assertContentReview=async(id,v)=>{const p=(await pool.query('SELECT user_id,type,attributes,image_ids,revision FROM publications WHERE id=$1',[id])).rows[0];if(!p)return;require('./publication-records').assertReview(require('./publication-records').reviewRule(p),v);const g=await repo.assertTrust(p.user_id,'publish',{type:p.type,attributes:p.attributes});if(!g.localTest&&(!Number.isInteger(v.expectedRevision)||v.expectedRevision!==p.revision))fail(409,'STALE_REVIEW','信息已修改或缺少当前版本，请重新读取并审核');if(!g.localTest&&p.type==='housing'&&!(await pool.query("SELECT 1 FROM qualification_checks WHERE user_id=$1 AND scope=$2 AND status='verified' AND valid_until>now() AND publication_revision=$3",[p.user_id,'publication:'+id,p.revision])).rows.length)fail(403,'PROPERTY_EVIDENCE_REQUIRED','本条房源必须单独完成材料核验，不能继承账号发布资格');if(!g.localTest&&(v.textReviewed!==true||p.image_ids.length&&v.imagesReviewed!==true))fail(400,'CONTENT_CHECK_REQUIRED','必须实际完成文字、图片及业务材料的人工审核');};
 repo.riskEvidence=(id,role)=>tx(async c=>{const r=(await c.query('SELECT target_type,target_id FROM risk_cases WHERE id=$1',[id])).rows[0];if(!r)fail(404,'NOT_FOUND','风险记录不存在');await c.query('INSERT INTO admin_audit_events(action,target_type,target_id,notes) VALUES($1,$2,$3,$4)',['risk_evidence_read','risk',id,role]);if(r.target_type==='message')return (await c.query('SELECT body,status FROM contact_messages WHERE id=$1',[r.target_id])).rows[0]||{};if(r.target_type==='publication')return (await c.query('SELECT title,description AS body,image_ids AS "imageIds" FROM publications WHERE id=$1',[r.target_id])).rows[0]||{};return {};});
 repo.resolveRisk=(id,reason,role,release=false,adminAccountId=null)=>tx(async c=>{
  const note=policy.note(reason);
  const {rows:[risk]}=await c.query("UPDATE risk_cases SET status='resolved',resolution=$2 WHERE id=$1 AND status='pending' RETURNING user_id,target_type,target_id",[id,note]);
  if(!risk)fail(409,'RISK_CHANGED','风险记录已处理');
  if(release){
   if(risk.target_type!=='message')fail(400,'INVALID_REVIEW','仅可放行暂缓的站内消息');
   await guard(c,risk.user_id,'contact',{},repo.trustOptions);
   // Serialize with blocking and closure before checking the recipient and conversation state.
   await c.query(`SELECT r.id FROM contact_requests r JOIN contact_messages m ON m.contact_id=r.id
    WHERE m.id=$1 FOR UPDATE OF r`,[risk.target_id]);
   const {rows:[message]}=await c.query(`UPDATE contact_messages m SET status='visible'
    FROM contact_requests r WHERE m.id=$1 AND m.sender_id=$2 AND m.contact_id=r.id
     AND r.status='accepted' AND r.ended_at IS NULL AND m.status='held'
     AND NOT EXISTS(SELECT 1 FROM user_blocks b
      WHERE (b.user_id=r.owner_id AND b.blocked_user_id=r.requester_id)
       OR (b.user_id=r.requester_id AND b.blocked_user_id=r.owner_id))
    RETURNING r.id,CASE WHEN m.sender_id=r.owner_id THEN r.requester_id ELSE r.owner_id END AS recipient`,
   [risk.target_id,risk.user_id]);
   if(!message)fail(409,'CHAT_RELEASE_UNAVAILABLE','消息或会话已变化，请核对后记录复核结果');
   await c.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
    VALUES($1,'收到站内消息','收到一条站内消息，请查看会话。','contact',$2)`,[message.recipient,message.id]);
  }
  await audit(c,risk.user_id,release?'risk_message_released':'risk_case_reviewed',note,role,adminAccountId);
 });
 repo.publicTrust=async(item)=>{
  if(!item)return item;const row=(await pool.query(`SELECT p.user_id,p.revision,p.status,p.title,p.description,p.price,p.district,s.public_phone,s.allow_messages,s.phone_revision,ph.revision AS current_phone_revision,ph.verified_until,t.identity_status,t.identity_until,u.display_name, $2::boolean AND ${conflictingPhone('ph')} AS phone_conflict FROM publications p JOIN app_users u ON u.id=p.user_id LEFT JOIN publication_contact_settings s ON s.publication_id=p.id LEFT JOIN verified_phones ph ON ph.user_id=p.user_id LEFT JOIN account_trust t ON t.user_id=p.user_id WHERE p.id=$1`,[item.id,repo.trustOptions.production===true])).rows[0];if(!row)return item;
  const phoneVerified=!!row.verified_until&&!row.phone_conflict&&new Date(row.verified_until)>new Date();
  const phoneAvailable=!!(phoneVerified&&row.public_phone&&row.phone_revision===row.current_phone_revision);
  return {...item,attributes:item.attributes?Object.fromEntries(Object.entries(item.attributes).map(([k,v])=>[k,typeof v==='string'?policy.redact(v):v])):{},title:policy.redact(item.title),description:policy.redact(item.description),desc:policy.redact(item.desc),detail:policy.redact(item.detail),publisher:{name:policy.redact(row.display_name||'附近的街坊'),identityVerified:false,phoneVerified,qualificationVerified:!!(await pool.query("SELECT 1 FROM qualification_checks WHERE user_id=$1 AND scope=$2 AND status='verified' AND valid_until>now() AND publication_revision=$3",[row.user_id,'publication:'+item.id,row.revision])).rows.length},contact:{allowMessages:row.allow_messages!==false,publicPhone:'',phoneAvailable},contentReview:'approved'};
 };
 repo.accessPhone=(uid,id)=>tx(async c=>{
  await guard(c,uid,'contact',{},repo.trustOptions);
  // Lock consent and binding rows until the audit event commits. Revocation/rebinding
  // serialize with disclosure; no decrypted number enters public item responses.
  const row=(await c.query(`SELECT p.user_id,ph.encrypted_number FROM publications p
   JOIN service_regions r ON r.name=p.district AND r.enabled
   JOIN publication_contact_settings s ON s.publication_id=p.id AND s.public_phone
   JOIN verified_phones ph ON ph.user_id=p.user_id AND ph.revision=s.phone_revision AND ph.verified_until>now()
   WHERE p.id=$1 AND p.status='published' AND (p.expires_at IS NULL OR p.expires_at>now()) AND NOT p.is_test
   AND (NOT $2::boolean OR NOT ${conflictingPhone('ph')})
   FOR SHARE OF p,s,ph`,[id,repo.trustOptions.production===true])).rows[0];
  if(!row)fail(404,'PHONE_NOT_PUBLIC','号码不可用或信息已失效');
  if((await c.query('SELECT 1 FROM user_blocks WHERE (user_id=$1 AND blocked_user_id=$2) OR (user_id=$2 AND blocked_user_id=$1)',[uid,row.user_id])).rows.length)fail(403,'CONTACT_BLOCKED','当前不能联系此发布者');
  const n=(await c.query("SELECT count(*)::int n FROM phone_access_events WHERE viewer_id=$1 AND created_at>now()-interval '1 hour'",[uid])).rows[0].n;
  if(n>=20)fail(429,'PHONE_ACCESS_LIMIT','查看电话过于频繁，请稍后重试');
  const phone=policy.openPhone(row.encrypted_number,repo.trustOptions.phoneKey);
  await c.query('INSERT INTO phone_access_events(viewer_id,publication_id) VALUES($1,$2)',[uid,id]);
  return phone;
 });
 repo.ownContactSettings=async(uid,id)=>{const r=(await pool.query('SELECT s.public_phone,s.allow_messages FROM publications p LEFT JOIN publication_contact_settings s ON s.publication_id=p.id WHERE p.id=$1 AND p.user_id=$2',[id,uid])).rows[0];if(!r)fail(404,'NOT_FOUND','信息不属于当前账号');return {publicPhone:r.public_phone===true,allowMessages:r.allow_messages!==false};};
 repo.saveContactSettings=(uid,id,input)=>tx(async c=>{await c.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[uid]);const p=(await c.query('SELECT user_id FROM publications WHERE id=$1 FOR UPDATE',[id])).rows[0];if(p?.user_id!==uid)fail(404,'NOT_FOUND','信息不属于当前账号');return persistContact(c,uid,id,input);});
 repo.blockContact=(uid,id,on=true)=>tx(async c=>{const r=(await c.query('SELECT requester_id,owner_id FROM contact_requests WHERE id=$1 AND (requester_id=$2 OR owner_id=$2) FOR UPDATE',[id,uid])).rows[0];if(!r)return false;const target=r.owner_id===uid?r.requester_id:r.owner_id;if(on){await c.query('INSERT INTO user_blocks(user_id,blocked_user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[uid,target]);await c.query("UPDATE contact_requests SET ended_at=now(),status=CASE WHEN status='pending' THEN 'rejected' ELSE status END WHERE (requester_id=$1 AND owner_id=$2) OR (requester_id=$2 AND owner_id=$1)",[uid,target]);}else await c.query('DELETE FROM user_blocks WHERE user_id=$1 AND blocked_user_id=$2',[uid,target]);return true;});
 repo.chat=async(uid,id,before,cursor)=>{const r=(await pool.query('SELECT c.*,p.title,p.status AS publication_status FROM contact_requests c JOIN publications p ON p.id=c.publication_id WHERE c.id=$1 AND (c.owner_id=$2 OR c.requester_id=$2)',[id,uid])).rows[0];if(!r)fail(404,'CHAT_UNAVAILABLE','会话不存在或不属于当前账号');const rows=(await pool.query(`SELECT id,body,sender_id=$2 AS mine,status,created_at AS "createdAt",created_at::text AS "_cursorTime" FROM contact_messages WHERE contact_id=$1 AND (status='visible' OR sender_id=$2) AND ($3::timestamptz IS NULL OR created_at<$3) AND ($4::timestamptz IS NULL OR (created_at,id)<($4::timestamptz,$5::uuid)) ORDER BY created_at DESC,id DESC LIMIT 51`,[id,uid,before||null,cursor?.t||null,cursor?.id||null])).rows;const history=require('./cursor-page').pack(rows,{size:50});const blocked=!!(await pool.query('SELECT 1 FROM user_blocks WHERE (user_id=$1 AND blocked_user_id=$2) OR (user_id=$2 AND blocked_user_id=$1)',[r.owner_id,r.requester_id])).rows.length;let sendRestriction='';try{await repo.assertTrust(uid,'contact');}catch(e){if(e instanceof ApiError)sendRestriction=e.code;else throw e;}return {sendRestriction,initialMessage:r.message,initialResponse:r.response,id,peerId:r.owner_id===uid?r.requester_id:r.owner_id,title:r.title,publicationId:r.publication_id,publicationStatus:r.publication_status,status:r.status,ended:!!r.ended_at,canSend:r.status==='accepted'&&!r.ended_at&&!blocked&&!sendRestriction,hasMore:history.hasMore,nextCursor:history.nextCursor,items:history.items.reverse().map(x=>x.status==='removed'?{...x,body:'消息已被处理'}:x)};};
 repo.sendChat=(uid,id,body,key)=>tx(async c=>{
  const g=await guard(c,uid,'contact',{},repo.trustOptions),r=(await c.query('SELECT * FROM contact_requests WHERE id=$1 AND (owner_id=$2 OR requester_id=$2) FOR UPDATE',[id,uid])).rows[0];if(!r||r.status!=='accepted'||r.ended_at)fail(409,'CHAT_NOT_ACCEPTED','发布者接受后才能聊天，或会话已经结束');if((await c.query('SELECT 1 FROM user_blocks WHERE (user_id=$1 AND blocked_user_id=$2) OR (user_id=$2 AND blocked_user_id=$1)',[r.owner_id,r.requester_id])).rows.length)fail(403,'CHAT_BLOCKED','对方或你已关闭联系');
  const replay=(await c.query('SELECT id,body,contact_id,status FROM contact_messages WHERE sender_id=$1 AND client_key=$2',[uid,key])).rows[0];if(replay){if(replay.body!==body||replay.contact_id!==id)fail(409,'REQUEST_KEY_REUSED','消息标识已被其他内容使用');return {id:replay.id,status:replay.status};}
  const n=(await c.query("SELECT count(*)::int n FROM contact_messages WHERE sender_id=$1 AND created_at>now()-interval '1 hour'",[uid])).rows[0].n;if(n>=(g.risk==='suspicious'?10:60))fail(429,'CHAT_LIMIT','发送过于频繁，请稍后再试');
  const risk=policy.signals(body),status=risk.length?'held':'visible',msg=(await c.query('INSERT INTO contact_messages(contact_id,sender_id,body,client_key,status) VALUES($1,$2,$3,$4,$5) RETURNING id,status',[id,uid,body,key,status])).rows[0];if(risk.length)await c.query("INSERT INTO risk_cases(user_id,target_type,target_id,signals) VALUES($1,'message',$2,$3)",[uid,msg.id,JSON.stringify(risk)]);if(!risk.length)await c.query("INSERT INTO user_notifications(user_id,title,body,target_kind,target_id) VALUES($1,'收到站内消息','收到一条站内消息，请查看会话。','contact',$2)",[r.owner_id===uid?r.requester_id:r.owner_id,id]);return {...msg,warning:risk.length?'消息含有联系方式、链接或资金/验证码风险，已暂缓发送，待人工复核。':''};
 });
 repo.endChat=(uid,id)=>tx(async c=>!!(await c.query(`UPDATE contact_requests SET ended_at=coalesce(ended_at,now()),status=CASE WHEN status='pending' THEN CASE WHEN requester_id=$2 THEN 'withdrawn' ELSE 'rejected' END ELSE status END WHERE id=$1 AND (owner_id=$2 OR requester_id=$2) RETURNING id`,[id,uid])).rowCount);
 repo.extendedReportTarget=async(uid,type,id)=>type==='user'?!!(await pool.query('SELECT 1 FROM contact_requests WHERE (owner_id=$1 AND requester_id=$2) OR (requester_id=$1 AND owner_id=$2)',[uid,id])).rows.length:type==='message'?!!(await pool.query('SELECT 1 FROM contact_messages m JOIN contact_requests c ON c.id=m.contact_id WHERE m.id=$1 AND (c.owner_id=$2 OR c.requester_id=$2)',[id,uid])).rows.length:false;
 const oldDecision=repo.reportDecision;repo.reportDecision=async(id,decision,note)=>{const r=(await pool.query('SELECT target_type FROM content_reports WHERE id=$1',[id])).rows[0];if(!r||!['user','message'].includes(r.target_type))return oldDecision(id,decision,note);return tx(async c=>{const row=(await c.query("UPDATE content_reports SET status=$2,reviewer_note=$3,reviewed_at=now() WHERE id=$1 AND status='pending' RETURNING *",[id,decision,note])).rows[0];if(!row)return false;if(decision==='removed'&&row.target_type==='message')await c.query("UPDATE contact_messages SET status='removed' WHERE id=$1",[row.target_id]);await c.query('INSERT INTO admin_audit_events(action,target_type,target_id,notes) VALUES($1,$2,$3,$4)',['report_'+decision,row.target_type,row.target_id,note]);return true;});};
 repo.reportEvidence=async(id,role)=>tx(async c=>{const r=(await c.query('SELECT * FROM content_reports WHERE id=$1',[id])).rows[0];if(!r)fail(404,'NOT_FOUND','举报不存在');await c.query('INSERT INTO admin_audit_events(action,target_type,target_id,notes) VALUES($1,$2,$3,$4)',['report_evidence_read','report',id,role]);if(r.target_type==='message'){const m=(await c.query('SELECT body,status FROM contact_messages WHERE id=$1',[r.target_id])).rows[0];return {body:m?.body||'',status:m?.status};}return {description:r.description};});
 const publicItem=repo.getItem;repo.getItem=async(...args)=>repo.publicTrust(await publicItem(...args));
 const feed=repo.listFeed;repo.listFeed=async(...args)=>(await feed(...args)).map(x=>{const clean={...x};for(const k of ['title','description','detail','desc','price'])if(typeof clean[k]==='string')clean[k]=policy.redact(clean[k]);if(clean.attributes)clean.attributes=Object.fromEntries(Object.entries(clean.attributes).map(([k,v])=>[k,typeof v==='string'?policy.redact(v):v]));return clean;});
 return repo;
}
async function persistContact(c,uid,id,input){const v=policy.contactSettings(input),ph=(await c.query('SELECT revision FROM verified_phones WHERE user_id=$1 AND verified_until>now() FOR SHARE',[uid])).rows[0];if(v.publicPhone&&!ph)fail(403,'PHONE_VERIFICATION_REQUIRED','先验证手机号使用权，再选择公开');await c.query('INSERT INTO publication_contact_settings(publication_id,public_phone,allow_messages,phone_revision,consent_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(publication_id) DO UPDATE SET public_phone=$2,allow_messages=$3,phone_revision=$4,consent_at=$5,updated_at=now()',[id,v.publicPhone,v.allowMessages,v.publicPhone?ph.revision:null,v.publicPhone?new Date():null]);return {publicPhone:v.publicPhone,allowMessages:v.allowMessages};}
module.exports={attachTrustRepository,guard,persistContact,audit};
