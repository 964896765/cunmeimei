'use strict';
const {ApiError,uuid}=require('./rules');
const {redact}=require('./trust-policy');
const {transaction}=require('./points-repository');

const sources={
 content:{table:'content_reports',target:'r.target_id',kind:'r.target_type',reason:'r.reason',description:'r.description',reply:'r.reviewer_note',reviewed:'r.reviewed_at',revision:'NULL::integer'},
 industry:{table:'industry_reports',target:'r.entry_id',kind:"'industry'::text",description:'r.reason',reply:'r.response',reviewed:'r.reviewed_at',revision:'r.revision'},
 home:{table:'home_content_reports',target:'r.content_id',kind:"'home'::text",description:'r.reason',reply:'r.response',reviewed:"CASE WHEN r.status<>'pending' THEN r.updated_at END",revision:'r.revision'},
 memorial:{table:'memorial_reports',target:'r.hall_id',kind:'r.kind',description:'r.reason',reply:'r.response',reviewed:'r.reviewed_at',revision:'r.revision'}
};
const normalizeStatus=value=>({removed:'handled',resolved:'handled',dismissed:'dismissed',rejected:'dismissed'})[value]||'pending';
const publicTarget=(source,kind)=>source!=='content'||['publication','service'].includes(kind);
const invalid=()=>new ApiError(400,'INVALID_REPORT_FILTER','举报筛选或编号无效');
function filters(url){
 const source=url.searchParams.get('source')||'',status=url.searchParams.get('status')||'',q=(url.searchParams.get('q')||'').trim();
 if(source&&!Object.hasOwn(sources,source)||!['','pending','handled','dismissed'].includes(status)||q&&!uuid(q))throw invalid();
 return {source,status,q:q.toLowerCase()};
}
function project(row){
 const {targetId,description,reply,...fields}=row;
 return {...fields,status:normalizeStatus(row.status),
  targetId:publicTarget(row.source,row.kind)?targetId:null,
  ...(description!==undefined?{description}:{}),...(reply!==undefined?{reply:redact(reply||'')}:{})};
}
function memoryRecord(item,showDescription){
 return project({source:'content',id:item.id,kind:item.targetType,targetId:item.targetId,status:item.status,reason:item.reason,
  description:showDescription?item.description:undefined,reply:item.reviewerNote,createdAt:item.createdAt,reviewedAt:item.reviewedAt||null});
}
function select(source,details=false,description=false){
 const config=sources[source];
 return `SELECT '${source}'::text AS source,r.id,${config.kind} AS kind,${config.target} AS "targetId",r.status,
  ${config.reason||"''::text"} AS reason,r.created_at AS "createdAt",r.created_at::text AS "_cursorTime",${config.reviewed} AS "reviewedAt"
  ${details?', '+config.reply+' AS reply, '+config.revision+' AS revision':''}
  ${description?', '+config.description+' AS description':''}
  FROM ${config.table} r`;
}
function chosen(source){return source?[source]:Object.keys(sources);}
function attach(repo,pool){
 repo.reportRecords=async(uid,{source,status,q},{before,size})=>{
  const union=chosen(source).map(name=>select(name)+` WHERE ($1::uuid IS NULL OR r.user_id=$1) AND ($2::uuid IS NULL OR r.id=$2)
   AND ($3::timestamptz IS NULL OR (r.created_at,r.id)<($3,$4::uuid))`).join(' UNION ALL ');
  const {rows}=await pool.query(`SELECT * FROM (${union}) receipts
   WHERE ($5='' OR CASE status WHEN 'removed' THEN 'handled' WHEN 'resolved' THEN 'handled'
    WHEN 'dismissed' THEN 'dismissed' WHEN 'rejected' THEN 'dismissed' ELSE 'pending' END=$5)
   ORDER BY "createdAt" DESC,id DESC LIMIT $6`,[uid,q||null,before?.t||null,before?.id||null,status,size+1]);
  return rows.map(project);
 };
 repo.reportRecord=async(id,uid,source,session)=>{
  async function read(client){
   const union=chosen(source).map(name=>select(name,true,!!uid||session?.permissions.includes('evidence'))+
    ' WHERE r.id=$1 AND ($2::uuid IS NULL OR r.user_id=$2)').join(' UNION ALL ');
   const {rows:[row]}=await client.query(union,[id,uid]);
   if(!row)return null;
   if(session)await client.query("INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES('report_record_read','report',$1,$2,$3)",[id,row.source,session.accountId||null]);
   const {_cursorTime,...fields}=row;
   return project(fields);
  }
  return session?transaction(pool,read):read(pool);
 };
}
const notify=(db,uid,id)=>db.query("INSERT INTO user_notifications(user_id,title,body,target_kind,target_id) VALUES($1,'举报处理结果','可查看这条举报的处理答复。','report-record',$2)",[uid,id]);
module.exports={attach,filters,memoryRecord,notify};
