'use strict';
const {transaction}=require('./points-repository');
const {activeAccount}=require('./account-lifecycle');
const {fail}=require('./charity-policy');
const reserved=`coalesce(sum(CASE WHEN kind='commitment' THEN amount_cents
 WHEN related_reference IS NOT NULL THEN -amount_cents ELSE 0 END),0)`;
const available=`coalesce(sum(CASE WHEN kind IN ('receipt','release') THEN amount_cents
 WHEN kind IN ('commitment','refund') OR kind='expense' AND related_reference IS NULL THEN -amount_cents ELSE 0 END),0)`;

const projects=`p.id,p.title,p.purpose,p.partner,p.source,p.partner_url AS "partnerUrl",
 CASE WHEN p.status='open' THEN p.donation_url END AS "donationUrl",p.aid_region AS "aidRegion",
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
const ballotFields=`id,choice,review_state AS "reviewState",review_revision AS "revision",created_at AS "createdAt"`;
const ledgerFields=`id,kind,amount_cents::text AS "amountCents",reference,related_reference AS "relatedReference",purpose_code AS "purposeCode",description,evidence_url AS "evidenceUrl",
 to_char(occurred_on,'YYYY-MM-DD') AS "occurredOn"`;
const projectFilters=new Map([
 ['donate',"WHERE p.status='open' AND p.donation_url IS NOT NULL AND ($5::text[] IS NULL OR 'https://'||split_part(p.donation_url,'/',3)=ANY($5::text[])) "],
 ['vote',"WHERE (p.status='open' OR EXISTS (SELECT 1 FROM charity_votes WHERE project_id=p.id)) "],
 ['aid',"WHERE p.status='open' AND p.aid_region IS NOT NULL "]
]);
const rows=async(db,sql,args)=> (await db.query(sql,args)).rows;
const one=async(db,sql,args)=> (await rows(db,sql,args))[0];
const audit=(db,operation,id,adminId=null,detail={})=>
 db.query('INSERT INTO charity_audit(operation,record_id,admin_id,detail) VALUES($1,$2,$3,$4)',[operation,id,adminId,detail]);
async function project(db,id,lock=''){
 const value=await one(db,'SELECT * FROM charity_projects WHERE id=$1'+lock,[id]);
 if(!value)fail('CHARITY_PROJECT','公益项目不存在',404);
 return value;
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
 repo.charityProjects=(offset,section,approvedOrigins=null,{status=null,keyword='',category=null}={})=>rows(pool,
  'SELECT '+projects+' FROM charity_projects p '+(projectFilters.get(section)||'WHERE true ')+
  "AND ($2::text IS NULL OR p.status=$2) AND ($4::text IS NULL OR p.category_code=$4) AND ($3::text='' OR strpos(lower(p.title||' '||p.partner||' '||p.purpose),lower($3))>0) "+
  'ORDER BY '+(section==='vote'?'"voteOpen" DESC,':section==='projects'?"(p.status='open') DESC,":'')+
  'p.created_at DESC,p.id DESC LIMIT 21 OFFSET $1',section==='donate'?[offset,status,keyword,category,approvedOrigins]:[offset,status,keyword,category]);
 repo.charityOverview=()=>one(pool,`SELECT
  (SELECT count(*)::text FROM charity_projects) AS "projectCount",
  greatest(coalesce(sum(CASE WHEN kind='receipt' THEN amount_cents ELSE -amount_cents END),0),0)::text AS "netReceiptCents"
  FROM charity_ledger WHERE kind IN ('receipt','refund')`,[]);
 repo.charityLedger=(offset,projectId,kind,days=null)=>transaction(pool,async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const selected=projectId?await project(db,projectId):null;
  const totals=await one(db,`SELECT
   coalesce(sum(amount_cents) FILTER(WHERE kind='receipt'),0)::text AS "receiptCents",
   coalesce(sum(amount_cents) FILTER(WHERE kind='expense'),0)::text AS "expenseCents",
   coalesce(sum(amount_cents) FILTER(WHERE kind='refund'),0)::text AS "refundCents",
   (`+reserved+`)::text AS "reservedCents", (`+available+`)::text AS "balanceCents"
   FROM charity_ledger WHERE ($1::uuid IS NULL OR project_id=$1)`,[projectId]);
  const metadata=await one(db,`SELECT
   ((`+available+`)+(`+reserved+`))::text AS "currentBalanceCents",
   to_char(min(occurred_on),'YYYY-MM-DD') AS "firstDate",to_char(max(occurred_on),'YYYY-MM-DD') AS "lastDate",
   to_char(max(created_at) AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD') AS "lastPublishedOn"
   FROM charity_ledger WHERE ($1::uuid IS NULL OR project_id=$1)`,[projectId]);
  const items=await rows(db,`SELECT `+ledgerFields+`,project_id AS "projectId",
    (SELECT title FROM charity_projects WHERE id=project_id) AS "projectTitle"
   FROM charity_ledger WHERE ($1::uuid IS NULL OR project_id=$1) AND ($2::text IS NULL OR kind=$2)
    AND ($4::int IS NULL OR occurred_on >= (now() AT TIME ZONE 'Asia/Shanghai')::date-($4-1))
   ORDER BY occurred_on DESC,id DESC LIMIT 21 OFFSET $3`,[projectId,kind,offset,days]);
  return {totals,metadata:{...metadata,partner:selected?.partner||null,projectTitle:selected?.title||null,partnerUrl:selected?.partner_url||null},items};
 });
 repo.charityFollow=(projectId,uid,followed)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  await project(db,projectId,' FOR SHARE');
  if(followed)await db.query('INSERT INTO charity_follows(user_id,project_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[uid,projectId]);
  else await db.query('DELETE FROM charity_follows WHERE user_id=$1 AND project_id=$2',[uid,projectId]);
  return {followed};
 });
 repo.charityFollows=(uid,offset)=>rows(pool,'SELECT '+projects+' FROM charity_projects p JOIN charity_follows f ON f.project_id=p.id WHERE f.user_id=$1 ORDER BY f.created_at DESC,p.id DESC LIMIT 21 OFFSET $2',[uid,offset]);
 repo.charitySummary=uid=>one(pool,`SELECT
  (SELECT count(*)::int FROM charity_requests WHERE user_id=$1) AS requests,
  (SELECT count(*)::int FROM charity_votes WHERE user_id=$1) AS votes,
  (SELECT count(*)::int FROM charity_follows WHERE user_id=$1) AS follows,
  (SELECT count(*)::int FROM charity_requests WHERE user_id=$1 AND kind='aid') AS "aidRequests",
  (SELECT count(*)::int FROM (
   SELECT project_id FROM charity_votes WHERE user_id=$1
   UNION SELECT coalesce(project_id,related_project_id) FROM charity_requests WHERE user_id=$1 AND coalesce(project_id,related_project_id) IS NOT NULL
  ) participated) AS projects`,[uid]);
 repo.charityDetails=async(id,offset)=>{
  const record=await one(pool,`SELECT ${projects},(
   SELECT coalesce(json_agg(flow ORDER BY flow."occurredOn" DESC,flow.id DESC),'[]')
   FROM (SELECT ${ledgerFields} FROM charity_ledger WHERE project_id=p.id
     ORDER BY occurred_on DESC,id DESC LIMIT 21 OFFSET $2) flow
  ) AS ledger,(
   SELECT coalesce(json_agg(groups ORDER BY groups."purposeCode"),'[]')
   FROM (SELECT purpose_code AS "purposeCode",sum(amount_cents)::text AS "amountCents"
     FROM charity_ledger WHERE project_id=p.id AND kind='expense' GROUP BY purpose_code) groups
  ) AS "expensePurposes" FROM charity_projects p WHERE p.id=$1`,[id,offset]);
  if(!record)fail('CHARITY_PROJECT','公益项目不存在',404);
  const {ledger,...item}=record;
  return {item,ledger};
 };
 repo.charityCreate=(v,adminId)=>transaction(pool,async db=>{
  const item=await one(db,`INSERT INTO charity_projects(title,purpose,partner,source,partner_url,donation_url,aid_region,cover_url,goal_cents,category_code)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (partner_url,title) DO NOTHING RETURNING id`,
   [v.title,v.purpose,v.partner,v.source,v.partnerUrl,v.donationUrl,v.aidRegion,v.coverUrl,v.goalCents,v.categoryCode]);
  if(!item){
   const old=await one(db,'SELECT * FROM charity_projects WHERE partner_url=$1 AND title=$2',[v.partnerUrl,v.title]);
   if(old?.purpose===v.purpose&&old.partner===v.partner&&old.source===v.source&&old.donation_url===v.donationUrl&&old.aid_region===v.aidRegion&&old.cover_url===v.coverUrl&&String(old.goal_cents)===String(v.goalCents)&&old.category_code===v.categoryCode)
    return {id:old.id};
   fail('CHARITY_PROJECT_EXISTS','同一机构公示地址已存在同名项目，请核对原记录',409);
  }
  await audit(db,'project_opened',item.id,adminId,{partnerUrl:v.partnerUrl});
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
 repo.charityAppend=(id,v,adminId)=>transaction(pool,async db=>{
  const record=await project(db,id,' FOR UPDATE');
  requirePartnerSource(record,v.evidenceUrl);
  const purposeCode=v.purposeCode??null;
  const existing=await one(db,'SELECT '+ledgerFields+' FROM charity_ledger WHERE project_id=$1 AND reference=$2',[id,v.reference]);
  if(existing){
   if(existing.kind===v.kind&&existing.amountCents===String(v.amountCents)&&existing.description===v.description&&existing.relatedReference===v.relatedReference&&
      existing.purposeCode===purposeCode&&existing.evidenceUrl===v.evidenceUrl&&existing.occurredOn===v.occurredOn)return existing;
   fail('CHARITY_LEDGER_CONFLICT','该公开凭证编号已登记，请核对原流水',409);
  }
  ensureOpen(record);
  if(v.relatedReference){
   const original=await one(db,'SELECT '+ledgerFields+" FROM charity_ledger WHERE project_id=$1 AND reference=$2 AND kind='commitment'",[id,v.relatedReference]);
   if(!original||original.occurredOn>v.occurredOn)fail('CHARITY_COMMITMENT','未找到有效的原承诺，或流水日期早于承诺',409);
   const {settled}=await one(db,'SELECT coalesce(sum(amount_cents),0)::text AS settled FROM charity_ledger WHERE project_id=$1 AND related_reference=$2',[id,v.relatedReference]);
   if(BigInt(original.amountCents)-BigInt(settled)<BigInt(v.amountCents))fail('CHARITY_COMMITMENT','金额超过该承诺的剩余待拨付款',409);
  }else if(['expense','commitment','refund'].includes(v.kind)){
   const {balance}=await one(db,'SELECT ('+available+')::text AS balance FROM charity_ledger WHERE project_id=$1',[id]);
   if(BigInt(balance)<BigInt(v.amountCents))fail('CHARITY_BALANCE','金额不得超过公示的未承诺余额',409);
  }
  const item=await one(db,`INSERT INTO charity_ledger(project_id,kind,amount_cents,reference,related_reference,purpose_code,description,evidence_url,occurred_on)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING `+ledgerFields,
   [id,v.kind,v.amountCents,v.reference,v.relatedReference,purposeCode,v.description,v.evidenceUrl,v.occurredOn]);
  await audit(db,'ledger_appended',item.id,adminId,{projectId:id,reference:v.reference,purposeCode});
  return item;
 });
 repo.charityVote=(id,uid,choice)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  const record=await project(db,id,' FOR NO KEY UPDATE');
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
 repo.charityRequests=(uid,offset,scope='all')=>rows(pool,'SELECT '+requestFields+`,(SELECT title FROM charity_projects WHERE id=coalesce(charity_requests.project_id,charity_requests.related_project_id)) AS "projectTitle"
  FROM charity_requests WHERE user_id=$1 AND ($3='all' OR $3='collection' AND kind IN ('aid','proposal') OR $3='supplies' AND kind='aid' AND details->>'aidMethod'='supplies')
  ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET $2`,[uid,offset,scope]);
 repo.charityOwnVotes=(uid,offset)=>rows(pool,`SELECT v.id,v.choice,v.project_id AS "projectId",p.title AS "projectTitle",
  v.review_state AS "reviewState",v.created_at AS "createdAt"
  FROM charity_votes v JOIN charity_projects p ON p.id=v.project_id
  WHERE v.user_id=$1 ORDER BY v.created_at DESC,v.id DESC LIMIT 21 OFFSET $2`,[uid,offset]);
 repo.charityApplied=async(id,uid)=>{
  const ballot=await one(pool,'SELECT choice,review_state FROM charity_votes WHERE project_id=$1 AND user_id=$2',[id,uid]);
  return {vote:ballot?.choice||'',voteReviewState:ballot?.review_state||'',
   followed:!!await one(pool,'SELECT 1 FROM charity_follows WHERE project_id=$1 AND user_id=$2',[id,uid]),
   pending:await rows(pool,"SELECT kind FROM charity_requests WHERE project_id=$1 AND user_id=$2 AND status IN ('submitted','referred')",[id,uid])};
 };
 repo.charityRequest=(id,uid,v)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  const record=id?await project(db,id,' FOR SHARE'):null;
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
 repo.charityPropose=(uid,v)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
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
 repo.charityQueue=offset=>rows(pool,'SELECT '+requestFields+`,(SELECT title FROM charity_projects WHERE id=coalesce(charity_requests.project_id,charity_requests.related_project_id)) AS "projectTitle"
  FROM charity_requests ORDER BY (status IN ('submitted','referred')) DESC,created_at DESC,id DESC LIMIT 21 OFFSET $1`,[offset]);
 repo.charityReview=(id,v,adminId)=>transaction(pool,async db=>{
  const current=await one(db,'SELECT project_id,related_project_id,kind,status,revision FROM charity_requests WHERE id=$1 FOR UPDATE',[id]);
  if(!current)fail('CHARITY_REQUEST','记录不存在',404);
  const submitted={aid:['referred','closed'],oversight:['answered'],proposal:['accepted','rejected']};
  const canLink=current.kind==='proposal'&&current.status==='accepted'&&!current.related_project_id&&v.relatedProjectId;
  const next=current.status==='submitted'?submitted[current.kind]:current.status==='referred'?['closed']:canLink?['accepted']:[];
  if(current.revision!==v.revision||!next.includes(v.status))fail('CHARITY_REVIEW_CHANGED','申请已更新或处理状态无效',409);
  if(v.relatedProjectId)await project(db,v.relatedProjectId,' FOR SHARE');
  if(v.matchedProjectId){
   if(current.kind!=='aid'||current.project_id)fail('CHARITY_PROJECT','此申请已有受理项目或无法匹配',409);
   const matched=await project(db,v.matchedProjectId,' FOR SHARE');
   if(matched.status!=='open'||!matched.aid_region)fail('CHARITY_AID_UNAVAILABLE','所选项目当前不受理援助',409);
  }
  const item=await one(db,`UPDATE charity_requests SET status=$2,response=$3,related_project_id=$4,project_id=coalesce(project_id,$5),revision=revision+1,updated_at=now()
   WHERE id=$1 RETURNING `+requestFields,[id,v.status,v.response,v.relatedProjectId||null,v.matchedProjectId||null]).catch(error=>{
    if(error.code==='23505')fail('CHARITY_REQUEST_PENDING','该申请人在此项目已有待处理申请',409);throw error;
   });
  await audit(db,'request_reviewed',id,adminId,{projectId:item.projectId||v.relatedProjectId,kind:current.kind,from:current.status,to:v.status});
  return item;
 });
 repo.charityWithdraw=(id,uid)=>transaction(pool,async db=>{
  await activeAccount(db,uid);
  const item=await one(db,`UPDATE charity_requests SET status='withdrawn',revision=revision+1,updated_at=now()
   WHERE id=$1 AND user_id=$2 AND status='submitted' RETURNING id,project_id,kind`,[id,uid]);
  if(!item)fail('CHARITY_WITHDRAW','未找到可撤回的本人记录',404);
  await audit(db,'request_withdrawn',id,null,{projectId:item.project_id,kind:item.kind});
  return {id:item.id};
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
     'signal',a.detail->'signal','note',a.detail->'note')) AS detail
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
