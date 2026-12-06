'use strict';
const page=require('./cursor-page'),{ApiError}=require('./rules');
const {literalSearchPattern}=require('./search-pattern');
const {redact}=require('./trust-policy');
const queries={
 users:`SELECT u.created_at::text AS "_cursorTime",u.id,u.display_name AS name,u.status,u.created_at AS "createdAt",'unavailable' AS "identityStatus",EXISTS(SELECT 1 FROM app_identities i WHERE i.user_id=u.id AND i.provider='wechat_miniapp') AS "wechatLinked",ph.verified_until>now() AS "phoneVerified",t.revision,ph.masked_number AS "maskedPhone",t.risk_level AS "riskLevel",t.risk_until AS "riskUntil",t.restrict_publish AS "restrictPublish",t.restrict_contact AS "restrictContact" FROM app_users u LEFT JOIN account_trust t ON t.user_id=u.id LEFT JOIN verified_phones ph ON ph.user_id=u.id`,
 qualifications:`SELECT created_at::text AS "_cursorTime",id,user_id AS "userId",scope,status,revision,valid_until AS "validUntil" FROM qualification_checks`,
 risks:`SELECT created_at::text AS "_cursorTime",id,user_id AS "userId",target_type AS "targetType",target_id AS "targetId",signals,status FROM risk_cases WHERE status='pending'`,
 appeals:`SELECT created_at::text AS "_cursorTime",id,user_id AS "userId",reason,status,revision FROM trust_appeals WHERE status='pending'`,
 audit:`SELECT created_at::text AS "_cursorTime",id,user_id AS "userId",action,actor_role AS "actorRole",reason,created_at AS "createdAt" FROM trust_actions`
};
const appealRecords=`SELECT r.id,r.status,r.reason,r.response,r.revision,r.review_effect AS effect,r.action_id AS "actionId",
 original.action AS "originalAction",original.reason AS "originalReason",original.created_at AS "originalAt",
 r.created_at AS "createdAt",r.created_at::text AS "_cursorTime",review.created_at AS "reviewedAt",admin.display_name AS reviewer
 FROM trust_appeals r JOIN trust_actions original ON original.id=r.action_id AND original.user_id=r.user_id
 LEFT JOIN trust_actions review ON review.id=r.review_action_id
 LEFT JOIN admin_accounts admin ON admin.id=review.admin_account_id`;
const safeAppeal=item=>({...item,reason:redact(item.reason),response:redact(item.response),originalReason:redact(item.originalReason)});
function attachTrustPagination(repo,pool){repo.trustPages=async(opts,section)=>{
 if(section&&!Object.hasOwn(queries,section))throw new ApiError(400,'INVALID_SECTION','未知管理列表');
 const dashboard=Object.fromEntries(Object.keys(queries).map(k=>[k,[]]));dashboard.pagination={};
 await Promise.all((section?[section]:Object.keys(queries)).map(async name=>{
  const ascending=['risks','appeals'].includes(name),op=ascending?'>':'<',direction=ascending?'ASC':'DESC';
  const params=[opts.before?.t||null,opts.before?.id||null,opts.size+1];
  const users=name==='users';
  if(users)params.push(opts.query||'',literalSearchPattern(opts.query||''),opts.status||'',opts.phone||'');
  const filters=users?"AND ($4='' OR id::text=$4 OR name ILIKE $5) AND ($6='' OR status=$6) AND ($7='' OR coalesce(\"phoneVerified\",false)=($7='verified'))":'';
  const rows=(await pool.query(`SELECT * FROM (${queries[name]}) records
   WHERE ($1::timestamptz IS NULL OR ("_cursorTime"::timestamptz,id)${op}($1::timestamptz,$2::uuid))
   ${filters} ORDER BY "_cursorTime"::timestamptz ${direction},id ${direction} LIMIT $3`,params)).rows;
  const result=page.pack(rows,opts);
  dashboard[name]=users?result.items.map(item=>({...item,name:redact(item.name)})):result.items;
  dashboard.pagination[name]={hasMore:result.hasMore,nextCursor:result.nextCursor};
 }));
 return dashboard;
 };
 repo.adminUserSummary=async(id,operations)=>{
  const {rows:[item]}=await pool.query(`SELECT id,name,status,"createdAt","wechatLinked","phoneVerified","maskedPhone",
    CASE WHEN $2::boolean AND "riskUntil">now() THEN "riskLevel" WHEN $2::boolean THEN 'normal' END AS "riskLevel",
    CASE WHEN $2::boolean THEN "riskUntil" END AS "riskUntil",
    CASE WHEN $2::boolean THEN coalesce("riskUntil">now() AND "restrictPublish",false) END AS "restrictPublish",
    CASE WHEN $2::boolean THEN coalesce("riskUntil">now() AND "restrictContact",false) END AS "restrictContact",
    CASE WHEN $2::boolean THEN revision END AS revision,
    CASE WHEN $2::boolean THEN (SELECT count(*)::int FROM publications p WHERE p.user_id=u.id AND NOT p.is_test) END AS publications,
    (SELECT count(*)::int FROM merchant_applications a WHERE a.user_id=u.id AND NOT a.is_test) AS applications,
    CASE WHEN $2::boolean THEN (SELECT count(*)::int FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id WHERE b.user_id=u.id AND NOT s.is_test) END AS bookings
   FROM (${queries.users}) u WHERE id=$1`,[id,operations]);
  return item?{...item,name:redact(item.name)}:null;
 };
 repo.accountGovernanceHistory=async(uid,view,status,opts)=>{
  const {before,size}=opts;
  if(!(await pool.query('SELECT 1 FROM app_users WHERE id=$1',[uid])).rowCount)
   throw new ApiError(404,'NOT_FOUND','该用户不存在');
  const condition=`($2::timestamptz IS NULL OR (r.created_at,r.id)<($2,$3::uuid))`;
  const base=[uid,before?.t||null,before?.id||null,size+1];
  const {rows}=view==='actions'?await pool.query(`SELECT r.id,r.action,r.reason,r.risk_effect AS effect,r.actor_role AS "actorRole",
   admin.display_name AS actor,r.created_at AS "createdAt",r.created_at::text AS "_cursorTime"
   FROM trust_actions r LEFT JOIN admin_accounts admin ON admin.id=r.admin_account_id
   WHERE r.user_id=$1 AND r.action IN ('risk_normal','risk_suspicious','risk_severe') AND ${condition}
   ORDER BY r.created_at DESC,r.id DESC LIMIT $4`,base):
   await pool.query(`${appealRecords} WHERE r.user_id=$1 AND ($5='' OR r.status=$5) AND ${condition}
    ORDER BY r.created_at DESC,r.id DESC LIMIT $4`,[...base,status]);
  return page.pack(rows.map(view==='appeals'?safeAppeal:item=>({...item,reason:redact(item.reason)})),opts);
 };
 repo.accountAppealDetail=async(uid,id)=>{
  const {rows:[item]}=await pool.query(appealRecords+' WHERE r.user_id=$1 AND r.id=$2',[uid,id]);
  if(!item)throw new ApiError(404,'NOT_FOUND','未找到该用户的申诉记录');
  const {_cursorTime,...detail}=safeAppeal(item);
  return detail;
 };
 return repo;
}
module.exports={attachTrustPagination};
