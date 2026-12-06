'use strict';
const {ApiError,uuid}=require('./rules');
const {redact}=require('./trust-policy');
const {literalSearchPattern}=require('./search-pattern');
const {transaction}=require('./points-repository');
const publicBusinesses=`
   SELECT s.id,s.title,s.district,s.price,'service'::text AS type,'service'::text AS kind,s.is_test,s.created_at,ARRAY(SELECT '/api/v1/media/'||i.id::text FROM content_images i WHERE i.id=ANY(s.image_ids) AND m.status='active' ORDER BY array_position(s.image_ids,i.id)) AS images,(m.status='active') IS TRUE AS publisher_verified,length(s.description)>30 AS complete FROM service_catalog s LEFT JOIN verified_merchants m ON m.id=s.merchant_id WHERE s.status='published' AND public_service_source_ok(s.id) AND (s.merchant_id IS NULL OR m.status='active')
   UNION ALL SELECT m.id,m.name,m.district,''::varchar,'merchant','merchant',m.is_test,m.created_at,ARRAY[]::text[],true,true FROM verified_merchants m WHERE merchant_subject_current(m.id)
`;
const sourceNames=`
 SELECT id,'merchant'::text AS kind,name AS title,district FROM verified_merchants WHERE NOT is_test
 UNION ALL
 SELECT id,'service'::text AS kind,title,district FROM service_catalog WHERE NOT is_test`;
const mapColumns=`item_id AS id,kind,city_code AS "cityCode",district_code AS "districtCode",
 latitude,longitude,precision,approved,verification_note AS "verificationNote",category_id AS "categoryId",
 updated_at AS "updatedAt",updated_at::text AS version`;

async function lockLocation(client,id,version){
 await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['map-location:'+id]);
 const current=(await client.query('SELECT updated_at::text AS version FROM public_map_locations WHERE item_id=$1 FOR UPDATE',[id])).rows[0];
 if(version!==undefined&&(current?.version||null)!==version)
  throw new ApiError(409,'MAP_LOCATION_CHANGED','点位已更新，请读取最新记录');
 return current;
}
function attachGeoRepository(repo,pool){
 const eligible=`
  SELECT c.id,c.title,c.kind,c.district FROM (${publicBusinesses}) c
  JOIN service_regions r ON r.name=c.district AND r.enabled WHERE NOT c.is_test`;
 repo.adminMapOverview=async cityCode=>{
  const {rows:[data]}=await pool.query(`
   WITH eligible AS (${eligible}), registered AS (
    SELECT l.kind,l.approved AND e.id IS NOT NULL AND l.city_code=$1 AS visible,
     e.id IS NOT NULL AS eligible,l.latitude,l.longitude,e.title,l.item_id
    FROM public_map_locations l LEFT JOIN eligible e ON l.item_id=e.id AND l.kind=e.kind
   )
   SELECT (SELECT count(*)::int FROM registered) AS total,
    (SELECT count(*)::int FROM eligible e WHERE NOT EXISTS(SELECT 1 FROM public_map_locations l WHERE l.item_id=e.id)) AS awaiting,
    (SELECT count(*)::int FROM registered WHERE visible) AS visible,
    (SELECT count(*)::int FROM registered WHERE NOT eligible) AS detached,
    (SELECT coalesce(jsonb_object_agg(kind,count),'{}'::jsonb) FROM (
     SELECT kind,count(*)::int FROM registered WHERE visible GROUP BY kind) t) AS kinds,
    (SELECT coalesce(jsonb_agg(visible_points),'[]'::jsonb) FROM (
     SELECT item_id AS id,title,kind,latitude,longitude FROM registered WHERE visible ORDER BY item_id LIMIT 120) visible_points) AS points`,[cityCode]);
  return {...data,points:data.points.map(point=>({...point,title:redact(point.title)}))};
 };
 repo.adminMapTargets=async({q,kind,page,status='',district=''})=>{
  const {rows}=await pool.query(`WITH eligible AS (${eligible}), records AS (
   SELECT COALESCE(e.id,l.item_id) AS id,COALESCE(e.title,s.title,'原内容已停止公开') AS title,
    COALESCE(e.kind,l.kind) AS kind,COALESCE(e.district,s.district) AS district,
    e.id IS NOT NULL AS eligible,l.approved,l.updated_at AS "updatedAt",
    CASE WHEN e.id IS NULL THEN 'detached' WHEN l.approved THEN 'published'
     WHEN l.approved IS FALSE THEN 'withdrawn' ELSE 'awaiting' END AS status
   FROM eligible e FULL JOIN public_map_locations l ON l.item_id=e.id AND l.kind=e.kind
   LEFT JOIN (${sourceNames}) s ON s.id=l.item_id AND s.kind=l.kind
  )
  SELECT * FROM records
  WHERE ($1='' OR kind=$1) AND ($4='' OR status=$4) AND ($5='' OR district=$5)
   AND CASE WHEN $2::uuid IS NOT NULL THEN id=$2 ELSE title ILIKE $3 END
  ORDER BY title,id LIMIT 21 OFFSET $6`,
   [kind,uuid(q)?q:null,literalSearchPattern(q),status,district,(page-1)*20]);
  return {items:rows.slice(0,20).map(row=>({...row,title:redact(row.title)})),hasMore:rows.length>20};
 };
 repo.adminMapSource=async(id,kind)=>{
  const {rows:[row]}=await pool.query(`SELECT title,district FROM (${sourceNames}) s WHERE id=$1 AND kind=$2`,[id,kind]);
  return row?{...row,title:redact(row.title)}:null;
 };
 repo.adminMapLocation=async id=>{
  const {rows}=await pool.query('SELECT '+mapColumns+' FROM public_map_locations WHERE item_id=$1',[id]);
  return rows[0]||null;
 };
 repo.setPublicLocation=(id,v,session={})=>transaction(pool,async c=>{
  await lockLocation(c,id,v.version);
  await c.query(`INSERT INTO public_map_locations(item_id,kind,city_code,district_code,latitude,longitude,precision,approved,verification_note,category_id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(item_id) DO UPDATE SET
   kind=EXCLUDED.kind,category_id=EXCLUDED.category_id,city_code=EXCLUDED.city_code,district_code=EXCLUDED.district_code,
   latitude=EXCLUDED.latitude,longitude=EXCLUDED.longitude,precision=EXCLUDED.precision,approved=EXCLUDED.approved,
   verification_note=EXCLUDED.verification_note,updated_at=clock_timestamp()`,
   [id,v.kind,v.cityCode,v.districtCode,v.latitude,v.longitude,v.precision,v.approved,redact(v.verificationNote),v.categoryId||'']);
  await c.query("INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES($1,$2,$3,$4,$5)",
   [v.approved?'map_location_verified':'map_location_withdrawn',v.kind,id,redact(v.verificationNote),session.accountId||null]);
 });
 repo.withdrawPublicLocation=(id,{version,note},session)=>transaction(pool,async c=>{
  await lockLocation(c,id,version);
  const {rows:[row]}=await c.query('UPDATE public_map_locations SET approved=false,verification_note=$2,updated_at=clock_timestamp() WHERE item_id=$1 AND approved RETURNING kind',[id,note]);
  if(!row)throw new ApiError(409,'MAP_LOCATION_UNAVAILABLE','该点位已撤下或尚未登记');
  await c.query("INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES('map_location_withdrawn',$1,$2,$3,$4)",[row.kind,id,note,session.accountId||null]);
 });
 repo.listPublicLocations=async({cityCode,districtCode='',west,east,south,north,type='all',q='',categoryId='',days=0,sort='recommended',images='all',publisher='all',refinements={},limit=51,offset=0,includeTest=false})=>{
  const args=[cityCode,districtCode,west,east,south,north,type,literalSearchPattern(q),includeTest,limit,offset,categoryId,days,images,publisher,...(sort==='latest'?[]:[q])];
  const amount="(CASE WHEN regexp_replace(content.price,'[¥￥ ,]','','g') ~ '^[0-9]+([.][0-9]{1,2})?$' THEN regexp_replace(content.price,'[¥￥ ,]','','g')::numeric END)";
  const refinementCondition=require('./discovery-refinement-query').sql(refinements,args,{attributes:"'{}'::jsonb",policy:"''::text",amount,origin:"CASE WHEN content.kind='service' THEN 'catalog' ELSE 'merchant' END",type:'content.type',startsAt:'NULL::timestamptz',endsAt:'NULL::timestamptz'});
  const result=await pool.query(`SELECT l.item_id AS id,l.latitude,l.longitude,l.precision,l.city_code AS "cityCode",l.district_code AS "districtCode",content.title,content.district,content.price,content.type,content.kind,content.created_at AS "createdAt",content.images,content.publisher_verified AS "publisherVerified",count(*) OVER()::int AS "totalCount" FROM public_map_locations l JOIN (
   ${publicBusinesses}
  ) content ON content.id=l.item_id AND content.kind=l.kind JOIN service_regions r ON r.name=content.district AND r.enabled WHERE ($12='' OR l.category_id LIKE $12||'%') AND l.approved AND l.city_code=$1 AND ($2='' OR l.district_code LIKE $2||'%') AND l.longitude BETWEEN $3 AND $4 AND l.latitude BETWEEN $5 AND $6 AND ($7='all' OR content.type=$7) AND content.title ILIKE $8 AND ($9::boolean OR NOT content.is_test)
   AND ($13::int=0 OR content.created_at>=now()-make_interval(days=>$13::int)) AND ($14='all' OR cardinality(content.images)>0) AND ($15='all' OR content.publisher_verified) ${refinementCondition}
   ORDER BY ${sort==='latest'?'content.created_at DESC':`CASE WHEN $16<>'' AND starts_with(lower(content.title),lower($16)) THEN 1 ELSE 0 END DESC,(CASE WHEN cardinality(content.images)>0 THEN 1 ELSE 0 END + CASE WHEN content.complete THEN 1 ELSE 0 END + 1/(1+100*(power(l.latitude-($5::float8+$6::float8)/2,2)+power((l.longitude-($3::float8+$4::float8)/2)*cos(radians(l.latitude)),2))) + GREATEST(0,1-EXTRACT(EPOCH FROM (now()-content.created_at))/2592000)) DESC,content.created_at DESC`},l.item_id LIMIT $10 OFFSET $11`,args);return result.rows;
 };
 return repo;
}
module.exports={attachGeoRepository};
