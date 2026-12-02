'use strict';
const {ApiError,text,uuid}=require('./rules');
const {literalSearchPattern}=require('./search-pattern');
const {redact}=require('./trust-policy');
const {transaction}=require('./points-repository');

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
  const {rows:timeline}=await c.query(`SELECT action,created_at AS "createdAt" FROM admin_audit_events
   WHERE target_type='merchant' AND target_id=$1 AND action=ANY($2::text[])
   ORDER BY created_at DESC,id DESC LIMIT 30`,[id,timelineActions]);
  await c.query("INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES('merchant_application_read','merchant',$1,$2,$3)",
   [id,verifier?'qualification':'operations',session.accountId||null]);
  return {...safe(record),reply:record.status==='approved'?'':redact(reviewerNote||''),timeline};
 });
}
module.exports={attach,filters,reviewVersion};
