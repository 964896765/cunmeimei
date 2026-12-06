'use strict';

const {ApiError,text,uuid}=require('./rules');
const {redact}=require('./trust-policy');
const {literalSearchPattern}=require('./search-pattern');
const audiences=['users','merchants','admins'];
const {transaction}=require('./points-repository');

const recipients=`
 SELECT a.id FROM admin_accounts a WHERE $1::text='admins' AND a.active
 UNION ALL
 SELECT u.id FROM app_users u WHERE $1 IN ('users','merchants') AND u.status='active'
  AND (NOT $2::boolean OR EXISTS(SELECT 1 FROM app_identities i WHERE i.user_id=u.id AND i.provider='wechat_miniapp'))
  AND ($1='users' OR EXISTS(
   SELECT 1 FROM merchant_members m JOIN verified_merchants v ON v.id=m.merchant_id
    JOIN merchant_applications a ON a.id=v.application_id
   WHERE m.user_id=u.id AND m.status='active' AND m.role IN ('owner','manager')
    AND a.status='approved' AND NOT v.is_test AND NOT a.is_test AND merchant_subject_current(v.id)
  ))`;
const snapshot=`WITH recipients AS MATERIALIZED (${recipients}), audience AS (
 SELECT count(*)::int AS count,encode(sha256(convert_to(string_agg(id::text,',' ORDER BY id),'UTF8')),'hex') AS hash
 FROM recipients
)`;
const previewExpired=()=>new ApiError(409,'ANNOUNCEMENT_PREVIEW_EXPIRED','预览已过期，请重新核对接收范围');

function content(input){
 const audience=input?.audience;
 if(!audiences.includes(audience))
  throw new ApiError(400,'ANNOUNCEMENT_AUDIENCE_REQUIRED','请选择接收范围');
 const title=text(input.title,60,2),body=text(input.body,500,4);
 if(redact(title)!==title||redact(body)!==body)
  throw new ApiError(400,'ANNOUNCEMENT_PRIVATE_DATA','请移除通知中的手机号和证件号码');
 return {audience,title,body};
}

function attach(repo,pool){
 repo.previewAnnouncement=(input,author,production)=>transaction(pool,async c=>{
  const {audience,title,body}=content(input);
  const {rows:[scope]}=await c.query(snapshot+' SELECT count,hash FROM audience',[audience,production]);
  if(!scope.count)throw new ApiError(409,'ANNOUNCEMENT_EMPTY_AUDIENCE','当前范围内暂无符合条件的接收账号');
  await c.query("DELETE FROM platform_announcements WHERE published_at IS NULL AND created_at<=now()-interval '15 minutes'");
  const {rows:[item]}=await c.query(`INSERT INTO platform_announcements(author_id,audience,title,body,recipient_count,audience_hash)
   VALUES($1,$2,$3,$4,$5,$6)
   RETURNING id,audience,title,body,recipient_count AS count,created_at+interval '15 minutes' AS "expiresAt"`,
   [author,audience,title,body,scope.count,scope.hash]);
  return item;
 });
 repo.publishAnnouncement=(id,author,production)=>transaction(pool,async c=>{
  if(!uuid(id))throw new ApiError(400,'ANNOUNCEMENT_PREVIEW_REQUIRED','请先预览接收范围');
  const account=await c.query("SELECT id FROM admin_accounts WHERE id=$1 AND active AND role='superadmin' FOR SHARE",[author]);
  if(!account.rowCount)throw new ApiError(403,'ADMIN_FORBIDDEN','发送通知需要有效的个人超级管理员');
  const {rows:[item]}=await c.query(`SELECT audience,title,body,recipient_count,audience_hash,published_at,
   created_at>now()-interval '15 minutes' AS current
   FROM platform_announcements WHERE id=$1 AND author_id=$2 FOR UPDATE`,[id,author]);
  if(!item)throw new ApiError(404,'ANNOUNCEMENT_PREVIEW_MISSING','当前账号未找到这条预览，请重新预览');
  if(item.published_at)return {id,count:item.recipient_count,publishedAt:item.published_at,replayed:true};
  if(!item.current)throw previewExpired();
  const destination=item.audience==='admins'?
   "INSERT INTO admin_notifications(account_id,event,kind,target_id) SELECT r.id,'announcement_published','announcement',$3::uuid":
   "INSERT INTO user_notifications(user_id,title,body,target_kind,target_id) SELECT r.id,$5::text,$6::text,'announcement',$3::uuid";
  const params=[item.audience,production,id,item.audience_hash];
  if(item.audience!=='admins')params.push(item.title,item.body);
  const sent=await c.query(`${snapshot}
   ${destination} FROM recipients r CROSS JOIN audience a WHERE a.hash=$4`,params);
  if(sent.rowCount!==item.recipient_count)
   throw new ApiError(409,'ANNOUNCEMENT_AUDIENCE_CHANGED','接收账号已变化，请重新预览后发送');
  const {rows:[published]}=await c.query(`UPDATE platform_announcements SET published_at=clock_timestamp()
   WHERE id=$1 RETURNING published_at AS "publishedAt"`,[id]);
  await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
   VALUES('announcement_published','announcement',$1,$2,$3)`,[id,JSON.stringify({audience:item.audience,count:sent.rowCount}),author]);
  return {id,count:sent.rowCount,...published};
 });
 repo.announcementHistory=async({page,q,audience})=>{
  if(audience&&!audiences.includes(audience))throw new ApiError(400,'ANNOUNCEMENT_AUDIENCE_REQUIRED','请选择有效的接收范围');
  const {rows}=await pool.query(`WITH recent AS (
   SELECT id,audience,title,body,recipient_count AS count,author_id,published_at FROM platform_announcements
   WHERE published_at IS NOT NULL AND title ILIKE $2 AND ($3='' OR audience=$3)
   ORDER BY published_at DESC,id DESC LIMIT 21 OFFSET $1
  ) SELECT r.id,r.audience,r.title,r.body,r.count,a.display_name AS author,r.published_at AS "publishedAt",
   CASE WHEN r.audience='admins' THEN
    (SELECT count(*)::int FROM admin_notifications n WHERE n.kind='announcement' AND n.target_id=r.id AND n.read_at IS NOT NULL)
   ELSE
    (SELECT count(*)::int FROM user_notifications n WHERE n.target_kind='announcement' AND n.target_id=r.id AND n.read_at IS NOT NULL)
   END AS read
   FROM recent r JOIN admin_accounts a ON a.id=r.author_id ORDER BY r.published_at DESC,r.id DESC`,[(page-1)*20,literalSearchPattern(q),audience]);
  return {items:rows.slice(0,20),hasMore:rows.length>20,page};
 };
}

module.exports={attach};
