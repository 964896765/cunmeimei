'use strict';
const { timingSafeEqual } = require('node:crypto');
const { transaction } = require('./points-repository');
const { ApiError } = require('./rules');
const {defaults} = require('./sms-limits');
const finalRejections = new Set(['ACCOUNT_CLOSED','ACCOUNT_INACTIVE','PHONE_ALREADY_LINKED','PHONE_REVIEW_REQUIRED',
 'SESSION_EXPIRED','SMS_CHANGE_REQUIRED','SMS_CODE_STALE']);

function attachSmsRepository(repo, pool) {
  const tx = fn => transaction(pool, fn);
  repo.reserveSms = (challenge, budget=defaults, {session,openid}={}) => tx(async client => {
    // Count committed reservations across all API instances, even if provider delivery is unknown.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('sms:global:'||current_schema(),0))");
    const capacity = await client.query(
      `SELECT
        EXISTS(SELECT 1 FROM sms_challenges WHERE created_at>now()-interval '1 hour' LIMIT 1 OFFSET $1) AS hourly,
        EXISTS(SELECT 1 FROM sms_challenges WHERE created_at>now()-interval '24 hours' LIMIT 1 OFFSET $2) AS daily,
        EXISTS(SELECT 1 FROM sms_challenges WHERE state='sending' AND created_at>now()-interval '30 seconds'
          LIMIT 1 OFFSET $3) AS busy`, [budget.hourly-1,budget.daily-1,budget.parallel-1],
    );
    if (capacity.rows[0].hourly || capacity.rows[0].daily) {
      throw new ApiError(429,'SMS_GLOBAL_BUDGET','短信服务暂达发送上限，请稍后重试或使用微信登录');
    }
    if (capacity.rows[0].busy) throw new ApiError(429,'SMS_SEND_BUSY','短信服务繁忙，请稍后重试');
    const limits = [
      ['phone_digest', challenge.phone, 60, 1],
      ['phone_digest', challenge.phone, 86400, 5],
      ['device_digest', challenge.device, 3600, 8],
      ['network_digest', challenge.network, 3600, 24],
    ];
    if (challenge.account) limits.push(['account_digest', challenge.account, 3600, 8]);
    const keys = new Set(limits.map(([column, value]) => `sms:${column}:${value}`));
    for (const key of [...keys].sort()) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [key]);
    }
    for (const [column, value, seconds, limit] of limits) {
      const result = await client.query(
        `SELECT 1 FROM sms_challenges WHERE ${column}=$1
         AND created_at>now()-$2::int*interval '1 second' LIMIT 1 OFFSET $3`,
        [value, seconds, limit - 1],
      );
      if (result.rowCount) throw new ApiError(429, 'SMS_RATE_LIMIT', '短信请求过于频繁，请稍后重试');
    }
    await client.query(
      `UPDATE sms_challenges SET state='superseded',code_digest=NULL
       WHERE phone_digest=$1 AND purpose=$2 AND session_digest=$3 AND device_digest=$4
         AND state IN ('sending','sent','unknown')`,
      [challenge.phone, challenge.purpose, challenge.session, challenge.device],
    );
    let account;
    if(session){
      account=(await client.query(`SELECT u.phone_binding_revision FROM app_users u
        JOIN app_sessions s ON s.user_id=u.id WHERE u.id=$1 AND s.token_sha256=$2 AND s.expires_at>now() AND u.status='active'`,
        [session.uid,session.hash])).rows[0];
      if(!account)throw new ApiError(401,'SESSION_EXPIRED','登录已过期，请重新登录后获取验证码');
    } else if(openid) {
      const fingerprint=require('./account-lifecycle').identityFingerprint('wechat_miniapp',openid);
      if((await client.query('SELECT 1 FROM closed_identity_fingerprints WHERE fingerprint=$1',[fingerprint])).rowCount){
        throw new ApiError(403,'ACCOUNT_CLOSED','该登录身份对应的账号已注销，无法自动恢复');
      }
      account=(await client.query(`SELECT u.status,u.phone_binding_revision FROM app_identities i
        JOIN app_users u ON u.id=i.user_id WHERE i.provider='wechat_miniapp' AND i.provider_id=$1`,[openid])).rows[0];
      if(account&&account.status!=='active')throw new ApiError(403,'ACCOUNT_INACTIVE','账号已关闭或受限');
    }
    await client.query(
      `INSERT INTO sms_challenges(id,purpose,phone_digest,device_digest,network_digest,
        account_digest,session_digest,code_digest,state,account_phone_revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'sending',$9)`,
      [challenge.id,challenge.purpose,challenge.phone,challenge.device,challenge.network,
        challenge.account,challenge.session,challenge.codeDigest,account?.phone_binding_revision??0],
    );
  });

  repo.finishSms = (id, state) => pool.query(
    `UPDATE sms_challenges SET state=$2,code_digest=CASE WHEN $2='failed' THEN NULL ELSE code_digest END
     WHERE id=$1 AND state='sending'`, [id, state],
  );

  repo.consumeSms = async (checks, apply) => {
    const outcome = await tx(async client => {
      const rows = (await client.query(
        `SELECT *,expires_at>clock_timestamp() AS valid_time FROM sms_challenges
         WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [checks.map(check => check.id)],
      )).rows;
      const accountRevision=rows[0]?.account_phone_revision;
      if(!Number.isInteger(accountRevision)||rows.some(row=>row.account_phone_revision!==accountRevision))return {};
      for (const check of checks) {
        const row = rows.find(value => value.id === check.id);
        if (!row || !row.valid_time || !['sending','sent','unknown'].includes(row.state)
            || row.purpose !== check.purpose || row.phone_digest !== check.phone
            || row.device_digest !== check.device || row.session_digest !== check.session
            || row.account_digest !== check.account) return {};
        if (!timingSafeEqual(Buffer.from(row.code_digest,'hex'), Buffer.from(check.codeDigest,'hex'))) {
          await client.query(
            `UPDATE sms_challenges SET attempts=attempts+1,
             state=CASE WHEN attempts=4 THEN 'locked' ELSE state END,
             code_digest=CASE WHEN attempts=4 THEN NULL ELSE code_digest END WHERE id=$1`,
            [check.id],
          );
          return {};
        }
      }
      await client.query(
        `UPDATE sms_challenges SET state='consumed',code_digest=NULL WHERE id=ANY($1::uuid[])`,
        [checks.map(check => check.id)],
      );
      // Consume a proved code even if the identity operation is rejected. Roll back the identity writes alone.
      await client.query('SAVEPOINT sms_identity');
      try {
        const result = await apply(client,accountRevision);
        await client.query('RELEASE SAVEPOINT sms_identity');
        return {result};
      } catch (error) {
        if (!(error instanceof ApiError) || !finalRejections.has(error.code)) throw error;
        await client.query('ROLLBACK TO SAVEPOINT sms_identity');
        return {error};
      }
    });
    if(outcome.error)throw outcome.error;
    return outcome.result;
  };

  repo.purgeSms = async () => tx(async client => {
    await client.query(
      `UPDATE sms_challenges SET state='locked',code_digest=NULL
       WHERE expires_at<=now() AND code_digest IS NOT NULL`,
    );
    const result = await client.query("DELETE FROM sms_challenges WHERE created_at<now()-interval '25 hours'");
    return { removed: result.rowCount };
  });
}

module.exports = { attachSmsRepository };
