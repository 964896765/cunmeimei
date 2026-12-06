'use strict';
const {createHash}=require('node:crypto');
const {transaction}=require('./points-repository');
const {activeAccount}=require('./account-lifecycle');
const {fail}=require('./charity-policy');
const {redact}=require('./trust-policy');
const reserved=`coalesce(sum(CASE WHEN kind='commitment' THEN amount_cents
 WHEN related_reference IS NOT NULL THEN -amount_cents ELSE 0 END),0)`;
const available=`coalesce(sum(CASE WHEN kind IN ('receipt','release') THEN amount_cents
 WHEN kind IN ('commitment','refund') OR kind='expense' AND related_reference IS NULL THEN -amount_cents ELSE 0 END),0)`;

const projects=`p.id,p.title,p.purpose,p.partner,p.source,p.partner_url AS "partnerUrl",
 CASE WHEN p.status='open' THEN p.donation_url END AS "donationUrl",p.aid_region AS "aidRegion",
 CASE WHEN p.donation_url IS NOT NULL THEN 'https://'||split_part(p.donation_url,'/',3) END AS "donationOrigin",
 (p.status='open' AND p.volunteer_open) AS "volunteerOpen",
 p.status,p.result,p.result_url AS "resultUrl",p.created_at AS "createdAt",
 p.cover_url AS "coverUrl",p.category_code AS "categoryCode",p.goal_cents::text AS "goalCents",
 (SELECT coalesce(sum(amount_cents),0)::text FROM charity_ledger WHERE project_id=p.id AND kind='refund') AS "refundCents",
 p.vote_ends_at AS "voteEndsAt", (p.status='open' AND (p.vote_ends_at IS NULL OR p.vote_ends_at>now())) AS "voteOpen",
 (SELECT coalesce(jsonb_object_agg(v.choice,v.total),'{}') FROM
  (SELECT choice,count(*)::int AS total FROM charity_votes WHERE project_id=p.id AND review_state<>'void' GROUP BY choice) v) AS "voteTotals",
 (SELECT jsonb_build_object('flagged',count(*) FILTER(WHERE review_state='flagged'),
   'confirmed',count(*) FILTER(WHERE review_state='confirmed'),'void',count(*) FILTER(WHERE review_state='void'))
  FROM charity_votes WHERE project_id=p.id) AS "voteReviewCounts",
 (SELECT coalesce(sum(amount_cents),0)::text FROM charity_ledger WHERE project_id=p.id AND kind='receipt') AS "receiptCents",
 (SELECT (`+reserved+`)::text FROM charity_ledger WHERE project_id=p.id) AS "reservedCents",
 (SELECT (`+available+`)::text FROM charity_ledger WHERE project_id=p.id) AS "balanceCents",
 (SELECT coalesce(sum(amount_cents),0)::text FROM charity_ledger WHERE project_id=p.id AND kind='expense') AS "expenseCents"`;
const requestFields=`id,project_id AS "projectId",related_project_id AS "relatedProjectId",kind,reason,purpose_code AS "purposeCode",details,status,response,revision,
 created_at AS "createdAt",updated_at AS "updatedAt"`;
const requestProjection=requestFields+`,
 (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'action',action,'note',note,'createdAt',created_at)
  ORDER BY revision),'[]') FROM charity_aid_updates WHERE request_id=charity_requests.id) AS timeline,
  (SELECT title FROM charity_projects WHERE id=coalesce(charity_requests.project_id,charity_requests.related_project_id)) AS "projectTitle"`;
const inProgress="status IN ('submitted','supplement_required','referred','fulfilled','delivery_issue')";
const participationFields=`c.id,c.project_id AS "projectId",p.title AS "projectTitle",p.partner,p.partner_url AS "partnerUrl",c.kind,c.status,c.reference,c.note,c.response,
 c.amount_cents::text AS "amountCents",c.minutes,to_char(c.occurred_on,'YYYY-MM-DD') AS "occurredOn",c.revision,c.created_at AS "createdAt",c.updated_at AS "updatedAt"`;
const ballotFields=`id,choice,review_state AS "reviewState",review_revision AS "revision",created_at AS "createdAt"`;
const ledgerFields=`id,kind,amount_cents::text AS "amountCents",reference,related_reference AS "relatedReference",receipt_reference AS "receiptReference",purpose_code AS "purposeCode",description,evidence_url AS "evidenceUrl",
 to_char(occurred_on,'YYYY-MM-DD') AS "occurredOn"`;
const verifiedProject=column=>`EXISTS (SELECT 1 FROM charity_audit verification
 WHERE verification.record_id=${column} AND verification.admin_id IS NOT NULL
  AND verification.operation IN ('project_opened','project_verification_recorded')
  AND nullif(btrim(verification.detail->>'verificationReference'),'') IS NOT NULL)`;
const publicationDecision=(column,field)=>`(SELECT ${field} FROM charity_audit
 WHERE record_id=${column} AND operation IN ('project_publication_paused','project_publication_resumed')
 ORDER BY id DESC LIMIT 1)`;
const publicationPaused=column=>`coalesce(${publicationDecision(column,'operation')}='project_publication_paused',false)`;
const publicationRevision=column=>`coalesce(${publicationDecision(column,'id')}::text,'0')`;
const institutionCurrent=column=>`NOT EXISTS (
 SELECT 1 FROM charity_projects linked JOIN charity_institutions institution ON institution.id=linked.institution_id
 WHERE linked.id=${column} AND (institution.suspended OR institution.valid_until<=now()))`;
const publicProjectFilter=(column,required)=>`NOT ${publicationPaused(column)} AND ${institutionCurrent(column)}
 AND (NOT ${required}::boolean OR ${verifiedProject(column)})`;
const institutionFields=`id,name,official_origin AS "officialOrigin",valid_until AS "validUntil",
 suspended,revision,NOT suspended AND valid_until>now() AS current`;
const projectFilters=new Map([
 ['donate',"WHERE p.status='open' AND p.donation_url IS NOT NULL AND ($8::text[] IS NULL OR 'https://'||split_part(p.donation_url,'/',3)=ANY($8::text[])) "],
 ['vote',"WHERE (p.status='open' OR EXISTS (SELECT 1 FROM charity_votes WHERE project_id=p.id)) "],
 ['aid',"WHERE p.status='open' AND p.aid_region IS NOT NULL "]
]);
const rows=async(db,sql,args)=> (await db.query(sql,args)).rows;
const one=async(db,sql,args)=> (await rows(db,sql,args))[0];
const audit=(db,operation,id,adminId=null,detail={})=>
 db.query('INSERT INTO charity_audit(operation,record_id,admin_id,detail) VALUES($1,$2,$3,$4)',[operation,id,adminId,detail]);
const notify=(db,uid,id,title,kind='charity')=>db.query(
 "INSERT INTO user_notifications(user_id,title,body,target_kind,target_id) VALUES($1,$3,'请在我的爱心查看本人记录及下一步。',$4,$2)",[uid,id,title,kind]);
async function recordAidUpdate(db,item,action,note){
 await db.query('INSERT INTO charity_aid_updates(request_id,revision,action,note) VALUES($1,$2,$3,$4)',[item.id,item.revision,action,note]);
}
async function lockOwner(db,table,id){
 const owner=await one(db,`SELECT user_id FROM ${table} WHERE id=$1`,[id]);
 if(!owner)fail('CHARITY_REQUEST','记录不存在',404);
 await activeAccount(db,owner.user_id);
 return owner.user_id;
}
async function project(db,id,lock=''){
 const value=await one(db,'SELECT * FROM charity_projects WHERE id=$1'+lock,[id]);
 if(!value)fail('CHARITY_PROJECT','公益项目不存在',404);
 return value;
}
async function requireInstitution(db,id,partnerUrl){
 const record=await one(db,'SELECT '+institutionFields+' FROM charity_institutions WHERE id=$1 FOR SHARE',[id]);
 if(!record?.current)fail('CHARITY_INSTITUTION_REQUIRED','合作机构档案不存在、已暂停或资质过期',409);
 if(record.officialOrigin!==new URL(partnerUrl).origin)fail('CHARITY_INSTITUTION_ORIGIN','项目公示链接须属于该机构登记的官网',409);
 return record;
}
async function intakeReady(db,topic){
 return !!await one(db,`SELECT 1 FROM charity_projects p WHERE p.status='open' AND p.institution_id IS NOT NULL
  AND ($1<>'aid' OR p.aid_region IS NOT NULL) AND ${publicProjectFilter('p.id','true')} LIMIT 1`,[topic]);
}
function ensureOpen(value){
 if(value.status!=='open')fail('CHARITY_CLOSED','公益项目已结项',409);
}
function requirePartnerSource(value,url){
 if(new URL(url).origin!==new URL(value.partner_url).origin)
  fail('CHARITY_SOURCE','请使用合作机构官网公开的凭证或执行报告');
}
async function checkRequestLimit(db,uid){
 const {total}=await one(db,"SELECT count(*)::int AS total FROM charity_requests WHERE user_id=$1 AND created_at>now()-interval '1 day'",[uid]);
 if(total>=10)fail('CHARITY_REQUEST_LIMIT','今日提交次数已达上限，请稍后再试',429);
}
async function flagBallotBurst(db,id,choice){
 // A burst is a review signal. These votes remain counted until a reviewer verifies evidence.
 await db.query(`WITH burst AS (
   SELECT id FROM charity_votes WHERE project_id=$1 AND choice=$2
    AND created_at>=clock_timestamp()-interval '60 seconds'
 ), flagged AS (
   UPDATE charity_votes SET review_state='flagged',review_revision=review_revision+1
   WHERE review_state='counted' AND id IN (SELECT id FROM burst) AND (SELECT count(*) FROM burst)>=20
   RETURNING id
 )
 INSERT INTO charity_audit(operation,record_id,detail)
 SELECT 'vote_flagged',id,jsonb_build_object('projectId',$1::uuid,'signal','same_choice_burst') FROM flagged`,[id,choice]);
}
function attachCharity(repo,pool){
 repo.charityEligible=async(uid,localTesting)=>!!await one(pool,
  'SELECT 1 FROM app_identities WHERE user_id=$1 AND provider=ANY($2::text[])',
  [uid,localTesting?['wechat_miniapp','dev_local']:['wechat_miniapp']]);
 repo.charityProjects=(offset,section,approvedOrigins=null,{status=null,keyword='',category=null,requireVerification=false,includeVerification=false,projectId=null}={})=>rows(pool,
  'SELECT '+projects+(includeVerification?`, ${verifiedProject('p.id')} AS verified,p.institution_id AS "institutionId",
   ${institutionCurrent('p.id')} AS "institutionCurrent",
   ${publicationPaused('p.id')} AS "publicationPaused", ${publicationRevision('p.id')} AS "publicationRevision"`:'')+
  ' FROM charity_projects p '+(projectFilters.get(section)||'WHERE true ')+
  'AND ($7::uuid IS NULL OR p.id=$7) AND ($6::boolean OR ('+publicProjectFilter('p.id','$5')+')) '+
  "AND ($2::text IS NULL OR p.status=$2) AND ($4::text IS NULL OR p.category_code=$4) AND ($3::text='' OR strpos(lower(p.title||' '||p.partner||' '||p.purpose),lower($3))>0) "+
  'ORDER BY '+(section==='vote'?'"voteOpen" DESC,':section==='projects'?"(p.status='open') DESC,":'')+
  'p.created_at DESC,p.id DESC LIMIT 21 OFFSET $1',section==='donate'?[offset,status,keyword,category,requireVerification,includeVerification,projectId,approvedOrigins]:
   [offset,status,keyword,category,requireVerification,includeVerification,projectId]);
 async function assertPublicProject(db,id,requireVerification){
  if(!await one(db,`SELECT 1 FROM charity_projects p WHERE p.id=$1 AND ${publicProjectFilter('p.id','$2')}`,[id,requireVerification]))
   fail('CHARITY_PROJECT','公益项目暂不可查看或已停止公示',404);
 }
 repo.charityIntakeReady=topic=>intakeReady(pool,topic);
 repo.charityReferralOptions=(offset,keyword,requireVerification)=>rows(pool,
  `SELECT p.id,p.title,p.partner,p.aid_region AS "aidRegion"
   FROM charity_projects p WHERE p.status='open' AND p.aid_region IS NOT NULL
   AND (NOT $3::boolean OR p.institution_id IS NOT NULL)
   AND ${publicProjectFilter('p.id','$3')} AND ($2='' OR strpos(lower(p.title||' '||p.partner||' '||p.aid_region),lower($2))>0)
   ORDER BY p.created_at DESC,p.id DESC LIMIT 21 OFFSET $1`,[offset,keyword,requireVerification]);
 repo.charityInstitutions=(offset,id)=>rows(pool,'SELECT '+institutionFields+
  ' FROM charity_institutions WHERE ($2::uuid IS NULL OR id=$2) ORDER BY updated_at DESC,id DESC LIMIT 21 OFFSET $1',[offset,id]);
 repo.charityCreateInstitution=(v,adminId)=>transaction(pool,async db=>{
  const item=await one(db,`INSERT INTO charity_institutions(name,official_origin,verification_reference,valid_until)
   VALUES($1,$2,$3,$4) ON CONFLICT(name,official_origin) DO NOTHING RETURNING id`,
  [v.name,v.officialOrigin,v.verificationReference,v.validUntil]);
  if(!item)fail('CHARITY_INSTITUTION_EXISTS','机构档案已登记，请打开原记录复核',409);
  await audit(db,'institution_registered',item.id,adminId,{verificationReference:v.verificationReference});
  return item;
 });
 repo.charityUpdateInstitution=(id,v,adminId)=>transaction(pool,async db=>{
  const item=await one(db,`UPDATE charity_institutions SET suspended=$3,
    verification_reference=coalesce($4,verification_reference),valid_until=coalesce($5,valid_until),
    revision=revision+1,updated_at=now() WHERE id=$1 AND revision=$2 RETURNING id,revision`,
  [id,v.revision,v.suspended,v.verificationReference??null,v.validUntil??null]);
  if(!item)fail('CHARITY_INSTITUTION_CHANGED','机构状态已变化，请刷新后再处理',409);
  await audit(db,v.suspended?'institution_suspended':'institution_reverified',id,adminId,
   {note:v.note,verificationReference:v.verificationReference,revision:item.revision});
  return item;
 });
 repo.charityLinkInstitution=(id,institutionId,adminId)=>transaction(pool,async db=>{
  const item=await project(db,id,' FOR UPDATE');
  const institution=await requireInstitution(db,institutionId,item.partner_url);
  if(item.institution_id===institutionId)return {id};
  if(item.institution_id||item.partner!==institution.name)
   fail('CHARITY_INSTITUTION_MISMATCH','档案须与既有执行机构一致。已绑定项目请联系运营复核',409);
  await db.query('UPDATE charity_projects SET institution_id=$2 WHERE id=$1',[id,institutionId]);
  await audit(db,'project_institution_linked',id,adminId,{institutionId});
  return {id};
 });
 repo.charityOverview=(requireVerification=false)=>one(pool,`WITH visible AS (
  SELECT p.id FROM charity_projects p WHERE ${publicProjectFilter('p.id','$1')}
 ) SELECT
  (SELECT count(*)::text FROM visible) AS "projectCount",
  (SELECT count(*)::text FROM charity_audit a WHERE a.operation='aid_confirmed'
   AND (NOT $1::boolean AND a.detail->>'projectId' IS NULL OR EXISTS (SELECT 1 FROM visible p WHERE p.id::text=a.detail->>'projectId'))) AS "confirmedAidCount",
  (SELECT coalesce(sum((a.detail->>'minutes')::integer),0)::text FROM charity_audit a WHERE a.operation='volunteer_verified'
   AND EXISTS (SELECT 1 FROM visible p WHERE p.id::text=a.detail->>'projectId')) AS "volunteerMinutes",
  greatest(coalesce(sum(CASE WHEN kind='receipt' THEN amount_cents ELSE -amount_cents END),0),0)::text AS "netReceiptCents"
  FROM charity_ledger JOIN visible ON visible.id=project_id WHERE kind IN ('receipt','refund')`,[requireVerification]);
 repo.charityLedger=(offset,projectId,kind,days=null,requireVerification=false)=>transaction(pool,async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  if(projectId)await assertPublicProject(db,projectId,requireVerification);
  const selected=projectId?await project(db,projectId):null;
  const ledgerScope='WHERE ($1::uuid IS NULL OR project_id=$1) AND '+publicProjectFilter('charity_ledger.project_id','$2');
  const totals=await one(db,`SELECT
   coalesce(sum(amount_cents) FILTER(WHERE kind='receipt'),0)::text AS "receiptCents",
   coalesce(sum(amount_cents) FILTER(WHERE kind='expense'),0)::text AS "expenseCents",
   coalesce(sum(amount_cents) FILTER(WHERE kind='refund'),0)::text AS "refundCents",
   (`+reserved+`)::text AS "reservedCents", (`+available+`)::text AS "balanceCents"
   FROM charity_ledger `+ledgerScope,[projectId,requireVerification]);
  const metadata=await one(db,`SELECT
   ((`+available+`)+(`+reserved+`))::text AS "currentBalanceCents",
   to_char(min(occurred_on),'YYYY-MM-DD') AS "firstDate",to_char(max(occurred_on),'YYYY-MM-DD') AS "lastDate",
   to_char(max(created_at) AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD') AS "lastPublishedOn"
   FROM charity_ledger `+ledgerScope,[projectId,requireVerification]);
  const items=await rows(db,`SELECT `+ledgerFields+`,project_id AS "projectId",
    (SELECT title FROM charity_projects WHERE id=project_id) AS "projectTitle"
   FROM charity_ledger `+ledgerScope+` AND ($3::text IS NULL OR kind=$3)
    AND ($5::int IS NULL OR occurred_on >= (now() AT TIME ZONE 'Asia/Shanghai')::date-($5-1))
   ORDER BY occurred_on DESC,id DESC LIMIT 21 OFFSET $4`,[projectId,requireVerification,kind,offset,days]);
  return {totals,metadata:{...metadata,partner:selected?.partner||null,projectTitle:selected?.title||null,partnerUrl:selected?.partner_url||null},items};
 });
 repo.charityFollow=(projectId,uid,followed,requireVerification=false)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  await project(db,projectId,' FOR SHARE');
  if(followed)await assertPublicProject(db,projectId,requireVerification);
  if(followed)await db.query('INSERT INTO charity_follows(user_id,project_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[uid,projectId]);
  else await db.query('DELETE FROM charity_follows WHERE user_id=$1 AND project_id=$2',[uid,projectId]);
  return {followed};
 });
 repo.charityFollows=(uid,offset,requireVerification=false)=>rows(pool,'SELECT '+projects+
  ' FROM charity_projects p JOIN charity_follows f ON f.project_id=p.id WHERE f.user_id=$1 AND '+publicProjectFilter('p.id','$3')+
  ' ORDER BY f.created_at DESC,p.id DESC LIMIT 21 OFFSET $2',[uid,offset,requireVerification]);
 repo.charitySummary=uid=>one(pool,`SELECT
  (SELECT count(*)::int FROM charity_requests WHERE user_id=$1) AS requests,
  (SELECT count(*)::int FROM charity_votes WHERE user_id=$1) AS votes,
  (SELECT count(*)::int FROM charity_follows WHERE user_id=$1) AS follows,
  (SELECT coalesce(sum(amount_cents),0)::text FROM charity_participations WHERE user_id=$1 AND status='verified') AS "donationCents",
  (SELECT coalesce(sum(minutes),0)::text FROM charity_participations WHERE user_id=$1 AND status='verified') AS "volunteerMinutes",
  (SELECT count(*)::int FROM charity_requests WHERE user_id=$1 AND kind='aid') AS "aidRequests",
  (SELECT count(*)::int FROM (
   SELECT project_id FROM charity_votes WHERE user_id=$1
   UNION SELECT coalesce(project_id,related_project_id) FROM charity_requests WHERE user_id=$1 AND coalesce(project_id,related_project_id) IS NOT NULL
   UNION SELECT project_id FROM charity_participations WHERE user_id=$1 AND status='verified'
  ) participated) AS projects`,[uid]);
 repo.charityDetails=async(id,offset,requireVerification=false)=>{
  const record=await one(pool,`SELECT ${projects},(
   SELECT coalesce(json_agg(flow ORDER BY flow."occurredOn" DESC,flow.id DESC),'[]')
   FROM (SELECT ${ledgerFields} FROM charity_ledger WHERE project_id=p.id
     ORDER BY occurred_on DESC,id DESC LIMIT 21 OFFSET $2) flow
  ) AS ledger,(
   SELECT coalesce(json_agg(groups ORDER BY groups."purposeCode"),'[]')
   FROM (SELECT purpose_code AS "purposeCode",sum(amount_cents)::text AS "amountCents"
     FROM charity_ledger WHERE project_id=p.id AND kind='expense' GROUP BY purpose_code) groups
  ) AS "expensePurposes" FROM charity_projects p WHERE p.id=$1 AND ${publicProjectFilter('p.id','$3')}`,[id,offset,requireVerification]);
  if(!record)fail('CHARITY_PROJECT','公益项目暂不可查看或已停止公示',404);
  const {ledger,...item}=record;
  return {item,ledger};
 };
 async function recordProjectVerification(db,id,reference,adminId){
  await project(db,id,' FOR UPDATE');
  const prior=await one(db,`SELECT 1 FROM charity_audit WHERE record_id=$1 AND admin_id IS NOT NULL
   AND operation IN ('project_opened','project_verification_recorded') AND detail->>'verificationReference'=$2 LIMIT 1`,[id,reference]);
  if(!prior)await audit(db,'project_verification_recorded',id,adminId,{verificationReference:reference});
  return {id};
 }
 repo.charityVerifyProject=(id,reference,adminId)=>transaction(pool,db=>recordProjectVerification(db,id,reference,adminId));
 repo.charitySetPublication=(id,v,adminId,requireVerification=false)=>transaction(pool,async db=>{
  await project(db,id,' FOR UPDATE');
  const state=await one(db,`SELECT ${publicationRevision('p.id')} AS revision,
   ${publicationPaused('p.id')} AS paused, ${verifiedProject('p.id')} AS verified
   FROM charity_projects p WHERE p.id=$1`,[id]);
  if(state.revision!==v.revision)fail('CHARITY_PUBLICATION_CHANGED','公示状态已变化，请刷新项目后再操作',409);
  if(state.paused===v.paused)return {id,publicationPaused:state.paused,publicationRevision:state.revision};
  if(!v.paused&&requireVerification&&!state.verified)fail('CHARITY_VERIFICATION_REFERENCE','请先登记项目核验工单',409);
  if(!v.paused&&!(await one(db,`SELECT ${institutionCurrent('$1')} AS current`,[id])).current)
   fail('CHARITY_INSTITUTION_REQUIRED','请先复核当前合作机构档案',409);
  const {rows:[event]}=await db.query(`INSERT INTO charity_audit(operation,record_id,admin_id,detail)
   VALUES($1,$2,$3,$4) RETURNING id::text AS revision`,
   [v.paused?'project_publication_paused':'project_publication_resumed',id,adminId,
    {projectId:id,from:state.paused?'paused':'public',to:v.paused?'paused':'public',note:v.note,verificationReference:v.verificationReference}]);
  return {id,publicationPaused:v.paused,publicationRevision:event.revision};
 });
 repo.charityCreate=(v,adminId)=>transaction(pool,async db=>{
  const partner=v.institutionId?(await requireInstitution(db,v.institutionId,v.partnerUrl)).name:v.partner;
  const item=await one(db,`INSERT INTO charity_projects(title,purpose,partner,source,partner_url,donation_url,aid_region,cover_url,goal_cents,category_code,institution_id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (partner_url,title) DO NOTHING RETURNING id`,
   [v.title,v.purpose,partner,v.source,v.partnerUrl,v.donationUrl,v.aidRegion,v.coverUrl,v.goalCents,v.categoryCode,v.institutionId||null]);
  if(!item){
   const old=await one(db,'SELECT * FROM charity_projects WHERE partner_url=$1 AND title=$2',[v.partnerUrl,v.title]);
   if(old?.purpose===v.purpose&&old.partner===partner&&old.institution_id===(v.institutionId||null)&&old.source===v.source&&old.donation_url===v.donationUrl&&old.aid_region===v.aidRegion&&old.cover_url===v.coverUrl&&String(old.goal_cents)===String(v.goalCents)&&old.category_code===v.categoryCode) {
    if(v.verificationReference)return recordProjectVerification(db,old.id,v.verificationReference,adminId);
    return {id:old.id};
   }
   fail('CHARITY_PROJECT_EXISTS','同一机构公示地址已存在同名项目，请核对原记录',409);
  }
  await audit(db,'project_opened',item.id,adminId,{partnerUrl:v.partnerUrl,verificationReference:v.verificationReference});
  return item;
 });
 repo.charityClose=(id,v,adminId)=>transaction(pool,async db=>{
  const record=await project(db,id,' FOR UPDATE');
  requirePartnerSource(record,v.resultUrl);
  if(record.status==='closed'&&record.result===v.result&&record.result_url===v.resultUrl)return {id};
  ensureOpen(record);
  const {waiting}=await one(db,'SELECT ('+reserved+')::text AS waiting FROM charity_ledger WHERE project_id=$1',[id]);
  if(BigInt(waiting)>0n)fail('CHARITY_COMMITMENT','请先完成待拨付承诺或公开解除该承诺，再结项',409);
  await db.query("UPDATE charity_projects SET status='closed',result=$2,result_url=$3,closed_at=now() WHERE id=$1",[id,v.result,v.resultUrl]);
  await audit(db,'project_closed',id,adminId,{resultUrl:v.resultUrl});
  return {id};
 });
 async function appendLedger(db,record,v,adminId){
  const id=record.id,receiptReference=v.receiptReference??null;
  requirePartnerSource(record,v.evidenceUrl);
  const purposeCode=v.purposeCode??null;
  const existing=await one(db,'SELECT '+ledgerFields+' FROM charity_ledger WHERE project_id=$1 AND reference=$2',[id,v.reference]);
  if(existing){
   if(existing.kind===v.kind&&existing.receiptReference===receiptReference&&existing.amountCents===String(v.amountCents)&&existing.description===v.description&&existing.relatedReference===v.relatedReference&&
      existing.purposeCode===purposeCode&&existing.evidenceUrl===v.evidenceUrl&&existing.occurredOn===v.occurredOn)return existing;
   fail('CHARITY_LEDGER_CONFLICT','该公开凭证编号已登记，请核对原流水',409);
  }
  if(v.kind!=='refund')ensureOpen(record);
  if(receiptReference){
   const original=await one(db,"SELECT amount_cents::text amount,to_char(occurred_on,'YYYY-MM-DD') date FROM charity_ledger WHERE project_id=$1 AND reference=$2 AND kind='receipt'",[id,receiptReference]);
   const {refunded}=await one(db,'SELECT coalesce(sum(amount_cents),0)::text refunded FROM charity_ledger WHERE project_id=$1 AND receipt_reference=$2',[id,receiptReference]);
   if(!original||original.date>v.occurredOn||BigInt(original.amount)-BigInt(refunded)<BigInt(v.amountCents))
    fail('CHARITY_STATEMENT_REFUND','未找到对应原收入、退款日期无效或退款超过原收入余额',409);
  }
  if(v.relatedReference){
   const original=await one(db,'SELECT '+ledgerFields+" FROM charity_ledger WHERE project_id=$1 AND reference=$2 AND kind='commitment'",[id,v.relatedReference]);
   if(!original||original.occurredOn>v.occurredOn)fail('CHARITY_COMMITMENT','未找到有效的原承诺，或流水日期早于承诺',409);
   const {settled}=await one(db,'SELECT coalesce(sum(amount_cents),0)::text AS settled FROM charity_ledger WHERE project_id=$1 AND related_reference=$2',[id,v.relatedReference]);
   if(BigInt(original.amountCents)-BigInt(settled)<BigInt(v.amountCents))fail('CHARITY_COMMITMENT','金额超过该承诺的剩余待拨付款',409);
  }else if(['expense','commitment','refund'].includes(v.kind)){
   const {balance}=await one(db,'SELECT ('+available+')::text AS balance FROM charity_ledger WHERE project_id=$1',[id]);
   if(BigInt(balance)<BigInt(v.amountCents))fail('CHARITY_BALANCE','金额不得超过公示的未承诺余额',409);
  }
  const item=await one(db,`INSERT INTO charity_ledger(project_id,kind,amount_cents,reference,related_reference,purpose_code,description,evidence_url,occurred_on,receipt_reference)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING `+ledgerFields,
   [id,v.kind,v.amountCents,v.reference,v.relatedReference,purposeCode,v.description,v.evidenceUrl,v.occurredOn,receiptReference]);
  await audit(db,'ledger_appended',item.id,adminId,{projectId:id,reference:v.reference,purposeCode});
  return item;
 }
 repo.charityAppend=(id,v,adminId)=>transaction(pool,async db=>
  appendLedger(db,await project(db,id,' FOR UPDATE'),v,adminId));
 repo.charityStatement=(id,value,adminId,preview)=>transaction(pool,async db=>{
  const record=await project(db,id,' FOR UPDATE');
  if(!preview&&(!value.confirmed||!value.previewDigest))
   fail('CHARITY_STATEMENT_CONFIRM','请先预览并确认机构对账单和公示脱敏情况');
  const duplicates=new Set((await rows(db,'SELECT reference FROM charity_ledger WHERE project_id=$1 AND reference=ANY($2)',[id,value.records.map(entry=>entry.reference)])).map(entry=>entry.reference));
  const digest=createHash('sha256').update(JSON.stringify([id,value.records])).digest('hex');
  if(!preview&&value.previewDigest!==digest)
   fail('CHARITY_STATEMENT_CHANGED','对账单内容已变化，请重新预览',409);
  if(preview)await db.query('SAVEPOINT charity_statement_preview');
  const records=[...value.records.filter(entry=>entry.kind==='receipt'),...value.records.filter(entry=>entry.kind==='refund')];
  for(const entry of records)await appendLedger(db,record,entry,adminId);
  if(preview)await db.query('ROLLBACK TO SAVEPOINT charity_statement_preview');
  const items=value.records.map(entry=>({...entry,alreadyPublished:duplicates.has(entry.reference)}));
  const created=items.filter(entry=>!entry.alreadyPublished).length;
  if(!preview&&created)await audit(db,'statement_published',id,adminId,{digest,created,duplicates:items.length-created});
  return {digest,items,created};
 });
 repo.charityVote=(id,uid,choice,requireVerification=false)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  const record=await project(db,id,' FOR NO KEY UPDATE');
  await assertPublicProject(db,id,requireVerification);
  const previous=await one(db,'SELECT '+ballotFields+' FROM charity_votes WHERE project_id=$1 AND user_id=$2',[id,uid]);
  if(previous){
   if(previous.choice===choice)return previous;
   fail('CHARITY_ALREADY_VOTED','这个项目已经投过票',409);
  }
  ensureOpen(record);
  if(record.vote_ends_at){
   const {open}=await one(db,'SELECT $1::timestamptz>clock_timestamp() AS open',[record.vote_ends_at]);
   if(!open)fail('CHARITY_VOTE_ENDED','本项目投票已截止，仍可查看公开票数',409);
  }
  const item=await one(db,`INSERT INTO charity_votes(project_id,user_id,choice,created_at)
   VALUES($1,$2,$3,clock_timestamp()) RETURNING id`,[id,uid,choice]);
  await audit(db,'vote_cast',item.id,null,{projectId:id});
  await flagBallotBurst(db,id,choice);
  return one(db,'SELECT '+ballotFields+' FROM charity_votes WHERE id=$1',[item.id]);
 });
 repo.charityBallots=async(id,offset,state)=>{
  await project(pool,id);
  return rows(pool,`SELECT ${ballotFields},(SELECT detail->>'signal' FROM charity_audit
     WHERE record_id=charity_votes.id AND operation='vote_flagged' ORDER BY id DESC LIMIT 1) AS signal
   FROM charity_votes WHERE project_id=$1 AND ($3::text IS NULL OR review_state=$3)
   ORDER BY (review_state='flagged') DESC,created_at DESC,id DESC LIMIT 21 OFFSET $2`,[id,offset,state]);
 };
 repo.charityReviewBallot=(id,v,adminId)=>transaction(pool,async db=>{
  const ballot=await one(db,`SELECT project_id,review_state,review_revision FROM charity_votes WHERE id=$1 FOR UPDATE`,[id]);
  if(!ballot)fail('CHARITY_BALLOT','投票记录不存在',404);
  const allowed={counted:['flagged'],flagged:['confirmed','void'],confirmed:['flagged'],void:['confirmed']};
  if(ballot.review_revision!==v.revision||!allowed[ballot.review_state].includes(v.status))
   fail('CHARITY_BALLOT_CHANGED','投票状态已变化，请重新读取后复核',409);
  const item=await one(db,`UPDATE charity_votes SET review_state=$2,review_revision=review_revision+1
   WHERE id=$1 RETURNING ${ballotFields}`,[id,v.status]);
  await audit(db,'vote_reviewed',id,adminId,{projectId:ballot.project_id,from:ballot.review_state,to:v.status,note:v.reason});
  return item;
 });
 repo.charityRequests=(uid,offset,scope='all')=>rows(pool,'SELECT '+requestProjection+`
  FROM charity_requests WHERE user_id=$1 AND ($3='all' OR $3='collection' AND kind IN ('aid','proposal') OR $3='supplies' AND kind='aid' AND details->>'aidMethod'='supplies')
  ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET $2`,[uid,offset,scope]);
 repo.charityOwnRequest=(uid,id)=>one(pool,'SELECT '+requestProjection+`
  FROM charity_requests WHERE user_id=$1 AND id=$2`,[uid,id]);
 repo.charityOwnVotes=(uid,offset)=>rows(pool,`SELECT v.id,v.choice,v.project_id AS "projectId",p.title AS "projectTitle",
  v.review_state AS "reviewState",v.created_at AS "createdAt"
  FROM charity_votes v JOIN charity_projects p ON p.id=v.project_id
  WHERE v.user_id=$1 ORDER BY v.created_at DESC,v.id DESC LIMIT 21 OFFSET $2`,[uid,offset]);
 repo.charityApplied=async(id,uid,requireVerification=false)=>{
  await assertPublicProject(pool,id,requireVerification);
  const ballot=await one(pool,'SELECT choice,review_state FROM charity_votes WHERE project_id=$1 AND user_id=$2',[id,uid]);
  return {vote:ballot?.choice||'',voteReviewState:ballot?.review_state||'',
   followed:!!await one(pool,'SELECT 1 FROM charity_follows WHERE project_id=$1 AND user_id=$2',[id,uid]),
   pending:await rows(pool,'SELECT kind FROM charity_requests WHERE project_id=$1 AND user_id=$2 AND '+inProgress,[id,uid])};
 };
 repo.charityRequest=(id,uid,v,requireVerification=false)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  if(v.kind==='aid')await require('./platform-settings').submissionSettings(db,'pauseCharityAid');
  const record=id?await project(db,id,' FOR SHARE'):null;
  if(record)await assertPublicProject(db,id,requireVerification);
  if(!record&&requireVerification&&!await intakeReady(db,'aid'))
   fail('CHARITY_PREPARING','暂无合作机构开放援助登记',409);
  if(!record&&(v.kind!=='aid'||!v.details?.regionCode))fail('CHARITY_AID_DETAILS','登记待匹配援助时必须填写所在地区');
  if(record&&v.kind==='aid'&&(record.status!=='open'||!record.aid_region))
   fail('CHARITY_AID_UNAVAILABLE','此项目暂无开放的援助受理，请联系当地民政部门',409);
  await checkRequestLimit(db,uid);
  const item=await one(db,`INSERT INTO charity_requests(project_id,user_id,kind,reason,details) VALUES($1,$2,$3,$4,$5)
   ON CONFLICT DO NOTHING RETURNING `+requestFields,
   [id,uid,v.kind,v.reason,v.details||null]);
  if(!item)fail('CHARITY_REQUEST_PENDING','已有同类申请正在处理，请在我的公益记录中查看',409);
  await audit(db,'request_submitted',item.id,null,{projectId:id,kind:v.kind});
  return item;
 });
 repo.charityPropose=(uid,v,requireVerification=false)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  if(requireVerification&&!await intakeReady(db,'proposal'))fail('CHARITY_PREPARING','暂无合作机构开放公益提议受理',409);
  const pending=await one(db,`SELECT ${requestFields} FROM charity_requests
   WHERE user_id=$1 AND purpose_code=$2 AND kind='proposal' AND status='submitted'`,[uid,v.purposeCode]);
  if(pending?.reason===v.reason)return pending;
  if(pending)fail('CHARITY_REQUEST_PENDING','该用途已有待处理建议，可在「我的爱心」查看',409);
  await checkRequestLimit(db,uid);
  const item=await one(db,`INSERT INTO charity_requests(user_id,kind,purpose_code,reason)
   VALUES($1,'proposal',$2,$3) RETURNING ${requestFields}`,[uid,v.purposeCode,v.reason]);
  await audit(db,'proposal_submitted',item.id,null,{purposeCode:v.purposeCode});
  return item;
 });
 repo.charityQueue=(offset,id=null,{kind='',status='',keyword=''}={})=>rows(pool,`SELECT ${requestProjection} FROM charity_requests WHERE ($2::uuid IS NULL OR id=$2)
   AND ($3='' OR kind=$3) AND ($4='' OR status=$4)
   AND ($5='' OR strpos(lower(coalesce(details->>'title','')||' '||coalesce(details->>'regionName','')),lower($5))>0
    OR EXISTS(SELECT 1 FROM charity_projects p WHERE p.id=coalesce(charity_requests.project_id,charity_requests.related_project_id)
      AND strpos(lower(p.title||' '||p.partner),lower($5))>0))
   ORDER BY (status IN ('submitted','referred','delivery_issue')) DESC,updated_at DESC,id DESC LIMIT 21 OFFSET $1`,
  [offset,id,kind,status,keyword]);
 repo.charityCaseReceipts=async(id,scope,offset)=>{
  const request=scope==='requests',table=request?'charity_requests':'charity_participations';
  const owner=await one(pool,'SELECT user_id,kind FROM '+table+' WHERE id=$1',[id]);
  if(!owner)fail('CHARITY_REQUEST','记录不存在',404);
  const kind=request?'charity':owner.kind==='donation'?'charity-donation':'charity-volunteer';
  const [receipts,history]=await Promise.all([
   rows(pool,`SELECT id,title,created_at AS "createdAt",read_at AS "readAt" FROM user_notifications
    WHERE target_kind IN ('charity','charity-donation','charity-volunteer')
     AND target_kind=$1 AND target_id=$2 AND user_id=$3 ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET $4`,
    [kind,id,owner.user_id,offset]),
   rows(pool,`SELECT e.operation,e.detail->>'to' AS status,e.created_at AS "createdAt",a.display_name AS actor
    FROM charity_audit e LEFT JOIN admin_accounts a ON a.id=e.admin_id
    WHERE e.record_id=$1 ORDER BY e.id DESC LIMIT 20`,[id])
  ]);
  return {items:receipts.slice(0,20).map(item=>({...item,title:redact(item.title)})),hasMore:receipts.length>20,history};
 };
 repo.charityReview=(id,v,adminId,requireVerification=false)=>transaction(pool,async db=>{
  const uid=await lockOwner(db,'charity_requests',id);
  const current=await one(db,'SELECT project_id,related_project_id,kind,status,revision FROM charity_requests WHERE id=$1 FOR UPDATE',[id]);
  if(!current)fail('CHARITY_REQUEST','记录不存在',404);
  const submitted={oversight:['answered'],proposal:['accepted','rejected']};
  const aidStates={submitted:['supplement_required','referred','closed'],supplement_required:['closed'],
   referred:['supplement_required','fulfilled','closed'],delivery_issue:['fulfilled','closed']};
  const canLink=current.kind==='proposal'&&current.status==='accepted'&&!current.related_project_id&&v.relatedProjectId;
  const mayCompleteReferral=current.kind==='aid'&&current.status==='referred'&&!current.project_id&&v.matchedProjectId;
  const next=current.kind==='aid'?[...aidStates[current.status]||[],...(mayCompleteReferral?['referred']:[])]:
   current.status==='submitted'?submitted[current.kind]:canLink?['accepted']:[];
  if(current.revision!==v.revision||!next.includes(v.status))fail('CHARITY_REVIEW_CHANGED','申请已更新或处理状态无效',409);
  if(v.relatedProjectId){
   await project(db,v.relatedProjectId,' FOR SHARE');
   await assertPublicProject(db,v.relatedProjectId,requireVerification);
  }
  if(v.status==='fulfilled'&&!current.project_id)fail('CHARITY_PROJECT','请先关联实际执行援助的项目',409);
  if(v.matchedProjectId){
   if(current.kind!=='aid'||current.project_id)fail('CHARITY_PROJECT','此申请已有受理项目或无法匹配',409);
   const matched=await project(db,v.matchedProjectId,' FOR SHARE');
   await assertPublicProject(db,v.matchedProjectId,requireVerification);
   if(matched.institution_id)await requireInstitution(db,matched.institution_id,matched.partner_url);
   if(requireVerification&&!matched.institution_id)fail('CHARITY_INSTITUTION_REQUIRED','请先核验并关联合作机构',409);
   if(matched.status!=='open'||!matched.aid_region)fail('CHARITY_AID_UNAVAILABLE','所选项目当前不受理援助',409);
  }
  const item=await one(db,`UPDATE charity_requests SET status=$2,response=$3,related_project_id=$4,project_id=coalesce(project_id,$5),revision=revision+1,updated_at=now()
   WHERE id=$1 RETURNING `+requestFields,[id,v.status,v.response,v.relatedProjectId||null,v.matchedProjectId||null]).catch(error=>{
    if(error.code==='23505')fail('CHARITY_REQUEST_PENDING','该申请人在此项目已有待处理申请',409);throw error;
   });
  await audit(db,'request_reviewed',id,adminId,{projectId:item.projectId||v.relatedProjectId,kind:current.kind,from:current.status,to:v.status});
  if(current.kind==='aid')await recordAidUpdate(db,item,v.status,v.response);
  await notify(db,uid,id,v.matchedProjectId?'援助已关联受理项目':
   ({supplement_required:'援助申请需要补充说明',fulfilled:'援助已登记交付，请核对确认'})[v.status]||'公益记录有新进展');
  return item;
 });
 repo.charityUpdateAid=(id,uid,v)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  const current=await one(db,"SELECT project_id,revision,status FROM charity_requests WHERE id=$1 AND user_id=$2 AND kind='aid' FOR UPDATE",[id,uid]);
  if(!current)fail('CHARITY_REQUEST','援助记录不存在',404);
  const expected=v.action==='supplemented'?'supplement_required':'fulfilled';
  if(current.revision!==v.revision||current.status!==expected)fail('CHARITY_REVIEW_CHANGED','援助进度已变化，请刷新后再操作',409);
  const status=v.action==='supplemented'?'submitted':v.action;
  const item=await one(db,`UPDATE charity_requests SET status=$2,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING ${requestFields}`,[id,status]);
  await recordAidUpdate(db,item,v.action,v.note);
  await audit(db,'aid_'+v.action,id,null,{projectId:item.projectId||item.relatedProjectId,from:current.status,to:status});
  return item;
 });
 repo.charityWithdraw=(id,uid)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  const item=await one(db,`UPDATE charity_requests SET status='withdrawn',revision=revision+1,updated_at=now()
   WHERE id=$1 AND user_id=$2 AND status IN ('submitted','supplement_required') RETURNING id,project_id AS "projectId",kind,revision`,[id,uid]);
  if(!item)fail('CHARITY_WITHDRAW','未找到可撤回的本人记录',404);
  if(item.kind==='aid')await recordAidUpdate(db,item,'withdrawn',null);
  await audit(db,'request_withdrawn',id,null,{projectId:item.projectId,kind:item.kind});
  return {id:item.id};
 });
 const participationSource=' FROM charity_participations c JOIN charity_projects p ON p.id=c.project_id';
 repo.charityParticipations=(uid,kind,offset)=>rows(pool,'SELECT '+participationFields+participationSource+
  ' WHERE c.user_id=$1 AND c.kind=$2 ORDER BY c.created_at DESC,c.id DESC LIMIT 21 OFFSET $3',[uid,kind,offset]);
 repo.charityOwnParticipation=(uid,id)=>one(pool,'SELECT '+participationFields+participationSource+' WHERE c.user_id=$1 AND c.id=$2',[uid,id]);
 repo.charityParticipationQueue=(offset,id=null)=>rows(pool,'SELECT '+participationFields+participationSource+
  " WHERE ($2::uuid IS NULL OR c.id=$2) ORDER BY (c.status IN ('submitted','accepted')) DESC,c.updated_at DESC,c.id DESC LIMIT 21 OFFSET $1",[offset,id]);
 repo.charitySetVolunteerIntake=(id,open,adminId)=>transaction(pool,async db=>{
  const p=await project(db,id,' FOR UPDATE');
  ensureOpen(p);
  if(p.volunteer_open!==open){
   await db.query('UPDATE charity_projects SET volunteer_open=$2 WHERE id=$1',[id,open]);
   await audit(db,'volunteer_intake_changed',id,adminId,{projectId:id,open});
  }
  return {id,volunteerOpen:open};
 });
 repo.charityParticipate=(uid,v,approvedOrigins,requireVerification=false)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  const p=await project(db,v.projectId,' FOR SHARE');
  await assertPublicProject(db,v.projectId,requireVerification);
  if(v.kind==='volunteer'){
   ensureOpen(p);
   if(!p.volunteer_open)fail('CHARITY_VOLUNTEER','此项目当前未开放志愿报名',409);
  }else if(!p.donation_url||approvedOrigins&&!approvedOrigins.includes(new URL(p.donation_url).origin)){
   fail('CHARITY_RECEIPT','此项目暂无经核验的捐助凭证渠道',409);
  }
  const previous=await one(db,`SELECT id,status,note FROM charity_participations WHERE project_id=$1 AND user_id=$2 AND kind=$3
   AND reference IS NOT DISTINCT FROM $4 AND status IN ('submitted','accepted','verified')`,[v.projectId,uid,v.kind,v.reference]);
  if(previous?.note===v.note)return {id:previous.id,status:previous.status,replayed:true};
  if(previous)fail('CHARITY_REQUEST_PENDING','已有本项目的参与记录，请到我的爱心查看',409);
  const {total}=await one(db,"SELECT count(*)::int AS total FROM charity_participations WHERE user_id=$1 AND created_at>now()-interval '1 day'",[uid]);
  if(total>=10)fail('CHARITY_REQUEST_LIMIT','今日提交次数已达上限，请稍后再试',429);
  const issuerOrigin=v.kind==='donation'?new URL(p.partner_url).origin:null;
  const item=await one(db,'INSERT INTO charity_participations(project_id,user_id,kind,reference,note,issuer_origin) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,status',
   [v.projectId,uid,v.kind,v.reference,v.note,issuerOrigin]);
  await audit(db,'participation_submitted',item.id,null,{projectId:v.projectId,kind:v.kind});
  return item;
 });
 repo.charityWithdrawParticipation=(uid,id,revision)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  const item=await one(db,`UPDATE charity_participations SET status='withdrawn',revision=revision+1,updated_at=now()
   WHERE id=$1 AND user_id=$2 AND revision=$3 AND status IN ('submitted','accepted') RETURNING id,project_id,kind`,[id,uid,revision]);
  if(!item)fail('CHARITY_REVIEW_CHANGED','找不到可撤回的本人记录，请刷新后再操作',409);
  await audit(db,'participation_withdrawn',id,null,{projectId:item.project_id,kind:item.kind});
  return {id:item.id};
 });
 repo.charityReviewParticipation=(id,v,adminId)=>transaction(pool,async db=>{
  const uid=await lockOwner(db,'charity_participations',id);
  const current=await one(db,'SELECT * FROM charity_participations WHERE id=$1 FOR UPDATE',[id]);
  const transitions=current.kind==='donation'?{submitted:['verified','rejected']}:{submitted:['accepted','rejected'],accepted:['verified','rejected']};
  if(current.revision!==v.revision||!transitions[current.status]?.includes(v.status))fail('CHARITY_REVIEW_CHANGED','参与记录已变化，请刷新后处理',409);
  if(v.status==='verified'&&(current.kind==='donation'?v.amountCents===null:v.minutes===null))fail('CHARITY_PARTICIPATION','请填写对应的核验结果');
  const item=await one(db,`UPDATE charity_participations SET status=$2,response=$3,amount_cents=$4,minutes=$5,occurred_on=$6,revision=revision+1,updated_at=now()
   WHERE id=$1 RETURNING id,status`,[id,v.status,v.response,v.amountCents,v.minutes,v.occurredOn]).catch(error=>{
    if(error.code==='23505')fail('CHARITY_RECEIPT','该机构凭证已核验，请复核后处理',409);
    throw error;
   });
  const receiptDigest=v.status==='verified'&&current.kind==='donation'?
   createHash('sha256').update(JSON.stringify([current.issuer_origin,current.reference])).digest('hex'):null;
  await audit(db,v.status==='verified'?current.kind+'_verified':'participation_reviewed',id,adminId,
   {projectId:current.project_id,kind:current.kind,from:current.status,to:v.status,...(v.minutes?{minutes:v.minutes}:{}),...(receiptDigest?{receiptDigest}:{})}).catch(error=>{
    if(error.code==='23505')fail('CHARITY_RECEIPT','该机构凭证已核验，请复核后处理',409);
    throw error;
   });
  await notify(db,uid,id,'公益参与记录有新进展',current.kind==='volunteer'?'charity-volunteer':'charity-donation');
  return item;
 });
 repo.charityAuditReport=(projectId,offset)=>transaction(pool,async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const subject=projectId?await project(db,projectId):null;
  const scope=[projectId];
  const projects=await one(db,`SELECT count(*)::int AS total,
    count(*) FILTER(WHERE status='open')::int AS open,
    count(*) FILTER(WHERE status='closed')::int AS closed,
    count(*) FILTER(WHERE donation_url IS NOT NULL AND status='open')::int AS "withDonationLink"
   FROM charity_projects WHERE ($1::uuid IS NULL OR id=$1)`,scope);
  const ledger=await one(db,`SELECT count(*)::int AS entries,
    coalesce(sum(amount_cents) FILTER(WHERE kind='receipt'),0)::text AS "receiptCents",
    coalesce(sum(amount_cents) FILTER(WHERE kind='expense'),0)::text AS "expenseCents",
    coalesce(sum(amount_cents) FILTER(WHERE kind='refund'),0)::text AS "refundCents",
    (${reserved})::text AS "reservedCents",(${available})::text AS "balanceCents",
    count(*) FILTER(WHERE kind='expense' AND purpose_code IS NULL)::int AS "unclassifiedExpenses"
   FROM charity_ledger WHERE ($1::uuid IS NULL OR project_id=$1)`,scope);
  const voteCounts=await rows(db,`SELECT review_state AS state,count(*)::int AS total
   FROM charity_votes WHERE ($1::uuid IS NULL OR project_id=$1) GROUP BY review_state`,scope);
  const requests=await rows(db,`SELECT kind,status,count(*)::int AS total
   FROM charity_requests WHERE ($1::uuid IS NULL OR project_id=$1 OR related_project_id=$1) GROUP BY kind,status ORDER BY kind,status`,scope);
  const events=await rows(db,`SELECT a.id::text,a.operation,a.record_id AS "recordId",a.admin_id AS "adminId",a.created_at AS "createdAt",
    jsonb_strip_nulls(jsonb_build_object('projectId',a.detail->'projectId','reference',a.detail->'reference',
     'purposeCode',a.detail->'purposeCode','kind',a.detail->'kind','from',a.detail->'from','to',a.detail->'to',
     'signal',a.detail->'signal','note',a.detail->'note','verificationReference',a.detail->'verificationReference',
     'created',a.detail->'created','duplicates',a.detail->'duplicates')) AS detail
   FROM charity_audit a
   WHERE ($1::uuid IS NULL OR a.record_id=$1 OR a.detail->>'projectId'=$1::uuid::text
     OR EXISTS (SELECT 1 FROM charity_requests r WHERE r.id=a.record_id AND r.project_id=$1))
   ORDER BY a.id DESC LIMIT 21 OFFSET $2`,[projectId,offset]);
  const {generatedAt}=await one(db,'SELECT now() AS "generatedAt"');
  return {project:subject?{id:subject.id,title:subject.title,partner:subject.partner,status:subject.status}:null,
   generatedAt,projects,ledger,votes:Object.fromEntries(voteCounts.map(row=>[row.state,row.total])),requests,events};
 });
}
module.exports={attachCharity};
