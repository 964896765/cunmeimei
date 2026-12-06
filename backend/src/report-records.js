'use strict';
const {ApiError,uuid}=require('./rules');
const {redact}=require('./trust-policy');
const {literalSearchPattern}=require('./search-pattern');
const {transaction}=require('./points-repository');

const sources={
 content:{table:'content_reports',target:'r.target_id',kind:'r.target_type',reason:'r.reason',description:'r.description',reply:'r.reviewer_note',reviewed:'r.reviewed_at',revision:'NULL::integer'},
 industry:{table:'industry_reports',target:'r.entry_id',kind:"'industry'::text",description:'r.reason',reply:'r.response',reviewed:'r.reviewed_at',revision:'r.revision'},
 home:{table:'home_content_reports',target:'r.content_id',kind:"'home'::text",description:'r.reason',reply:'r.response',reviewed:"CASE WHEN r.status<>'pending' THEN r.updated_at END",revision:'r.revision'},
 memorial:{table:'memorial_reports',target:'r.hall_id',kind:'r.kind',description:'r.reason',reply:'r.response',reviewed:'r.reviewed_at',revision:'r.revision'}
};
const targetLookup={
 content:{join:`LEFT JOIN publications p ON r.target_type='publication' AND p.id=r.target_id AND NOT p.is_test
  LEFT JOIN service_catalog s ON r.target_type='service' AND s.id=r.target_id AND NOT s.is_test`,
  title:'coalesce(p.title,s.title)',status:'coalesce(p.status,s.status)'},
 industry:{join:'LEFT JOIN publications p ON p.id=r.entry_id AND NOT p.is_test LEFT JOIN industry_entries e ON e.id=p.id',
  title:"e.payload->>'title'",status:'e.status',revision:'e.revision'},
 home:{join:'LEFT JOIN home_content h ON h.id=r.content_id',title:"h.payload->>'title'",status:'h.status'},
 memorial:{join:"LEFT JOIN memorial_halls m ON m.id=r.hall_id AND m.status<>'deleted'",
  title:"m.payload->>'name'",status:'m.status',revision:'m.revision'}
};
const normalizeStatus=value=>({removed:'handled',resolved:'handled',dismissed:'dismissed',rejected:'dismissed'})[value]||'pending';
const publicTarget=(source,kind)=>source!=='content'||['publication','service'].includes(kind);
const invalid=()=>new ApiError(400,'INVALID_REPORT_FILTER','举报筛选或编号无效');
function filters(url,administrator=false){
 const source=url.searchParams.get('source')||'',status=url.searchParams.get('status')||'',q=(url.searchParams.get('q')||'').trim();
 if(source&&!Object.hasOwn(sources,source)||!['','pending','handled','dismissed'].includes(status)
  ||q.length>80||q&&!administrator&&!uuid(q))throw invalid();
 return {source,status,q:uuid(q)?q.toLowerCase():q};
}
function project(row){
 const {targetId,targetTitle,targetStatus,targetRevision,reportedTitle,description,reply,...fields}=row;
 return {...fields,status:normalizeStatus(row.status),
  targetId:publicTarget(row.source,row.kind)?targetId:null,
  ...(targetTitle?{targetTitle:redact(targetTitle),targetStatus}:{}),
  ...(reportedTitle?{reportedTitle:redact(reportedTitle)}:{}),
  ...(Number.isInteger(targetRevision)?{targetRevision}:{}),
  ...(description!==undefined?{description}:{}),...(reply!==undefined?{reply:redact(reply||'')}:{})};
}
function memoryRecord(item,showDescription){
 return project({source:'content',id:item.id,kind:item.targetType,targetId:item.targetId,status:item.status,reason:item.reason,
  description:showDescription?item.description:undefined,reply:item.reviewerNote,createdAt:item.createdAt,reviewedAt:item.reviewedAt||null});
}
function select(source,details=false,description=false,administrator=false){
 const config=sources[source],target=administrator&&targetLookup[source];
 return `SELECT '${source}'::text AS source,r.id,${config.kind} AS kind,${config.target} AS "targetId",r.status,
  ${config.reason||"''::text"} AS reason,r.created_at AS "createdAt",r.created_at::text AS "_cursorTime",${config.reviewed} AS "reviewedAt"
  ${details?', '+config.reply+' AS reply, '+config.revision+' AS revision':''}
  ${description?', '+config.description+' AS description':''}
  ${(details||administrator)?(['home','industry'].includes(source)?`, r.source_snapshot->>'title' AS "reportedTitle"`:', NULL::text AS "reportedTitle"'):''}
  ${administrator?', '+(target?.title||'NULL::text')+' AS "targetTitle", '+(target?.status||'NULL::text')+' AS "targetStatus", '+(target?.revision||'NULL::integer')+' AS "targetRevision"':''}
  FROM ${config.table} r ${target?.join||''}`;
}
function chosen(source){return source?[source]:Object.keys(sources);}
function attach(repo,pool){
 repo.reportRecords=async(uid,{source,status,q},{before,size})=>{
  const administrator=uid===null;
  const union=chosen(source).map(name=>select(name,false,false,administrator)+` WHERE ($1::uuid IS NULL OR r.user_id=$1)
   AND ($2::timestamptz IS NULL OR (r.created_at,r.id)<($2,$3::uuid))`).join(' UNION ALL ');
  const search=administrator?`AND ($6='' OR CASE WHEN $7::uuid IS NULL THEN ("targetTitle" ILIKE $8 OR "reportedTitle" ILIKE $8)
   ELSE id=$7 OR (source<>'content' OR kind IN ('publication','service')) AND "targetId"=$7 END)`:'';
  const {rows}=await pool.query(`SELECT * FROM (${union}) receipts
   WHERE ($4='' OR CASE status WHEN 'removed' THEN 'handled' WHEN 'resolved' THEN 'handled'
    WHEN 'dismissed' THEN 'dismissed' WHEN 'rejected' THEN 'dismissed' ELSE 'pending' END=$4)
   ${search} ORDER BY "createdAt" DESC,id DESC LIMIT $5`,[uid,before?.t||null,before?.id||null,status,size+1,
    ...(administrator?[q,uuid(q)?q:null,literalSearchPattern(q)]:[])]);
  return rows.map(project);
 };
 repo.reportRecord=async(id,uid,source,session)=>{
  async function read(client){
   const union=chosen(source).map(name=>select(name,true,!!uid||session?.permissions.includes('evidence'),!!session)+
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
