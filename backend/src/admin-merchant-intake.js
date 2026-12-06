'use strict';
const {ApiError,text,uuid}=require('./rules');
const {literalSearchPattern}=require('./search-pattern');
const {redact}=require('./trust-policy');
const {transaction}=require('./points-repository');
const {pack}=require('./cursor-page');

const states=['pending','in_review','needs_documents','approved','rejected'];
const timelineActions=[...states,'merchant_offline_evidence_recorded','merchant_approved',
 'merchant_qualification_renewed','merchant_qualification_revoked','merchant_qualification_reinstated'];
const summary=`a.id,a.name,a.category,a.district,a.status,a.created_at AS "createdAt",
 a.updated_at AS "updatedAt",a.updated_at::text AS version,a.created_at::text AS "_cursorTime"`;

function filters(url){
 const q=text(url.searchParams.get('q')||'',80),status=url.searchParams.get('status')||'';
 if(status&&!states.includes(status))throw new ApiError(400,'INVALID_STATUS','商家申请状态无效');
 return {q,status};
}
function reviewVersion(value){
 if(value===undefined)return null;
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/.test(value)||!Number.isFinite(Date.parse(value)))
  throw new ApiError(400,'INVALID_VERSION','记录版本无效，请重新读取');
 return value;
}
function safe(row){
 return {...row,name:redact(row.name),category:redact(row.category),district:redact(row.district)};
}
function attach(repo,pool){
 repo.adminMerchantApplications=async({q,status},{before,size})=>{
  const id=uuid(q)?q:null;
  const {rows}=await pool.query(`SELECT ${summary} FROM merchant_applications a
   WHERE NOT a.is_test AND ($1='' OR a.status=$1)
    AND CASE WHEN $2::uuid IS NOT NULL THEN a.id=$2 ELSE a.name ILIKE $3 END
    AND ($4::timestamptz IS NULL OR (a.created_at,a.id)<($4,$5::uuid))
   ORDER BY a.created_at DESC,a.id DESC LIMIT $6`,[status,id,literalSearchPattern(q),before?.t||null,before?.id||null,size+1]);
  return rows.map(safe);
 };
 repo.adminMerchantApplication=(id,session)=>transaction(pool,async c=>{
  const verifier=session.permissions.includes('qualification');
  const result=await c.query(`SELECT ${summary},a.reviewer_note AS "reviewerNote",
   a.current_offline_evidence_id IS NOT NULL AS "evidenceRecorded",
   m.id AS "merchantId"
   ${verifier?`,a.registration_code AS "registrationCode",a.license_holder AS "licenseHolder",
    a.evidence_reference AS "evidenceReference",a.license_file_id AS "licenseFileId",
    a.current_offline_evidence_id AS "offlineEvidenceId",a.qualification_revoked_at AS "revokedAt",
    e.valid_until AS "validUntil",coalesce(m.status='active',false) AS "merchantActive"`:''}
   FROM merchant_applications a LEFT JOIN verified_merchants m ON m.application_id=a.id
   LEFT JOIN merchant_offline_evidence e ON e.id=a.current_offline_evidence_id AND e.application_id=a.id
   WHERE a.id=$1 AND NOT a.is_test`,[id]);
  if(!result.rows.length)return null;
  const {_cursorTime,reviewerNote,...record}=result.rows[0];
  const {rows:timeline}=await c.query(`SELECT e.action,e.created_at AS "createdAt",a.display_name AS actor
   FROM admin_audit_events e LEFT JOIN admin_accounts a ON a.id=e.admin_account_id
   WHERE e.target_type='merchant' AND e.target_id=$1 AND e.action=ANY($2::text[])
   ORDER BY e.created_at DESC,e.id DESC LIMIT 30`,[id,timelineActions]);
  await c.query("INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES('merchant_application_read','merchant',$1,$2,$3)",
   [id,verifier?'qualification':'operations',session.accountId||null]);
  return {...safe(record),reply:record.status==='approved'?'':redact(reviewerNote||''),timeline};
 });
 repo.adminMerchantReceipts=async(id,opts)=>{
  const {rows:[application]}=await pool.query('SELECT user_id FROM merchant_applications WHERE id=$1 AND NOT is_test',[id]);
  if(!application)return null;
  const {rows}=await pool.query(`SELECT id,created_at AS "createdAt",created_at::text AS "_cursorTime",read_at AS "readAt",
   CASE WHEN title='商家申请动态' THEN CASE body
    WHEN '入驻审核通过' THEN '入驻审核通过'
    WHEN '已收到资料，等待核验' THEN '申请进入人工核验'
    WHEN '请补充核验资料' THEN '请补充核验资料'
    WHEN '审核未通过，请查看原因' THEN '入驻审核未通过'
    WHEN '信息已更新，请查看详情' THEN '入驻申请已登记'
    ELSE '商家申请动态' END ELSE title END AS title
   FROM user_notifications WHERE target_kind='merchant' AND target_id=$1 AND user_id=$2
    AND ($3::timestamptz IS NULL OR (created_at,id)<($3,$4::uuid))
   ORDER BY created_at DESC,id DESC LIMIT $5`,
   [id,application.user_id,opts.before?.t||null,opts.before?.id||null,opts.size+1]);
  return pack(rows.map(row=>({...row,title:redact(row.title)})),opts);
 };
}
module.exports={attach,filters,reviewVersion};
