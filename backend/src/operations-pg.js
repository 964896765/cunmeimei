'use strict';
const {ApiError}=require('./rules');
const {serviceReviewRevision}=require('./publication-records');

async function requireCurrentMerchantSubject(client,merchantId){
 const {rows:[row]}=await client.query('SELECT lock_merchant_subject($1) AS current',[merchantId]);
 if(!row.current)throw new ApiError(409,'MERCHANT_RENEWAL_REQUIRED','商家资质已失效，请联系平台复核');
}

function pgOperations(pool){
 const one=async(q,v=[])=> (await pool.query(q,v)).rows[0]||null;
 const many=async(q,v=[])=> (await pool.query(q,v)).rows;
 const lockVerifier=async(c,{accountId,accountRevision})=>(await c.query(`SELECT id FROM admin_accounts
   WHERE id=$1 AND active AND revision=$2 AND role IN ('verifier','superadmin') FOR SHARE`,[accountId,accountRevision])).rowCount>0;
 const lockOwner=async(c,uid,mid)=>(await c.query(`SELECT mm.role FROM merchant_members mm
   JOIN verified_merchants vm ON vm.id=mm.merchant_id
   WHERE mm.user_id=$1 AND mm.merchant_id=$2 AND mm.status='active'
     AND mm.role='owner' AND vm.status='active' FOR SHARE OF mm, vm`,[uid,mid])).rows.length>0;
 const cursorValues=opts=>[opts?.before?.t||null,opts?.before?.id||null,opts?opts.size+1:100];
 const service=x=>x&&({...(x._cursorTime?{_cursorTime:x._cursorTime}:{}),id:x.id,merchantId:x.merchant_id,title:x.title,description:x.description,district:x.district,price:x.price,status:x.status,createdAt:x.created_at,imageIds:x.image_ids||[]});
 const book=x=>x&&({...(x._cursorTime?{_cursorTime:x._cursorTime}:{}),id:x.id,userId:x.user_id,serviceId:x.service_id,serviceTitle:x.service_title,requestedAt:x.requested_at,remark:x.remark,status:x.status,cancellationReason:x.system_cancellation_reason||'',...(x.platform_cancellation_note?{cancellationNote:x.platform_cancellation_note}:{}),holdExpiresAt:x.hold_expires_at,createdAt:x.created_at});
 const app=x=>x&&({id:x.id,userId:x.user_id,name:x.name,category:x.category,district:x.district,status:x.status,registrationCode:x.registration_code,licenseHolder:x.license_holder,evidenceReference:x.evidence_reference,offlineEvidenceId:x.current_offline_evidence_id,reviewerNote:x.reviewer_note,createdAt:x.created_at});
 const wrap=async callback=>{const c=await pool.connect();try{await c.query('BEGIN');const value=await callback(c);await c.query('COMMIT');return value;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
 return {
  async mayUploadMerchantLicense(uid,aid){return !!(await one("SELECT id FROM merchant_applications WHERE id=$1 AND user_id=$2 AND status IN ('pending','in_review','needs_documents')",[aid,uid]));},
  async saveMerchantLicense(uid,aid,meta){return wrap(async c=>{const row=(await c.query("SELECT license_file_id FROM merchant_applications WHERE id=$1 AND user_id=$2 AND status IN ('pending','in_review','needs_documents') FOR UPDATE",[aid,uid])).rows[0];if(!row)return null;await c.query('INSERT INTO merchant_license_files(id,application_id,sha256,size,content_type) VALUES($1,$2,$3,$4,$5)',[meta.fileId,aid,meta.sha256,meta.size,meta.contentType]);await c.query('UPDATE merchant_applications SET license_file_id=$2,updated_at=now() WHERE id=$1',[aid,meta.fileId]);return {...meta,previousFileId:row.license_file_id};});},
  async merchantLicenseForAdmin(fileId){const x=await one('SELECT f.id AS "fileId",f.application_id AS "applicationId",f.sha256,f.size,f.content_type AS "contentType" FROM merchant_license_files f JOIN merchant_applications a ON a.id=f.application_id AND a.license_file_id=f.id WHERE f.id=$1',[fileId]);return x;},
  async submitMerchantEvidence(uid,aid,v){return app(await one("UPDATE merchant_applications SET registration_code=$3,license_holder=$4,evidence_reference=$5,current_offline_evidence_id=NULL,status='in_review',reviewer_note='',updated_at=now() WHERE id=$1 AND user_id=$2 AND status IN ('pending','in_review','needs_documents') RETURNING *",[aid,uid,v.registrationCode,v.licenseHolder,v.evidenceReference]));},
  async merchantRenewals(opts,scope,excludeTest=false){
   const rows=await many(`SELECT a.*,e.valid_until,
     COALESCE(e.valid_until,TIMESTAMPTZ '2100-01-01 00:00:00+00')::text AS "_cursorTime"
    FROM merchant_applications a
    JOIN verified_merchants m ON m.application_id=a.id AND m.status='active'
    LEFT JOIN merchant_offline_evidence e ON e.id=a.current_offline_evidence_id
    WHERE a.status='approved' AND (NOT $5::boolean OR NOT a.is_test)
      AND CASE $4::text
        WHEN 'all' THEN true
        WHEN 'revoked' THEN a.qualification_revoked_at IS NOT NULL
        ELSE a.qualification_revoked_at IS NULL AND (e.valid_until IS NULL OR e.valid_until<=now()+interval '30 days')
      END
      AND ($1::timestamptz IS NULL OR (COALESCE(e.valid_until,TIMESTAMPTZ '2100-01-01 00:00:00+00'),a.id)>($1,$2::uuid))
    ORDER BY COALESCE(e.valid_until,TIMESTAMPTZ '2100-01-01 00:00:00+00'),a.id LIMIT $3`,[...cursorValues(opts),scope,excludeTest]);
   return rows.map(row=>({...app(row),validUntil:row.valid_until,revokedAt:row.qualification_revoked_at,_cursorTime:row._cursorTime}));
  },
  async revokeMerchantQualification(aid,{previousEvidenceId,note},reviewer){return wrap(async c=>{
   if(!await lockVerifier(c,reviewer))return false;
   const changed=await c.query(`UPDATE merchant_applications a
    SET qualification_revoked_at=clock_timestamp(),updated_at=now()
    WHERE a.id=$1 AND a.status='approved' AND a.qualification_revoked_at IS NULL
      AND a.current_offline_evidence_id IS NOT DISTINCT FROM $2::uuid
      AND EXISTS (SELECT 1 FROM verified_merchants m WHERE m.application_id=a.id AND m.status='active')
    RETURNING a.user_id`,[aid,previousEvidenceId]);
   if(!changed.rowCount)return false;
   await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
    VALUES('merchant_qualification_revoked','merchant',$1,$2,$3)`,[aid,note,reviewer.accountId]);
   await c.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
    VALUES($1,'商家资质已撤销','请查看原入驻申请的资质状态和复核联系方式。','merchant',$2)`,[changed.rows[0].user_id,aid]);
   return true;
  });},
  async recordMerchantOfflineEvidence(aid,v,reviewer,{renewal=false,reinstatement=false}={}){return wrap(async c=>{
   if(!await lockVerifier(c,reviewer))return null;
   const existing=(await c.query(`SELECT a.current_offline_evidence_id,a.registration_code,a.license_holder,
      a.status,a.qualification_revoked_at,e.valid_until
    FROM merchant_applications a LEFT JOIN merchant_offline_evidence e ON e.id=a.current_offline_evidence_id
    WHERE a.id=$1 AND (CASE WHEN $2::boolean THEN a.status='approved' AND EXISTS(
      SELECT 1 FROM verified_merchants m WHERE m.application_id=a.id AND m.status='active'
    ) ELSE a.status IN ('pending','in_review','needs_documents') END) FOR UPDATE OF a`,[aid,renewal])).rows[0];
   if(!existing||existing.current_offline_evidence_id!==v.previousEvidenceId)return null;
   if(!!existing.qualification_revoked_at!==reinstatement)return null;
   if(renewal){
    if((existing.registration_code&&existing.registration_code.toUpperCase()!==v.registrationCode.toUpperCase())||
       (existing.license_holder&&existing.license_holder!==v.licenseHolder))
     throw new ApiError(409,'MERCHANT_SUBJECT_CHANGED','续核须对应原经营主体，请核对登记编号和主体名称');
    if(!reinstatement&&existing.valid_until&&Date.parse(v.validUntil)<=existing.valid_until.valueOf())
     throw new ApiError(400,'INVALID_VALIDITY','续核有效期必须晚于当前核验记录');
   }
   const saved=(await c.query(`INSERT INTO merchant_offline_evidence(application_id,reviewer_id,source,registration_code,license_holder,reference,summary,valid_until)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,[aid,reviewer.accountId,v.source,v.registrationCode,v.licenseHolder,v.evidenceReference,v.summary,v.validUntil])).rows[0];
   const updated=(await c.query(`UPDATE merchant_applications SET registration_code=$2,license_holder=$3,evidence_reference=$4,
    current_offline_evidence_id=$5,status=CASE WHEN $6::boolean THEN status ELSE 'in_review' END,
    reviewer_note=CASE WHEN $6::boolean THEN reviewer_note ELSE '' END,
    qualification_revoked_at=NULL,
    updated_at=now() WHERE id=$1 RETURNING *`,[aid,v.registrationCode,v.licenseHolder,v.evidenceReference,saved.id,renewal])).rows[0];
   const action=reinstatement?'merchant_qualification_reinstated':renewal?'merchant_qualification_renewed':'merchant_offline_evidence_recorded';
   await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,admin_account_id)
    VALUES($3,'merchant',$1,$2)`,[aid,reviewer.accountId,action]);
   if(renewal||existing.status==='in_review'){
    const title=reinstatement?'商家资质已恢复':renewal?'商家资质续核完成':'商家核验材料已登记';
    await c.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
     VALUES($1,$3,'请查看原入驻申请的办理进度。','merchant',$2)`,[updated.user_id,aid,title]);
   }
   return {...app(updated),validUntil:v.validUntil};
  });},
  async approveMerchantApplication(aid,note,verified,{requireOffline=false,evidenceId=null,reviewerId=null,reviewerRevision=null}={}){if(!verified)return null;return wrap(async c=>{
   if(requireOffline&&!await lockVerifier(c,{accountId:reviewerId,accountRevision:reviewerRevision}))return null;
   const a=(await c.query(`UPDATE merchant_applications a SET status='approved',reviewer_note=$2,updated_at=now()
    WHERE a.id=$1 AND a.status='in_review' AND a.registration_code IS NOT NULL AND a.license_holder IS NOT NULL AND a.evidence_reference IS NOT NULL
    AND (NOT $3::boolean OR (a.current_offline_evidence_id=$4 AND EXISTS(
     SELECT 1 FROM merchant_offline_evidence e WHERE e.id=a.current_offline_evidence_id AND e.valid_until>clock_timestamp())))
    RETURNING a.*`,[aid,note,requireOffline,evidenceId])).rows[0];if(!a)return null;
   const m=(await c.query('INSERT INTO verified_merchants(application_id,name,category,district) VALUES($1,$2,$3,$4) RETURNING *',[aid,a.name,a.category,a.district])).rows[0];
   await c.query("INSERT INTO merchant_members(merchant_id,user_id,role) VALUES($1,$2,'owner')",[m.id,a.user_id]);
   await c.query('INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES($1,$2,$3,$4,$5)',['merchant_approved','merchant',aid,'MANUAL_VERIFIED: '+note,reviewerId]);return {id:m.id,name:m.name,district:m.district};
  });},
  async myManagedMerchants(uid){return many(`SELECT vm.id,vm.name,vm.category,vm.district,vm.status,mm.role,
    e.valid_until AS "qualificationValidUntil",merchant_subject_current(vm.id) AS "qualificationCurrent",
    (a.qualification_revoked_at IS NOT NULL) AS "qualificationRevoked"
    FROM verified_merchants vm JOIN merchant_members mm ON mm.merchant_id=vm.id
    JOIN merchant_applications a ON a.id=vm.application_id
    LEFT JOIN merchant_offline_evidence e ON e.id=a.current_offline_evidence_id
    WHERE mm.user_id=$1 AND mm.status='active' AND mm.role='owner' AND vm.status='active'
    ORDER BY vm.created_at DESC`,[uid]);},
  async myMerchantServices(uid,mid,opts){return wrap(async c=>{
   if(!await lockOwner(c,uid,mid))return null;
   const rows=await c.query(`SELECT *,CASE WHEN $5 THEN created_at::text END AS "_cursorTime" FROM service_catalog
    WHERE merchant_id=$1 AND ($2::timestamptz IS NULL OR (created_at,id)<($2,$3::uuid))
    ORDER BY created_at DESC,id DESC LIMIT $4`,[mid,...cursorValues(opts),!!opts]);
   return rows.rows.map(service);
  });},
  async createMerchantService(uid,mid,v){return wrap(async c=>{
   // Keep the active owner and merchant locked while creating the service.
   if(!await lockOwner(c,uid,mid))return null;
   await require('./platform-settings').submissionSettings(c,'pauseMerchantServices');
   await requireCurrentMerchantSubject(c,mid);
   const ids=v.imageIds||[];
   const photos=await c.query('SELECT id FROM content_images WHERE user_id=$1 AND id=ANY($2::uuid[]) FOR SHARE',[uid,ids]);
   if(photos.rows.length!==ids.length)throw new (require('./rules').ApiError)(400,'IMAGE_NOT_OWNED','图片无效或不属于当前用户');
   const created=(await c.query("INSERT INTO service_catalog(merchant_id,title,description,price,district,status,image_ids) SELECT id,$2,$3,$4,district,'pending_review',$5 FROM verified_merchants WHERE id=$1 AND merchant_subject_current(id) RETURNING *",[mid,v.title,v.description,v.price,ids])).rows[0];
   if(!created)await requireCurrentMerchantSubject(c,mid);
   if(created)await require('./publication-records').persist(c,uid,created,v.publicationConsent,{kind:'service'});
   return service(created);
  });},
  async changeMerchantServiceStatus(uid,mid,sid,action,consent){
   const from=action==='pause'?'published':'draft';
   const to=action==='pause'?'draft':'pending_review';
   return wrap(async c=>{
    // A concurrent ownership or merchant status change must wait for this action.
    if(!await lockOwner(c,uid,mid))return null;
    if(action==='resubmit'){
     await require('./platform-settings').submissionSettings(c,'pauseMerchantServices');
     await requireCurrentMerchantSubject(c,mid);
    }
    // Locking the merchant membership above also protects the audit operation.
    // The status condition prevents resubmitting a platform-disabled service.
    const row=(await c.query(`UPDATE service_catalog s SET status=$3
      WHERE s.id=$2 AND s.merchant_id=$1 AND s.status=$4
        AND ($3 <> 'pending_review' OR merchant_subject_current($1))
      RETURNING s.*`,[mid,sid,to,from])).rows[0];
    if(!row)return false;
    await c.query('INSERT INTO admin_audit_events(action,target_type,target_id,notes) VALUES($1,$2,$3,$4)',
      [action==='pause'?'merchant_service_paused':'merchant_service_resubmitted','service',sid,'merchant='+mid]);
    if(action==='resubmit')await require('./publication-records').persist(c,uid,row,consent,{kind:'service'});
    return service(row);
   });
  },
  async bookingMerchantId(bookingId){
   const row=await one('SELECT s.merchant_id FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id WHERE b.id=$1',[bookingId]);
   return row?.merchant_id||null;
  },
  async myMerchantBookings(uid,mid,opts,bookingId=null){return wrap(async c=>{
   if(!await lockOwner(c,uid,mid))return null;
   await c.query(`UPDATE booking_requests b SET status='expired',updated_at=now() FROM service_catalog s
    WHERE b.service_id=s.id AND s.merchant_id=$1 AND b.status='pending_confirm' AND b.hold_expires_at<=now()
    AND ($2::uuid IS NULL OR b.id=$2)`,[mid,bookingId]);
   const paging=bookingId?[null,null,1]:cursorValues(opts);
   const rows=await c.query(`SELECT b.*,s.title AS service_title,CASE WHEN $5 THEN b.created_at::text END AS "_cursorTime"
    FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id
    WHERE s.merchant_id=$1 AND ($6::uuid IS NULL OR b.id=$6) AND ($2::timestamptz IS NULL OR (b.created_at,b.id)<($2,$3::uuid))
    ORDER BY b.created_at DESC,b.id DESC LIMIT $4`,[mid,...paging,!!opts,bookingId]);
   return rows.rows.map(book);
  });},
  async actOnMerchantBooking(uid,mid,bid,action){
   const map={confirm:['pending_confirm','confirmed'],decline:['pending_confirm','declined'],complete:['confirmed','completed']};
   if(!map[action])return false;
   return wrap(async c=>{
    // Lock the active owner until the booking transition commits.
    if(!await lockOwner(c,uid,mid))return null;
    if(action==='confirm')await requireCurrentMerchantSubject(c,mid);
    await c.query(`UPDATE booking_requests b SET status='expired',updated_at=now()
      FROM service_catalog s WHERE b.id=$1 AND b.service_id=s.id AND s.merchant_id=$2
      AND b.status='pending_confirm' AND b.hold_expires_at<=clock_timestamp()`,[bid,mid]);
    const [from,to]=map[action];
    const updated=(await c.query(`UPDATE booking_requests b SET status=$4,updated_at=now()
      FROM service_catalog s WHERE b.id=$1 AND b.service_id=s.id AND s.merchant_id=$2
        AND b.status=$3 AND (b.status<>'pending_confirm' OR b.hold_expires_at>clock_timestamp())
        AND ($4<>'confirmed' OR (b.requested_at>clock_timestamp() AND merchant_subject_current($2)))
      RETURNING b.*,s.title AS service_title`,[bid,mid,from,to])).rows[0];
    return book(updated)||false;
   });
  },
  async publicReportTarget(type,target){const table=type==='publication'?'publications':'service_catalog';return !!(await one(`SELECT id FROM ${table} WHERE id=$1 AND status='published'`,[target]));},
  async createReport(uid,v){const r=await one("INSERT INTO content_reports(user_id,target_type,target_id,reason,description) VALUES($1,$2,$3,$4,$5) ON CONFLICT (user_id,target_type,target_id) WHERE status='pending' DO UPDATE SET reason=EXCLUDED.reason,description=EXCLUDED.description RETURNING *",[uid,v.targetType,v.targetId,v.reason,v.description]);return {id:r.id,status:r.status,targetType:r.target_type,targetId:r.target_id};},
  async reportsQueue(){return many("SELECT id,user_id AS \"userId\",target_type AS \"targetType\",target_id AS \"targetId\",reason,description,status FROM content_reports WHERE status='pending' ORDER BY created_at LIMIT 100");},
  async reportDecision(reportId,decision,note,_publications,accountId=null){return wrap(async c=>{
   const industry=require('./industry');
   const target=decision==='removed'?(await c.query("SELECT target_id FROM content_reports WHERE id=$1 AND target_type='publication' AND status='pending'",[reportId])).rows[0]:null;
   const entry=target?await industry.lockIndustryForRemoval(c,target.target_id):null;
   const r=(await c.query("UPDATE content_reports SET status=$2,reviewer_note=$3,reviewed_at=now() WHERE id=$1 AND status='pending' RETURNING *",[reportId,decision,note])).rows[0];if(!r)return false;
   if(entry){
    if(entry.status==='published')await industry.removeReportedIndustry(c,entry);
   }else if(decision==='removed'&&r.target_type==='publication'){
    await c.query("UPDATE publications SET status='closed' WHERE id=$1 AND status='published'",[r.target_id]);
   }else if(decision==='removed'&&r.target_type==='service'){
    const {rows:[removed]}=await c.query("UPDATE service_catalog SET status='disabled' WHERE id=$1 AND status='published' RETURNING merchant_id",[r.target_id]);
    if(removed?.merchant_id)await c.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
     SELECT m.user_id,'服务因举报核查已下架','请查看原服务的当前状态。','merchant-service',$1
     FROM merchant_members m JOIN app_users u ON u.id=m.user_id
     WHERE m.merchant_id=$2 AND m.role='owner' AND m.status='active' AND u.status='active'`,
     [r.target_id,removed.merchant_id]);
   }
   await c.query('INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id) VALUES($1,$2,$3,$4,$5)',
    ['report_'+decision,r.target_type,r.target_id,note,accountId]);
   return true;
  });},
  async serviceQueue({excludeTest=false}={}){return (await many(`SELECT s.*,${serviceReviewRevision('s')} AS review_revision
   FROM service_catalog s WHERE s.status='pending_review' AND (NOT $1::boolean OR NOT s.is_test)
   ORDER BY s.created_at,s.id LIMIT 100`,[excludeTest]))
    .map(row=>({...service(row),reviewRevision:row.review_revision}));},
  async ownMerchantService(uid,sid){
   const row=await one(`SELECT s.*,${serviceReviewRevision('s')} AS review_revision,
    last_action.action AS "lastAction",last_action.notes AS decision
    FROM service_catalog s LEFT JOIN LATERAL (
     SELECT action,notes FROM admin_audit_events WHERE target_type='service' AND target_id=s.id
     AND action IN ('service_disabled','service_published','service_platform_paused','service_correction_allowed',
       'merchant_service_paused','merchant_service_resubmitted','service_edit_resubmitted','report_removed')
     ORDER BY created_at DESC,id DESC LIMIT 1
    ) last_action ON true
    JOIN merchant_members mm ON mm.merchant_id=s.merchant_id
    JOIN verified_merchants m ON m.id=mm.merchant_id
    WHERE s.id=$2 AND mm.user_id=$1 AND mm.role='owner' AND mm.status='active' AND m.status='active'`,[uid,sid]);
   if(!row)return null;
   let reviewResponse='';
   if(row.status==='disabled'&&row.lastAction==='service_disabled'&&row.decision){
    try{
     const decision=JSON.parse(row.decision);
     if(decision.revision===row.review_revision)reviewResponse=decision.response||'';
    }catch{/* Legacy audit rows may contain an empty or plain-text note. */}
   }
   const moderation=row.status==='draft'&&['service_platform_paused','service_correction_allowed'].includes(row.lastAction)
    ?{state:row.lastAction==='service_correction_allowed'?'correction_allowed':'platform_paused',reason:row.decision}:null;
   const reportRemoval=row.status==='disabled'&&row.lastAction==='report_removed'
    ?{state:'report_removed',reason:'平台已根据举报核查结果停止该服务展示。'}:null;
   return {...service(row),reviewResponse,moderation:moderation||reportRemoval};
  },
  async reviewService(sid,status,{revision=null,response='',accountId=null}={}){return wrap(async c=>{
   const merchant=(await c.query('SELECT merchant_id FROM service_catalog WHERE id=$1',[sid])).rows[0]?.merchant_id;
   if(!merchant)return false;
   if(status==='published'&&!(await c.query('SELECT lock_merchant_subject($1) AS current',[merchant])).rows[0].current)return false;
   const locked=(await c.query("SELECT id FROM service_catalog WHERE id=$1 AND merchant_id=$2 AND status='pending_review' FOR UPDATE",[sid,merchant])).rowCount;
   if(!locked)return false;
   const current=(await c.query(`SELECT ${serviceReviewRevision('s')} AS revision FROM service_catalog s WHERE s.id=$1`,[sid])).rows[0].revision;
   if(revision!==null&&revision!==current)return false;
   await c.query('UPDATE service_catalog SET status=$2 WHERE id=$1',[sid,status]);
   await c.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
    VALUES($1,'service',$2,$3,$4)`,['service_'+status,sid,JSON.stringify({revision:current,response}),accountId]);
   await c.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
    SELECT mm.user_id,$3,'请查看原服务及当前展示状态。','merchant-service',$1 FROM merchant_members mm
    JOIN app_users u ON u.id=mm.user_id AND u.status='active'
    WHERE mm.merchant_id=$2 AND mm.status='active' AND mm.role='owner'`,
    [sid,merchant,status==='published'?'商家服务审核通过':'商家服务审核未通过']);
   return true;
  });}
 };
}
module.exports={pgOperations,requireCurrentMerchantSubject};
