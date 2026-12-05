'use strict';
const {ApiError,text}=require('./rules');
const {transaction}=require('./points-repository');
const {redact,signals}=require('./trust-policy');
const {createHash}=require('node:crypto');
const ordinary=require('./publication-notice');
const {documents}=require('./legal-documents');
const catalog=require('../../miniprogram/utils/classification-contract');
const kinds=['terms','privacy','publication','memorial'];
const loginKinds=['terms','privacy'];
const digest=value=>createHash('sha256').update(value).digest('hex');
const missing=(message='记录不存在')=>new ApiError(404,'GOVERNANCE_RECORD_MISSING',message);
const changed=()=>new ApiError(409,'GOVERNANCE_CHANGED','记录已变化，请重新读取后提交');
const fallbackBrand={name:'青方睐村美美',subtitle:'综合管理平台',revision:1,customLogo:false};

async function audit(client,session,action,kind,notes,id=session.accountId){
 await client.query('INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES($1,$2,$3,$4,$5)',
  [action,kind,id,JSON.stringify(notes),session.accountId]);
}
async function personal(client,session){
 if(!session.accountId||session.role!=='superadmin'||!(await client.query(
  "SELECT id FROM admin_accounts WHERE id=$1 AND active AND role='superadmin' AND revision=$2 FOR SHARE",
  [session.accountId,session.accountRevision])).rowCount)throw new ApiError(403,'ADMIN_FORBIDDEN','需要个人超级管理员');
}
function plain(value,max,min=0) {
 const clean=text(value,max,min);
 if(redact(clean)!==clean||signals(clean).length)throw new ApiError(400,'PRIVATE_POLICY_TEXT','请删除联系方式、个人号码或外部支付信息');
 return clean;
}
async function legalRows(client){
 return (await client.query('SELECT DISTINCT ON (kind) kind,version,content FROM platform_legal_versions ORDER BY kind,published_at DESC,id DESC')).rows;
}
async function checkLoginVersions(client,proof){
 await client.query("SELECT pg_advisory_xact_lock_shared(hashtext('platform-legal'))");
 const active=await legalRows(client);
 if(active.some(row=>loginKinds.includes(row.kind)&&proof[row.kind+'Version']!==row.version))
  throw new ApiError(400,'LEGAL_CONSENT_REQUIRED','协议已更新，请阅读并确认最新版本');
}
const businessDocuments={publication:ordinary.document,memorial:require('./memorial-policy').document};
async function resolveBusinessDocument(client,kind,locked=false){
 const base=businessDocuments[kind]();
 if(locked)await client.query("SELECT pg_advisory_xact_lock_shared(hashtext('platform-legal'))");
 const row=(await client.query("SELECT version,content FROM platform_legal_versions WHERE kind=$1 ORDER BY published_at DESC,id DESC LIMIT 1",[kind])).rows[0];
 if(!row)return base;
 return {...row,hash:digest(row.content),title:base.title};
}
const resolvePublication=(client,locked)=>resolveBusinessDocument(client,'publication',locked);
async function materialRule(client,id,lock=false){
 if(!id)return null;
 if(lock)await client.query('SELECT pg_advisory_xact_lock_shared(hashtext($1))',['material-rule:'+id]);
 return (await client.query('SELECT project_id AS "projectId",revision,conditions,materials,require_evidence AS "requireEvidence",updated_at AS "updatedAt" FROM platform_material_rules WHERE project_id=$1',[id])).rows[0]||null;
}
async function materialEvidence(client,projectId,uid,industry){
 const rule=await materialRule(client,projectId,true);
 if(!rule?.requireEvidence)return rule;
 const sql=industry?
  "SELECT 1 FROM industry_credentials WHERE user_id=$1 AND project_id=$2 AND status='verified' AND valid_until>now() FOR SHARE":
  "SELECT 1 FROM qualification_checks WHERE user_id=$1 AND scope=$2 AND status='verified' AND valid_until>now() FOR SHARE";
 if(!(await client.query(sql,[uid,projectId])).rowCount)
  throw new ApiError(403,'PROJECT_MATERIAL_REQUIRED','此分类要求先核验专项资质，请按材料规则联系平台核验后提交');
 return rule;
}
function attach(repo,pool){
 repo.platformBrand=async()=> (await pool.query('SELECT name,subtitle,revision,logo IS NOT NULL AS "customLogo" FROM platform_brand WHERE id=true')).rows[0]||fallbackBrand;
 repo.platformLogo=async()=> (await pool.query('SELECT logo FROM platform_brand WHERE id=true')).rows[0]?.logo||null;
 repo.changePlatformBrand=(input,session)=>transaction(pool,async c=>{
  await personal(c,session);
  const name=plain(input.name,40,2),subtitle=plain(input.subtitle,60,2);
  let logo=null;
  if(input.logo!==undefined&&input.logo!==null){
   if(typeof input.logo!=='string'||input.logo.length>26000||!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(input.logo))
    throw new ApiError(400,'INVALID_BRAND_LOGO','请上传小于 19KB 的 PNG、JPEG 或 WebP 图标');
   try{
    const src=require('sharp')(Buffer.from(input.logo.split(',')[1],'base64'),{limitInputPixels:4000000,failOn:'warning'});
    const meta=await src.metadata();
    if(!['png','jpeg','webp'].includes(meta.format)||(meta.pages||1)!==1)throw Error('format');
    logo=await src.resize(128,128,{fit:'inside',withoutEnlargement:true}).png().toBuffer();
    if(logo.length>65536)throw Error('size');
   }catch{throw new ApiError(400,'INVALID_BRAND_LOGO','图片无法处理，请换用单帧小尺寸图标');}
  }
  if(input.resetLogo!==undefined&&typeof input.resetLogo!=='boolean'||input.resetLogo&&logo)
   throw new ApiError(400,'INVALID_BRAND_LOGO','请选择保留、替换或恢复默认图标');
  const {rows:[row]}=await c.query(`UPDATE platform_brand SET name=$2,subtitle=$3,revision=revision+1,
   logo=CASE WHEN $5 THEN NULL ELSE coalesce($4,logo) END WHERE id=true AND revision=$1
   RETURNING name,subtitle,revision,logo IS NOT NULL AS "customLogo"`,[input.revision,name,subtitle,logo,input.resetLogo===true]);
  if(!row)throw changed();
  await audit(c,session,'platform_brand_changed','platform_brand',{revision:row.revision,logo:logo?'uploaded':input.resetLogo?'default':'unchanged'});
  return row;
 });
 repo.currentLegal=async config=>{
  const base=documents(config),items=await legalRows(pool);
  for(const item of items)if(loginKinds.includes(item.kind)){
   base[item.kind]=item.content;
   base[item.kind+'Version']=item.version;
  }
  if(items.some(item=>loginKinds.includes(item.kind)))base.hash=digest(JSON.stringify([base.termsVersion,base.privacyVersion,base.terms,base.privacy]));
  return base;
 };
 repo.currentPublicationNotice=()=>resolvePublication(pool);
 repo.currentMemorialNotice=()=>resolveBusinessDocument(pool,'memorial');
 repo.adminLegal=async(kind,offset,config)=>{
  if(!kinds.includes(kind))throw missing();
  const rows=(await pool.query(`SELECT d.id,d.version,d.content,d.reason,d.published_at AS "publishedAt",a.display_name AS actor
   FROM platform_legal_versions d JOIN admin_accounts a ON a.id=d.admin_id WHERE d.kind=$1
   ORDER BY d.published_at DESC,d.id DESC LIMIT 11 OFFSET $2`,[kind,offset])).rows;
  const base=businessDocuments[kind]?.()||{content:documents(config)[kind],version:documents(config)[kind+'Version']};
  const active=(await legalRows(pool)).find(row=>row.kind===kind)||base;
  const confirmations=kind==='memorial'?
   (await pool.query(`SELECT notice_version AS version,count(*)::int,max(confirmed_at) AS "lastAt"
    FROM memorial_submissions GROUP BY notice_version ORDER BY max(confirmed_at) DESC LIMIT 50`)).rows:
   kind==='publication'?
   (await pool.query(`SELECT notice_version AS version,notice_hash AS hash,count(*)::int, max(confirmed_at) AS "lastAt"
    FROM publication_confirmations GROUP BY notice_version,notice_hash ORDER BY max(confirmed_at) DESC LIMIT 50`)).rows:
   (await pool.query(`SELECT ${kind==='terms'?'terms_version':'privacy_version'} AS version,document_hash AS hash,count(*)::int,
    max(created_at) AS "lastAt" FROM login_consent_events GROUP BY 1,2 ORDER BY max(created_at) DESC LIMIT 50`)).rows;
  return {active,base,items:rows.slice(0,10),hasMore:rows.length>10,confirmations};
 };
 repo.publishPlatformLegal=(input,session,config)=>transaction(pool,async c=>{
  await personal(c,session);
  if(!kinds.includes(input.kind)||input.confirmed!==true)throw new ApiError(400,'INVALID_AGREEMENT','请确认待发布协议');
  const content=typeof input.content==='string'?input.content.trim():'',reason=plain(input.reason,500,8);
  if(content.length<80||Buffer.byteLength(content)>24000||/\{\{[A-Z_]+\}\}|【(?:填写|待补充)[^】]*】/.test(content))
   throw new ApiError(400,'INVALID_AGREEMENT','请输入已核准的完整协议正文，长度限制为 24KB');
  await c.query("SELECT pg_advisory_xact_lock(hashtext('platform-legal'))");
  const base=documents(config);
  const previous=(await legalRows(c)).find(row=>row.kind===input.kind);
  const active=previous?.version||(businessDocuments[input.kind]?.().version||base[input.kind+'Version']);
  if(input.expectedVersion!==active)throw changed();
  const {randomUUID}=require('node:crypto'),id=randomUUID(),version=input.kind+'-v-'+id;
  await c.query('INSERT INTO platform_legal_versions(id,kind,version,content,admin_id,reason) VALUES($1,$2,$3,$4,$5,$6)',
   [id,input.kind,version,content,session.accountId,reason]);
  await audit(c,session,'platform_legal_published','platform_legal',{kind:input.kind,version,previous:active,hash:digest(content)},id);
  return {version};
 });
 repo.materialRule=id=>materialRule(pool,id);
 repo.saveMaterialRule=(id,input,session)=>transaction(pool,async c=>{
  await personal(c,session);
  if(!catalog.find(id)?.groupId)throw missing('分类不存在');
  const conditions=plain(input.conditions,1000),materials=plain(input.materials,1000);
  const reason=plain(input.reason,500,8);
  if(typeof input.requireEvidence!=='boolean'||!Number.isSafeInteger(input.revision)||input.revision<0||input.requireEvidence&&!materials)
   throw new ApiError(400,'INVALID_MATERIAL_POLICY','请填写材料说明和当前版本');
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['material-rule:'+id]);
  const previous=await materialRule(c,id);
  if((previous?.revision||0)!==input.revision)throw changed();
  const {rows:[next]}=await c.query(`INSERT INTO platform_material_rules(project_id,revision,conditions,materials,require_evidence)
   VALUES($1,1,$2,$3,$4) ON CONFLICT(project_id) DO UPDATE SET revision=platform_material_rules.revision+1,
   conditions=EXCLUDED.conditions,materials=EXCLUDED.materials,require_evidence=EXCLUDED.require_evidence,updated_at=clock_timestamp() RETURNING revision`,
   [id,conditions,materials,input.requireEvidence]);
  await audit(c,session,'platform_material_rule_changed','material_rule',{projectId:id,revision:next.revision,reason,previous,conditions,materials,requireEvidence:input.requireEvidence});
  return materialRule(c,id);
 });
}
module.exports={attach,checkLoginVersions,audit,personal,plain,changed,resolvePublication,resolveBusinessDocument,materialEvidence,materialRule,fallbackBrand};
