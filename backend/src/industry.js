'use strict';
const crypto=require('node:crypto'),{ApiError,text,uuid,validCalendarDate}=require('./rules'),{transaction}=require('./points-repository');
const communityScope=require('../../miniprogram/utils/product-scope');
const {redact}=require('./trust-policy');
const workflows=require('../../miniprogram/utils/industry-workflows'),{digest,key}=require('./commerce');
const fail=(code,message,status=409)=>{throw new ApiError(status,code,message);};
const sourceUrl=v=>{try{const u=new URL(v),host=u.hostname;if(u.protocol!=='https:'||u.username||u.password||u.port||!host.includes('.')||require('node:net').isIP(host)||/(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(host))throw Error();return u.toString();}catch{fail('INVALID_SOURCE','请提供公开HTTPS原始来源',400);}};
function normalize(v,draft=false){
 const w=workflows.workflow(v.projectId);if(!w)fail('INVALID_PROJECT','该项目沿用居民表单，请返回选择',400);
 const fields=v.fields||{};if(!fields||typeof fields!=='object'||Array.isArray(fields)||Object.keys(fields).some(k=>!w.fields.some(f=>f.key===k)))fail('INVALID_INDUSTRY_FIELDS','项目字段不匹配',400);
 const clean={};for(const f of w.fields){const raw=fields[f.key];if(raw===undefined||raw===''){if(!draft&&f.required)fail('FIELD_REQUIRED','请填写：'+f.label,400);continue;}
  if(f.type==='confirm'){if(typeof raw!=='boolean'||!draft&&raw!==true)fail('CONFIRM_REQUIRED','请确认：'+f.label,400);clean[f.key]=raw;continue;}
  const value=text(raw,f.type==='textarea'?4000:800);if(!draft&&f.required&&!value)fail('FIELD_REQUIRED','请填写：'+f.label,400);
  if(f.type==='select'&&!f.options.includes(value))fail('INVALID_FIELD','请选择：'+f.label,400);
  if(f.type==='number'&&(!/^\d{1,8}$/.test(value)||Number(value)<1))fail('INVALID_NUMBER','请填写有效正整数：'+f.label,400);
  if(f.type==='decimal'&&(!/^\d{1,6}(\.\d{1,2})?$/.test(value)||Number(value)<=0))fail('INVALID_NUMBER','请填写有效面积，最多两位小数',400);
  if(f.type==='url')sourceUrl(value);if(f.type==='date'&&(!validCalendarDate(value)||f.key==='sourceDate'&&Date.parse(value+'T00:00:00+08:00')>Date.now()))fail('INVALID_DATE','来源日期须为已发生的有效日期',400);
  if(f.type==='datetime'&&(!/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(Date.parse(value))))fail('INVALID_DATE','活动时间须带时区',400);
  clean[f.key]=value;
 }
 const title=text(v.title||'',100,draft?0:4),detail=text(v.detail||'',5000,draft?0:10),cityCode=text(v.cityCode||'',6),districtCode=text(v.districtCode||'',12),district=text(v.district||'',80),price=text(v.price||'',80);
 if(price&&communityScope.isForumProject(v.projectId))fail('COMMUNITY_PRICE','社区互助信息不得填写价格或收费',400);
 require('./geography').cityReference(cityCode,districtCode);if(!draft&&(!cityCode||!districtCode||!district))fail('REGION_REQUIRED','请选择城市、区县和开放服务地区',400);
 const imageIds=v.imageIds||[];if(!Array.isArray(imageIds)||imageIds.length>6||imageIds.some(x=>!uuid(x))||new Set(imageIds).size!==imageIds.length)fail('INVALID_IMAGES','最多添加6张本人图片',400);
 if(clean.salaryMin&&clean.salaryMax&&Number(clean.salaryMin)>Number(clean.salaryMax))fail('INVALID_SALARY','薪资下限不能高于上限',400);
 if(clean.capacity&&Number(clean.capacity)>1000)fail('EVENT_CAPACITY','活动人数上限为1000人',400);
 if(!draft&&w.response==='event'&&(new Date(clean.endsAt)<=new Date()||new Date(clean.endsAt)<=new Date(clean.startsAt)||Date.parse(clean.endsAt)>Date.now()+366*86400000))fail('INVALID_EVENT_TIME','活动结束时间须晚于开始时间、未过期且在一年内',400);
 if(/\b\d{17}[\dXx]\b/.test(detail+' '+JSON.stringify(clean))||require('./trust-policy').signals(title+' '+detail+' '+JSON.stringify(clean)).includes('contact_in_content'))fail('PRIVATE_DATA_IN_CONTENT','正文不要填写手机号、证件号等个人资料',400);
 return {projectId:v.projectId,title,detail,cityCode,districtCode,district,price,fields:clean,imageIds};
}
const notify=(c,uid,id,title,body='请到行业业务工作台查看本人记录。')=>c.query(
 "INSERT INTO user_notifications(user_id,title,body,target_kind,target_id) VALUES($1,$3,$4,'industry',$2)",[uid,id,title,body]);
const audit=(c,id,action,note,accountId=null)=>c.query("INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES($2,'industry',$1,$3,$4)",[id,action,note,accountId]);
async function active(c,uid){if(!(await c.query("SELECT 1 FROM app_users WHERE id=$1 AND status='active' FOR NO KEY UPDATE",[uid])).rows.length)fail('ACCOUNT_INACTIVE','账号已关闭或受限',403);}
async function qualification(c,uid,projectId){return (await c.query("SELECT id FROM industry_credentials WHERE user_id=$1 AND project_id=$2 AND status='verified' AND valid_until>now() FOR SHARE",[uid,projectId])).rows.length>0;}
async function requireOpenCategory(c,workflow){
 const category=workflow.policy==='COMMUNITY'?'community':workflow.channel;
 if(!['merchant','service','housing','community'].includes(category))return;
 const current=(await c.query('SELECT enabled FROM business_categories WHERE id=$1 FOR SHARE',[category])).rows[0];
 if(!current?.enabled)fail('CATEGORY_CLOSED','当前业务分类已暂停新发布',403);
}
async function visibility(c,id){return (await c.query("SELECT e.*,p.title FROM industry_entries e JOIN industry_public_eligibility ok ON ok.id=e.id JOIN publications p ON p.id=e.id AND p.status='published' AND (p.expires_at IS NULL OR p.expires_at>now()) JOIN service_regions r ON r.name=p.district AND r.enabled WHERE e.id=$1 AND "+require('./public-information-policy').eligibilitySql('p'),[id])).rows[0];}
async function endIndustryApplications(c,id,response,title='业务结束，原申请已同步结束'){
 const conversations=await c.query("UPDATE contact_requests c SET ended_at=now() FROM industry_responses r WHERE r.entry_id=$1 AND c.id=r.id AND c.publication_id=r.entry_id AND c.ended_at IS NULL",[id]);
 const ended=(await c.query("UPDATE industry_responses SET status='ended',response=$2,revision=revision+1 WHERE entry_id=$1 AND status IN ('pending','accepted') RETURNING id,user_id",[id,response])).rows;
 for(const row of ended)await notify(c,row.user_id,row.id,title);
 return {applicationsEnded:ended.length,conversationsEnded:conversations.rowCount};
}
async function lockIndustryForRemoval(c,id){
 const identity=(await c.query('SELECT user_id FROM industry_entries WHERE id=$1',[id])).rows[0];
 if(!identity)return null;
 await c.query('SELECT id FROM app_users WHERE id=$1 FOR NO KEY UPDATE',[identity.user_id]);
 return (await c.query('SELECT id,user_id,status,revision FROM industry_entries WHERE id=$1 FOR UPDATE',[id])).rows[0];
}
async function removeReportedIndustry(c,entry,notice='平台核查后已关闭本条信息，请通过帮助与反馈联系平台。'){
 await c.query("UPDATE industry_entries SET status='closed',response=$2,source_verified=false,revision=revision+1,updated_at=now() WHERE id=$1",[entry.id,notice]);
 await c.query("UPDATE publications SET status='closed',moderation_reason=$2,reviewed_at=now(),updated_at=now(),revision=revision+1 WHERE id=$1",[entry.id,notice]);
 const effects=await endIndustryApplications(c,entry.id,'原业务因平台核查关闭，未办结的申请已结束。');
 await notify(c,entry.user_id,entry.id,'行业信息已下架，请查看办理记录');
 return effects;
}
function attachIndustry(repo,pool){
 const credentialColumns="*, (status='verified' AND coalesce(valid_until>now(),false)) AS current";
 const reviewRule=row=>({...row,reviewRule:workflows.workflow(row.project_id)?.reviewRule});
 repo.industryCredentials=async(uid,{offset=null,projectId=null}={})=>(await pool.query(
  `SELECT ${credentialColumns} FROM industry_credentials
   WHERE user_id=$1 AND ($2::text IS NULL OR project_id=$2)
   ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4`,
  [uid,projectId,projectId?1:offset===null?100:21,offset||0])).rows;
 repo.applyIndustryCredential=(uid,v)=>transaction(pool,async c=>{await active(c,uid);const w=workflows.workflow(v.projectId);if(!w||!w.credential&&!(await require('./platform-governance').materialRule(c,v.projectId,true))?.requireEvidence)fail('INVALID_SCOPE','该项目无需机构资质申请',400);const subject=text(v.subject,120,2),reference=require('./trust-policy').reference(v.evidenceReference);const old=(await c.query('SELECT * FROM industry_credentials WHERE user_id=$1 AND project_id=$2 FOR UPDATE',[uid,v.projectId])).rows[0];if(old?.status==='pending'){if(old.subject!==subject||old.evidence_reference!==reference)fail('CREDENTIAL_PENDING','原申请处理中，请等候答复后再提交');return old;}if(old&&old.revision!==v.revision)fail('CREDENTIAL_CHANGED','核验记录已变化');
  const row=old?(await c.query("UPDATE industry_credentials SET subject=$3,evidence_reference=$4,status='pending',revision=revision+1,response='',valid_until=NULL WHERE user_id=$1 AND project_id=$2 RETURNING *",[uid,v.projectId,subject,reference])).rows[0]:(await c.query('INSERT INTO industry_credentials(user_id,project_id,subject,evidence_reference) VALUES($1,$2,$3,$4) RETURNING *',[uid,v.projectId,subject,reference])).rows[0];await notify(c,uid,row.id,'项目主体核验申请已提交');return row;
 });
 repo.reviewIndustryCredential=(id,v,actor)=>transaction(pool,async c=>{
  if(!['verified','rejected','revoked'].includes(v.status)||!Number.isSafeInteger(v.revision))fail('INVALID_REVIEW','核验状态无效',400);const response=text(v.response,800,8),until=v.status==='verified'?new Date(require('./trust-policy').future(v.validUntil)):null;if(v.status==='verified'&&(v.manuallyVerified!==true||!Number.isFinite(+until)||until<=new Date()))fail('CREDENTIAL_PROOF_REQUIRED','须实际核验本项目主体与专项材料，填写真实有效期',400);
  if(v.status==='verified'){const record=(await c.query('SELECT project_id FROM industry_credentials WHERE id=$1',[id])).rows[0];if(record){const rule=workflows.workflow(record.project_id).reviewRule;require('./publication-records').assertReview({...rule,checks:rule.checks.slice(0,1)},v);}}
  const identity=(await c.query('SELECT user_id FROM industry_credentials WHERE id=$1',[id])).rows[0];if(identity)await c.query('SELECT id FROM app_users WHERE id=$1 FOR NO KEY UPDATE',[identity.user_id]);const row=(await c.query('SELECT * FROM industry_credentials WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!row||row.revision!==v.revision)fail('CREDENTIAL_CHANGED','核验版本已变化');
  if(v.status==='revoked'?row.status!=='verified':row.status!=='pending')
   fail('CREDENTIAL_CHANGED','当前核验状态已变化，请读取原单后重新办理');
  await c.query('UPDATE industry_credentials SET status=$2,valid_until=$3,response=$4,revision=revision+1 WHERE id=$1',[id,v.status,until,response]);
  const title={verified:'项目主体核验已通过',rejected:'项目主体核验未通过',revoked:'项目主体核验已撤销'}[v.status];
  await notify(c,row.user_id,id,title);await audit(c,id,'industry_credential_'+v.status,JSON.stringify({actor,response,revision:row.revision,checks:v,reviewRule:workflows.workflow(row.project_id)?.reviewRule}));return {ok:true};
 });
 repo.saveIndustryEntry=(uid,id,v)=>transaction(pool,async c=>{
  await active(c,uid);const submit=v.action==='submit';if(!['draft','submit'].includes(v.action))fail('INVALID_ACTION','请选择保存草稿或提交审核',400);const p=normalize(v,!submit),w=workflows.workflow(p.projectId);key(v.clientKey);if(submit)require('./publication-notice').validate(v.publicationConsent,await require('./platform-governance').resolvePublication(c));
  const hash=digest([p,v.action]);await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['industry:'+uid+':'+v.clientKey]);let old=(await c.query('SELECT * FROM industry_entries WHERE user_id=$1 AND client_key=$2 FOR UPDATE',[uid,v.clientKey])).rows[0];
  if(!id&&old){
   if(old.request_hash!==hash)fail('REQUEST_KEY_REUSED','申请编号对应不同内容，请读取原记录后修改');
   if(!submit&&old.status!=='draft')fail('INDUSTRY_CHANGED','草稿已提交或移除，请重新填写');
   return old;
  }
  if(id&&old?.id===id&&!submit&&old.status!=='draft')fail('INDUSTRY_DRAFT_COPY_REQUIRED','已有办理记录，请另存为独立草稿');
  if(id&&old?.id===id&&old.request_hash===hash)return old;
  if(id&&(!old||old.id!==id||old.revision!==v.revision||old.status==='closed'))fail('INDUSTRY_CHANGED','项目记录或版本已变化');
  if(old&&old.project_id!==p.projectId)fail('PROJECT_CHANGED','不能修改原项目分类',400);
  const policy=require('./platform-settings');
  const {industryDailyLimit}=submit?await policy.submissionSettings(c,'pauseIndustry',p.projectId):(await policy.current(c)).settings;
  if(submit){await require('./platform-governance').materialEvidence(c,p.projectId,uid,true);await require('./trust-repository').guard(c,uid,'publish',{},repo.trustOptions||{});await requireOpenCategory(c,w);if(!(await c.query('SELECT 1 FROM service_regions WHERE name=$1 AND enabled',[p.district])).rows.length)fail('REGION_CLOSED','该服务地区未开放',400);if(w.credential&&!await qualification(c,uid,p.projectId))fail('INDUSTRY_CREDENTIAL_REQUIRED','请先完成本项目主体与专项资质核验',403);}
  const owned=(await c.query('SELECT id FROM content_images WHERE user_id=$1 AND id=ANY($2::uuid[]) FOR SHARE',[uid,p.imageIds])).rows;if(owned.length!==p.imageIds.length)fail('IMAGE_NOT_OWNED','图片不属于当前账号',403);
  if(!old&&(await c.query("SELECT count(*)::int n FROM industry_entries WHERE user_id=$1 AND created_at>now()-interval '1 day'",[uid])).rows[0].n>=industryDailyLimit)fail('INDUSTRY_RATE_LIMIT','今日项目提交较多，请稍后再试',429);
  const attributes={categoryId:p.projectId,categoryVersion:require('../../miniprogram/utils/classification-contract').source.version,cityCode:p.cityCode,districtCode:p.districtCode,industryProjectId:p.projectId,industryFields:p.fields};
  const entryId=old?.id||crypto.randomUUID(),pubStatus=submit?'pending':'closed';
  if(!old)await c.query("INSERT INTO publications(id,user_id,type,title,description,district,price,status,attributes,image_ids,expires_at) VALUES($1,$2,'community',$3,$4,$5,$6,$7,$8,$9,now()+interval '60 days')",[entryId,uid,p.title||'未命名业务草稿',p.detail,p.district,p.price,pubStatus,attributes,p.imageIds]);
  else await c.query("UPDATE publications SET title=$2,description=$3,district=$4,price=$5,status=$6,attributes=$7,image_ids=$8,revision=revision+1,reviewed_at=NULL,moderation_reason='',expires_at=now()+interval '60 days' WHERE id=$1",[entryId,p.title||'未命名业务草稿',p.detail,p.district,p.price,pubStatus,attributes,p.imageIds]);
  if(p.fields.endsAt)await c.query('UPDATE publications SET expires_at=$2 WHERE id=$1',[entryId,p.fields.endsAt]);
  await c.query("INSERT INTO publication_contact_settings(publication_id,public_phone,allow_messages) VALUES($1,false,false) ON CONFLICT(publication_id) DO UPDATE SET public_phone=false,allow_messages=false",[entryId]);
  const row=old?(await c.query("UPDATE industry_entries SET payload=$2,status=$3,request_hash=$4,revision=revision+1,source_verified=false,response='',starts_at=$5,ends_at=$6,capacity=$7,updated_at=now() WHERE id=$1 RETURNING *",[entryId,p,submit?'pending':'draft',hash,p.fields.startsAt||null,p.fields.endsAt||null,p.fields.capacity?Number(p.fields.capacity):null])).rows[0]:(await c.query('INSERT INTO industry_entries(id,user_id,project_id,policy,channel,payload,status,client_key,request_hash,starts_at,ends_at,capacity) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *',[entryId,uid,p.projectId,w.policy,w.channel,p,submit?'pending':'draft',v.clientKey,hash,p.fields.startsAt||null,p.fields.endsAt||null,p.fields.capacity?Number(p.fields.capacity):null])).rows[0];
  if(submit){const publication=(await c.query('SELECT * FROM publications WHERE id=$1',[entryId])).rows[0];await require('./publication-records').persist(c,uid,publication,v.publicationConsent,{kind:'industry',contactSettings:{publicPhone:false,allowMessages:false}});}
  // Accepted applications and their consented contact share a UUID; messages remain in the existing contact system.
  // Editing must not leave old accepted applications bound to changed terms.
  await endIndustryApplications(c,entryId,'原业务内容已修改，请核对新版后重新申请','原业务内容已修改，原申请已结束');
  await audit(c,entryId,'industry_'+row.status,'owner: '+w.projectName);return row;
 });
 repo.ownIndustryEntries=async(uid,offset=0,draftsOnly=false)=>(await pool.query(
  `SELECT *${draftsOnly?', count(*) OVER()::int AS draft_count':''} FROM industry_entries
   WHERE user_id=$1 AND (NOT $3::boolean OR status='draft') ORDER BY updated_at DESC,id DESC LIMIT 21 OFFSET $2`,
  [uid,offset,draftsOnly])).rows;
 repo.ownIndustryEntry=async(uid,id)=>(await pool.query('SELECT * FROM industry_entries WHERE user_id=$1 AND id=$2',[uid,id])).rows[0]||null;
 repo.reviewIndustryEntry=(id,v,actor)=>transaction(pool,async c=>{
  if(!['published','rejected','closed'].includes(v.status)||!Number.isSafeInteger(v.revision))fail('INVALID_REVIEW','审核状态无效',400);const response=text(v.response,800,8),identity=(await c.query('SELECT user_id FROM industry_entries WHERE id=$1',[id])).rows[0];if(identity)await c.query('SELECT id FROM app_users WHERE id=$1 FOR NO KEY UPDATE',[identity.user_id]);const row=(await c.query('SELECT * FROM industry_entries WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!row||row.revision!==v.revision||v.status!=='closed'&&row.status!=='pending')fail('INDUSTRY_CHANGED','项目状态已变化');const w=workflows.workflow(row.project_id);
  if(v.status==='published'){await require('./platform-governance').materialEvidence(c,row.project_id,row.user_id,true);require('./publication-records').assertReview(w.reviewRule,v);if(repo.trustOptions?.production&&!repo.trustOptions.publishApproved)fail('PLATFORM_PUBLISH_NOT_APPROVED','当前平台发布服务资格尚未确认',503);await requireOpenCategory(c,w);normalize(row.payload);if(v.textReviewed!==true||row.payload.imageIds.length&&v.imagesReviewed!==true||w.source&&v.sourceReviewed!==true||w.credential&&v.scopeReviewed!==true)fail('INDUSTRY_CHECKS_REQUIRED','请核对文字、原图、来源及本项目获准业务范围',400);if(w.credential&&!await qualification(c,row.user_id,row.project_id))fail('CREDENTIAL_EXPIRED','本项目资质已过期或撤销');if(!(await c.query("SELECT 1 FROM app_users u,service_regions r WHERE u.id=$1 AND u.status='active' AND r.name=$2 AND r.enabled",[row.user_id,row.payload.district])).rows.length)fail('ACCOUNT_OR_REGION_CLOSED','账号或地区已停止服务');}
  await c.query('UPDATE industry_entries SET status=$2,response=$3,revision=revision+1,source_verified=$4,updated_at=now() WHERE id=$1',[id,v.status,response,v.status==='published'&&w.source===true]);
  const moderation=v.status==='published'&&communityScope.isForumProject(row.project_id)?{communityModeration:communityScope.communityModerationVersion}:{};
  await c.query('UPDATE publications SET status=$2,moderation_reason=$3,reviewed_at=now(),revision=revision+1,attributes=attributes||$4::jsonb WHERE id=$1',[id,v.status,response,moderation]);
  if(v.status==='closed')await endIndustryApplications(c,id,'原业务已结束，申请同步结束');
  const notification={published:'审核通过，已公开展示',rejected:'审核未通过，请查看原因',closed:'信息已结束展示'}[v.status];
  await notify(c,row.user_id,id,'行业项目审核状态有更新',notification);await audit(c,id,'industry_review_'+v.status,JSON.stringify({actor,response,revision:row.revision,checks:v,reviewRule:w.reviewRule}));return {ok:true};
 });
 repo.closeIndustryEntry=(uid,id,v)=>transaction(pool,async c=>{
  await active(c,uid);
  const row=(await c.query('SELECT * FROM industry_entries WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,uid])).rows[0];
  if(!row)fail('NOT_FOUND','记录不存在',404);
  if(row.status==='closed')return {ok:true,replayed:true};
  if(row.revision!==v.revision||v.draftOnly===true&&row.status!=='draft')fail('INDUSTRY_CHANGED','内容已变化，请重新读取');
  const response=text(v.response||'发布者主动结束本条业务内容',800,8);
  await c.query("UPDATE industry_entries SET status='closed',response=$2,revision=revision+1,updated_at=now() WHERE id=$1",[id,response]);
  await c.query("UPDATE publications SET status='closed',moderation_reason=$2 WHERE id=$1",[id,response]);
  await endIndustryApplications(c,id,response,'发布者结束业务，原申请已结束');
  await audit(c,id,'industry_owner_closed',response);
  return {ok:true};
 });
 repo.publicIndustryEntry=async id=>{const row=await visibility(pool,id);if(!row)return null;const w=workflows.workflow(row.project_id),p=row.payload;return {id:row.id,projectId:row.project_id,projectName:w.projectName,workflow:w.title,notice:w.notice,channel:row.channel,title:p.title,detail:p.detail,price:p.price,cityCode:p.cityCode,district:p.district,fields:w.fields.filter(f=>p.fields[f.key]!==undefined).map(f=>({key:f.key,label:f.label,value:typeof p.fields[f.key]==='boolean'?'已确认':p.fields[f.key]})),images:p.imageIds.map(id=>'/api/v1/media/'+id),responseKind:w.response||'',startsAt:row.starts_at,endsAt:row.ends_at,capacity:row.capacity,remaining:row.capacity===null?null:row.capacity-(await pool.query("SELECT count(*)::int n FROM industry_responses WHERE entry_id=$1 AND status IN ('pending','accepted')",[id])).rows[0].n,revision:row.revision,editorial:w.editorial===true,directory:w.directory===true};};
 repo.createIndustryResponse=(uid,id,v)=>transaction(pool,async c=>{
  await active(c,uid);key(v.clientKey);const body=text(v.body||'',800,8);if(/\b\d{17}[\dXx]\b/.test(body)||require('./trust-policy').signals(body).includes('contact_in_content'))fail('PRIVATE_DATA','申请说明不要填写手机号、证件号或银行卡',400);const hash=digest([id,body]);await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['industryresponse:'+uid+':'+v.clientKey]);
  const old=(await c.query('SELECT * FROM industry_responses WHERE user_id=$1 AND client_key=$2',[uid,v.clientKey])).rows[0];if(old){if(old.request_hash!==hash)fail('REQUEST_KEY_REUSED','申请编号对应其他内容');return old;}
  await c.query('SELECT id FROM industry_entries WHERE id=$1 FOR UPDATE',[id]);const entry=await visibility(c,id);if(!entry)fail('ENTRY_UNAVAILABLE','该业务已结束或暂不可用',404);if(entry.user_id===uid)fail('OWN_ENTRY','不能申请自己的业务',400);if((await c.query('SELECT allow_contacts FROM user_preferences WHERE user_id=$1',[entry.user_id])).rows[0]?.allow_contacts===false)fail('APPLICATIONS_PAUSED','发布者暂停接收新申请');if((await c.query('SELECT 1 FROM user_blocks WHERE (user_id=$1 AND blocked_user_id=$2) OR (user_id=$2 AND blocked_user_id=$1)',[uid,entry.user_id])).rows.length)fail('CONTACT_BLOCKED','当前不能向该发布者申请',403);const w=workflows.workflow(entry.project_id);if(!w.response)fail('READ_ONLY_DIRECTORY','此项目仅提供机构目录或官方指引',400);
  if((await c.query("SELECT 1 FROM industry_responses WHERE entry_id=$1 AND user_id=$2 AND status IN ('pending','accepted')",[id,uid])).rows.length)fail('EXISTING_APPLICATION','已有待处理或已接受的申请，请先查看原记录');
  if(w.response==='event'){if(new Date(entry.starts_at)<=new Date())fail('EVENT_STARTED','活动已开始，停止新报名');if((await c.query("SELECT count(*)::int n FROM industry_responses WHERE entry_id=$1 AND status IN ('pending','accepted')",[id])).rows[0].n>=entry.capacity)fail('EVENT_FULL','报名人数已满');}
  if((await c.query("SELECT count(*)::int n FROM industry_responses WHERE user_id=$1 AND created_at>now()-interval '1 day'",[uid])).rows[0].n>=20)fail('APPLICATION_LIMIT','今日申请次数较多',429);
  const row=(await c.query('INSERT INTO industry_responses(entry_id,user_id,kind,body,client_key,request_hash) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[id,uid,w.response,body,v.clientKey,hash])).rows[0];await notify(c,entry.user_id,row.id,'收到新的业务申请');await notify(c,uid,row.id,'业务申请已提交');return row;
 });
 repo.industryResponses=async(uid,received=false,offset=0)=>(await pool.query(`SELECT r.id,r.entry_id,r.kind,r.body,r.status,r.response,r.revision,r.created_at,(SELECT c.id FROM contact_requests c WHERE c.id=r.id AND c.publication_id=r.entry_id AND c.requester_id=r.user_id AND c.ended_at IS NULL) contact_id,e.payload->>'title' title FROM industry_responses r JOIN industry_entries e ON e.id=r.entry_id WHERE ${received?'e.user_id=$1':'r.user_id=$1'} ORDER BY r.created_at DESC,r.id DESC LIMIT 21 OFFSET $2`,[uid,offset])).rows;
 repo.resolveIndustryResponse=(uid,id,v)=>transaction(pool,async c=>{
  await active(c,uid);const identity=(await c.query('SELECT entry_id FROM industry_responses WHERE id=$1',[id])).rows[0];if(!identity)fail('NOT_FOUND','申请不存在',404);await c.query('SELECT id FROM industry_entries WHERE id=$1 FOR UPDATE',[identity.entry_id]);const row=(await c.query('SELECT r.*,e.user_id owner_id FROM industry_responses r JOIN industry_entries e ON e.id=r.entry_id WHERE r.id=$1 FOR UPDATE OF r',[id])).rows[0];if(row.user_id!==uid&&row.owner_id!==uid)fail('NOT_FOUND','申请不存在',404);const status=row.user_id===uid?'withdrawn':v.status;if(!['withdrawn','accepted','rejected'].includes(status))fail('INVALID_ACTION','申请操作无效',400);if(row.status===status)return {ok:true,replayed:true};if(row.revision!==v.revision||!['pending','accepted'].includes(row.status)||row.status==='accepted'&&status==='accepted')fail('APPLICATION_CHANGED','申请状态已变化');if(status==='accepted'&&(await c.query('SELECT 1 FROM user_blocks WHERE (user_id=$1 AND blocked_user_id=$2) OR (user_id=$2 AND blocked_user_id=$1)',[row.user_id,row.owner_id])).rows.length)fail('CONTACT_BLOCKED','双方存在屏蔽记录，不能接受新申请',403);if(status==='accepted'&&!await visibility(c,row.entry_id))fail('ENTRY_UNAVAILABLE','业务已失效，不能接受申请');const response=text(v.response||'申请者主动撤回本次业务申请',800,8);await c.query('UPDATE industry_responses SET status=$2,response=$3,revision=revision+1 WHERE id=$1',[id,status,response]);if(status==='accepted'){await c.query("INSERT INTO contact_requests(id,publication_id,requester_id,owner_id,message,response,status) VALUES($1,$2,$3,$4,$5,$6,'pending') ON CONFLICT(id) DO NOTHING",[id,row.entry_id,row.user_id,row.owner_id,row.body.length>300?row.body.slice(0,275)+'…完整申请见行业业务记录':row.body,response.length>300?response.slice(0,275)+'…完整答复见行业业务记录':response]);const contact=(await c.query('SELECT publication_id,requester_id,owner_id FROM contact_requests WHERE id=$1',[id])).rows[0];if(contact.publication_id!==row.entry_id||contact.requester_id!==row.user_id||contact.owner_id!==row.owner_id)fail('APPLICATION_CONTACT_CHANGED','会话关联异常，请核对原申请');await c.query("UPDATE contact_requests SET status='accepted' WHERE id=$1 AND status='pending'",[id]);}else await c.query('UPDATE contact_requests SET ended_at=coalesce(ended_at,now()) WHERE id=$1 AND publication_id=$2',[id,row.entry_id]);await notify(c,row.user_id,id,'业务申请状态有更新');await notify(c,row.owner_id,id,'业务申请处理记录已更新');await audit(c,id,'industry_response_'+status,response);return {ok:true};
 });
 function reportVersion(entry){
  const p=entry.payload||{},w=workflows.workflow(entry.project_id);
  return {title:p.title,detail:p.detail,district:p.district,price:p.price,projectName:w?.projectName||entry.project_id,
   fields:(w?.fields||[]).filter(f=>Object.hasOwn(p.fields||{},f.key)).map(f=>({label:f.label,value:p.fields[f.key]})),
   imageIds:p.imageIds||[]};
 }
 repo.reportIndustry=(uid,id,reason,expectedRevision)=>transaction(pool,async c=>{
  if(expectedRevision!==undefined&&(!Number.isSafeInteger(expectedRevision)||expectedRevision<1))
   fail('INVALID_FIELD','业务版本无效，请重新打开',400);
  const note=text(reason,500,8);
  await active(c,uid);
  await c.query('SELECT id FROM industry_entries WHERE id=$1 FOR SHARE',[id]);
  const entry=await visibility(c,id);
  if(!entry)fail('ENTRY_UNAVAILABLE','内容已停止展示',404);
  const {rows:[old]}=await c.query("SELECT id FROM industry_reports WHERE entry_id=$1 AND user_id=$2 AND status='pending'",[id,uid]);
  if(old)return old;
  if(expectedRevision!==undefined&&entry.revision!==expectedRevision)
   fail('INDUSTRY_CHANGED','业务内容已更新，请核对当前版本后重新提交');
  const {rows:[recent]}=await c.query("SELECT count(*)::int n FROM industry_reports WHERE user_id=$1 AND created_at>now()-interval '1 hour'",[uid]);
  if(recent.n>=5)fail('REPORT_LIMIT','举报较频繁',429);
  return (await c.query('INSERT INTO industry_reports(entry_id,user_id,reason,source_revision,source_snapshot) VALUES($1,$2,$3,$4,$5) RETURNING id',
   [id,uid,note,expectedRevision??null,expectedRevision===undefined?null:reportVersion(entry)])).rows[0];
 });
 repo.industryReportContext=(id,accountId)=>transaction(pool,async c=>{
  const {rows:[row]}=await c.query(`SELECT r.id,r.status,r.revision,r.reason,r.response,r.entry_id AS "entryId",
   r.source_revision AS "sourceRevision",r.source_snapshot AS reported,r.reviewed_at AS "reviewedAt",
   e.project_id,e.payload,e.status AS "entryStatus",e.revision AS "entryRevision",a.display_name AS reviewer,
   outcome.notes AS "auditNotes"
   FROM industry_reports r JOIN industry_entries e ON e.id=r.entry_id
   LEFT JOIN LATERAL(SELECT notes,admin_account_id FROM admin_audit_events
    WHERE target_type='industry' AND target_id=r.id AND action IN ('industry_report_resolved','industry_report_rejected')
    ORDER BY created_at DESC,id DESC LIMIT 1) outcome ON true
   LEFT JOIN admin_accounts a ON a.id=outcome.admin_account_id WHERE r.id=$1`,[id]);
  if(!row)return null;
  await audit(c,id,'industry_report_context_read','读取行业举报关联版本',accountId);
  const {payload,project_id,auditNotes,reason,response,...record}=row;
  let effects=null;
  try{effects=JSON.parse(auditNotes)?.effects||null;}catch{ /* Earlier operation notes used plain text. */ }
  return {...record,reason:redact(reason),response:redact(response),current:reportVersion({payload,project_id}),effects};
 });
 repo.industryReportImage=(reportId,imageId,accountId)=>transaction(pool,async c=>{
  const {rows:[image]}=await c.query(`SELECT i.data,i.thumbnail FROM industry_reports r JOIN industry_entries e ON e.id=r.entry_id
   JOIN content_images i ON i.id=$2 AND i.user_id=e.user_id
   WHERE r.id=$1 AND (r.source_snapshot->'imageIds' ? i.id::text OR e.payload->'imageIds' ? i.id::text)
   AND NOT EXISTS (SELECT 1 FROM memorial_halls h WHERE h.portrait_image_id=i.id)`,[reportId,imageId]);
  if(image)await audit(c,reportId,'industry_report_image_read',JSON.stringify({imageId}),accountId);
  return image||null;
 });
 repo.resolveIndustryReport=(id,v,actor,accountId=null)=>transaction(pool,async c=>{
  const response=text(v.response,800,8);
  if(!['resolved','rejected'].includes(v.status)||!Number.isSafeInteger(v.revision)||
   v.removeEntry!==undefined&&typeof v.removeEntry!=='boolean'||v.removeEntry&&(v.status!=='resolved'||!Number.isSafeInteger(v.entryRevision)))
   fail('INVALID_ACTION','请核对举报处理状态与原内容版本',400);
  let entry;
  if(v.removeEntry){
   const identity=(await c.query("SELECT entry_id FROM industry_reports WHERE id=$1 AND status='pending'",[id])).rows[0];
   if(!identity)fail('REPORT_CHANGED','举报已处理或不存在');
   entry=await lockIndustryForRemoval(c,identity.entry_id);
   if(entry?.status!=='published'||entry.revision!==v.entryRevision)
    fail('INDUSTRY_CHANGED','原内容状态或版本已变化，请重新核对后决定是否下架');
  }
  const row=(await c.query(`UPDATE industry_reports SET status=$2,response=$3,revision=revision+1,reviewed_at=now()
   WHERE id=$1 AND revision=$4 AND status='pending' RETURNING user_id,entry_id`,[id,v.status,response,v.revision])).rows[0];
  if(!row)fail('REPORT_CHANGED','举报已处理');
  let effects=null;
  if(entry){
   effects=await removeReportedIndustry(c,entry);
   await audit(c,entry.id,'industry_removed_on_report',JSON.stringify({actor,reportId:id,revision:entry.revision}),accountId);
  }
  await require('./report-records').notify(c,row.user_id,id);
  await audit(c,id,'industry_report_'+v.status,JSON.stringify({actor,response,entryId:row.entry_id,effects}),accountId);
  return {ok:true,entryRemoved:!!entry};
 });
 repo.industryReports=async uid=>(await pool.query('SELECT id,entry_id,reason,status,response,created_at FROM industry_reports WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',[uid])).rows;
 repo.expireIndustry=async()=>{const rows=(await pool.query("SELECT e.id,e.user_id,e.revision FROM industry_entries e JOIN publications p ON p.id=e.id JOIN app_users u ON u.id=e.user_id AND u.status='active' WHERE e.status='published' AND (e.ends_at<=now() OR p.expires_at<=now()) ORDER BY e.id LIMIT 100")).rows;let processed=0;for(const row of rows){try{await repo.closeIndustryEntry(row.user_id,row.id,{revision:row.revision,response:'系统按业务截止时间结束展示，并同步结束尚未完成申请'});processed++;}catch(e){if(!['INDUSTRY_CHANGED','ACCOUNT_INACTIVE'].includes(e.code))throw e;}}return {processed};};
 repo.industryTarget=async(uid,id)=>{
  const entry=await repo.ownIndustryEntry(uid,id);if(entry)return {own:entry.id};
  const credential=(await pool.query(`SELECT ${credentialColumns} FROM industry_credentials WHERE id=$1 AND user_id=$2`,[id,uid])).rows[0];if(credential)return {tab:'credentials',record:{...credential,title:workflows.workflow(credential.project_id)?.projectName}};
  const report=(await pool.query('SELECT id,entry_id,reason,status,response,created_at FROM industry_reports WHERE (id=$1 OR entry_id=$1) AND user_id=$2 ORDER BY created_at DESC LIMIT 1',[id,uid])).rows[0];if(report)return {tab:'reports',record:report};
  const response=(await pool.query("SELECT r.id,r.entry_id,r.kind,r.body,r.status,r.response,r.revision,r.created_at,(SELECT c.id FROM contact_requests c WHERE c.id=r.id AND c.publication_id=r.entry_id AND c.requester_id=r.user_id AND c.ended_at IS NULL) contact_id,r.user_id=$2 mine,e.payload->>'title' title,(SELECT b.id FROM business_cases b WHERE b.source_kind='contact' AND b.source_id=r.id AND $2 IN (b.owner_id,b.applicant_id)) AS \"businessCaseId\" FROM industry_responses r JOIN industry_entries e ON e.id=r.entry_id WHERE (r.id=$1 OR r.entry_id=$1) AND (r.user_id=$2 OR e.user_id=$2) ORDER BY (r.id=$1) DESC,r.created_at DESC,r.id DESC LIMIT 1",[id,uid])).rows[0];if(response)return {tab:response.mine?'sent':'received',record:response};return null;
 };
 repo.industryAdminEntry=async id=>{const row=(await pool.query('SELECT * FROM industry_entries WHERE id=$1',[id])).rows[0];return row?{...row,workflow:workflows.workflow(row.project_id)}:null;};
 repo.industryAdminCredential=(id,session)=>transaction(pool,async c=>{
  const row=(await c.query(`SELECT ${credentialColumns} FROM industry_credentials WHERE id=$1`,[id])).rows[0];
  if(!row)return null;
  await c.query("INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES('industry_credential_read','industry',$1,$2,$3)",[id,session.role,session.accountId||null]);
  return reviewRule(row);
 });
 repo.industryAdmin=async(kind,offset=0)=>{const table={entries:'industry_entries',credentials:'industry_credentials',reports:'industry_reports'}[kind];if(!table)fail('INVALID_QUEUE','队列类型无效',400);const columns={entries:'*',credentials:credentialColumns,reports:'id,entry_id,user_id,reason,status,response,revision,created_at,reviewed_at'};const rows=(await pool.query('SELECT '+columns[kind]+' FROM '+table+' ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET $1',[offset])).rows;return kind==='entries'?rows.map(row=>({...row,workflow:workflows.workflow(row.project_id)})):kind==='credentials'?rows.map(reviewRule):rows;};
 // All industry writes require their own checks; the legacy publication endpoints cannot approve or edit them.
 const originalItem=repo.getItem;repo.getItem=async(...args)=>{const row=await originalItem(...args);if(!row)return row;const entry=(await pool.query('SELECT channel FROM industry_entries WHERE id=$1',[args[0]])).rows[0];if(!entry)return row;if(!await visibility(pool,args[0]))return null;return {...row,type:entry.channel,kind:'listing'};};
 const originalChat=repo.chat;repo.chat=async(uid,id,...args)=>{const chat=await originalChat(uid,id,...args);if((await pool.query('SELECT 1 FROM industry_entries WHERE id=$1',[chat.publicationId])).rows.length&&!await visibility(pool,chat.publicationId))return {...chat,canSend:false,sendRestriction:'INDUSTRY_ENTRY_UNAVAILABLE'};return chat;};
 const originalSend=repo.sendChat;repo.sendChat=async(uid,id,...args)=>{const entry=(await pool.query('SELECT e.id FROM contact_requests c JOIN industry_entries e ON e.id=c.publication_id WHERE c.id=$1 AND (c.owner_id=$2 OR c.requester_id=$2)',[id,uid])).rows[0];if(entry&&!await visibility(pool,entry.id))fail('INDUSTRY_ENTRY_UNAVAILABLE','原业务或资质已失效，会话只供核对历史');return originalSend(uid,id,...args);};
 for(const name of ['reviewPublication','updatePublication','renewPublication','closePublication','withdrawPublication','saveContactSettings']){const original=repo[name];if(!original)continue;repo[name]=async(...args)=>{const id=name==='reviewPublication'?args[0]:args[1];if((await pool.query('SELECT 1 FROM industry_entries WHERE id=$1',[id])).rows.length)fail('INDUSTRY_WORKSPACE_REQUIRED','此内容须从行业业务工作台操作',400);return original(...args);};}
 return repo;
}
module.exports={attachIndustry,normalize,sourceUrl,lockIndustryForRemoval,removeReportedIndustry};
