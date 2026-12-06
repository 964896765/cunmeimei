'use strict';

const {ApiError,uuid}=require('./rules');
const {requirePermission}=require('./admin-permissions');
const page=require('./cursor-page');

const wechatStates=['','unattempted','sending','sent','rejected','unknown'];
const smsStates=['','sending','sent','unknown','failed','superseded','consumed','locked'];
const purposes=['','signin','bind','change_old'];
function filters(url){
 const params=url.searchParams,channel=params.get('channel')||'inbox',kind=params.get('kind')||'';
 const state=params.get('state')||'',read=params.get('read')||'',q=(params.get('q')||'').trim().toLowerCase();
 const valid=channel==='sms'
  ?purposes.includes(kind)&&smsStates.includes(state)&&!read&&!q
  :channel==='inbox'&&(!kind||/^[a-z][a-z0-9-]{0,29}$/.test(kind))&&wechatStates.includes(state)&&
   ['', 'read','unread'].includes(read)&&(!q||uuid(q));
 if(!valid)throw new ApiError(400,'INVALID_MESSAGE_RECEIPT_FILTER','消息类型、状态或编号无效');
 return {channel,kind,state,read,q};
}

function attach(repo,pool){
 repo.adminMessageReceipts=async(url,session)=>{
  requirePermission(session,'system');
  const {channel,kind,state,read,q}=filters(url),opts=page.options(url);
  const cursor=[opts.before?.t||null,opts.before?.id||null,opts.size+1];
  if(channel==='sms'){
   const {rows}=await pool.query(`SELECT id,created_at::text AS "_cursorTime",created_at AS "createdAt",
    purpose,state,attempts,expires_at AS "expiresAt" FROM sms_challenges
    WHERE ($1::timestamptz IS NULL OR (created_at,id)<($1,$2::uuid))
    AND ($4='' OR purpose=$4) AND ($5='' OR state=$5)
    ORDER BY created_at DESC,id DESC LIMIT $3`,[...cursor,kind,state]);
   const result=page.pack(rows,opts);
   return {...result,items:result.items.map(({id,...item})=>item)};
  }

  const {rows}=await pool.query(`SELECT n.id,n.created_at AS "createdAt",n.created_at::text AS "_cursorTime",
   n.target_kind AS kind,n.read_at AS "readAt",d.state AS "wechatState",d.topic AS "wechatTopic",
   d.provider_code AS "providerCode",d.claimed_at AS "claimedAt",d.finished_at AS "finishedAt",d.retry_count AS "retryCount",
   CASE WHEN $9::boolean AND n.target_kind='charity' AND EXISTS(SELECT 1 FROM charity_requests r WHERE r.id=n.target_id)
     THEN 'charity-request'
    WHEN $9::boolean AND n.target_kind IN ('charity-donation','charity-volunteer') AND EXISTS(
     SELECT 1 FROM charity_participations c WHERE c.id=n.target_id AND n.target_kind='charity-'||c.kind)
     THEN 'charity-participation'
    WHEN ma.id IS NOT NULL THEN 'merchant-application'
    WHEN pr.id IS NOT NULL THEN 'privacy-request'
    WHEN ta.id IS NOT NULL THEN 'trust-action'
    WHEN ap.id IS NOT NULL THEN 'trust-appeal'
    WHEN $8::boolean THEN CASE
    WHEN n.target_kind='merchant-service' AND EXISTS(SELECT 1 FROM service_catalog s WHERE s.id=n.target_id AND NOT s.is_test)
     THEN 'service'
    WHEN n.target_kind IN ('booking','merchant-booking-record') AND EXISTS(
     SELECT 1 FROM booking_requests b JOIN service_catalog s ON s.id=b.service_id WHERE b.id=n.target_id AND NOT s.is_test)
     THEN 'booking'
    WHEN n.target_kind IN ('publication-record','publication-expiry','industry') AND EXISTS(
     SELECT 1 FROM publications p WHERE p.id=n.target_id AND NOT p.is_test)
     THEN 'publication'
    WHEN n.target_kind='businesscase' AND EXISTS(SELECT 1 FROM business_cases b
     LEFT JOIN publications p ON p.id=b.publication_id LEFT JOIN booking_requests r ON r.id=b.booking_id
     LEFT JOIN service_catalog s ON s.id=r.service_id WHERE b.id=n.target_id AND NOT coalesce(p.is_test,s.is_test,false))
     THEN 'businesscase'
    WHEN n.target_kind='memorial-record' AND EXISTS(SELECT 1 FROM memorial_halls h WHERE h.id=n.target_id AND h.status<>'deleted'
     AND EXISTS(SELECT 1 FROM memorial_submissions s WHERE s.hall_id=h.id))
     THEN 'memorial'
    WHEN n.target_kind='report-record' AND (
     EXISTS(SELECT 1 FROM content_reports r WHERE r.id=n.target_id) OR EXISTS(SELECT 1 FROM industry_reports r WHERE r.id=n.target_id)
     OR EXISTS(SELECT 1 FROM home_content_reports r WHERE r.id=n.target_id) OR EXISTS(SELECT 1 FROM memorial_reports r WHERE r.id=n.target_id))
     THEN 'report'
    END END AS "recordType",n.target_id AS "targetId",coalesce(ta.user_id,ap.user_id) AS "recordUserId"
   FROM user_notifications n LEFT JOIN wechat_notice_deliveries d ON d.notification_id=n.id
   LEFT JOIN merchant_applications ma ON $10::boolean AND n.target_kind='merchant'
    AND ma.id=n.target_id AND ma.user_id=n.user_id AND NOT ma.is_test
   LEFT JOIN privacy_requests pr ON $11::boolean AND n.target_kind='privacy'
    AND pr.id=n.target_id AND pr.user_id=n.user_id
   LEFT JOIN trust_actions ta ON $8::boolean AND n.target_kind='trust-action'
    AND ta.id=n.target_id AND ta.user_id=n.user_id AND ta.action IN ('risk_normal','risk_severe','risk_suspicious')
   LEFT JOIN trust_appeals ap ON $8::boolean AND n.target_kind='trust-appeal'
    AND ap.id=n.target_id AND ap.user_id=n.user_id
   WHERE (n.created_at>=now()-interval '30 days' OR ($7::uuid IS NOT NULL
    AND (n.id=$7 OR n.target_id=$7) AND (ma.id IS NOT NULL OR pr.id IS NOT NULL OR ta.id IS NOT NULL OR ap.id IS NOT NULL
      OR $9::boolean AND n.target_kind IN ('charity','charity-donation','charity-volunteer'))))
    AND ($1::timestamptz IS NULL OR (n.created_at,n.id)<($1,$2::uuid))
    AND ($4='' OR n.target_kind=$4)
    AND ($5='' OR coalesce(d.state,'unattempted')=$5)
    AND ($6='' OR (n.read_at IS NOT NULL)=($6='read'))
    AND ($7::uuid IS NULL OR n.id=$7 OR ma.id=$7 OR pr.id=$7 OR ta.id=$7 OR ap.id=$7 OR $8::boolean AND n.target_id=$7
     AND n.target_kind IN ('merchant-service','booking','merchant-booking-record','report-record','publication-record','publication-expiry','industry','businesscase','memorial-record')
     OR $9::boolean AND n.target_id=$7 AND n.target_kind IN ('charity','charity-donation','charity-volunteer'))
   ORDER BY n.created_at DESC,n.id DESC LIMIT $3`,[...cursor,kind,state,read,q||null,session.permissions.includes('operations'),session.permissions.includes('charity'),
   !!session.accountId&&session.permissions.some(perm=>perm==='operations'||perm==='qualification'),
   !!session.accountId&&session.permissions.includes('privacy')]);
  return page.pack(rows.map(({recordType,targetId,recordUserId,...row})=>({
   ...row,record:recordType?{type:recordType,id:targetId,...(recordUserId?{userId:recordUserId}:{})}:null
  })),opts);
 };
}

module.exports={attach};
