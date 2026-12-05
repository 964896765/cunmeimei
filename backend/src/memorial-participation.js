"use strict";
const { createHash, randomBytes } = require("node:crypto");
const { transaction } = require("./points-repository");
const { text, uuid } = require("./rules");
const { redact, signals } = require("./trust-policy");
const { fail, revision } = require("./memorial-policy");
const digest = (token) => createHash("sha256").update(token).digest("hex");
const unavailable = () => fail("MEMORIAL_NOT_FOUND", "纪念馆或授权已不可用", 404);
const approvedHall = `JOIN app_users o ON o.id=h.owner_id AND o.status='active'
 JOIN memorial_authorizations a ON a.id=h.authorization_id AND a.hall_id=h.id AND a.status='verified' AND a.subject_hash=h.subject_hash`;
const memberAccess = `(h.owner_id=$2 OR EXISTS(SELECT 1 FROM memorial_members m JOIN app_users u ON u.id=m.user_id
  WHERE m.hall_id=h.id AND m.user_id=$2 AND u.status='active' AND m.revoked_at IS NULL AND m.authorization_id=h.authorization_id))`;
const publicAccess = "EXISTS(SELECT 1 FROM public_memorial_eligibility e WHERE e.id=h.id)";
const commentFields = 'id,hall_id AS "hallId",body,audience,status,revision,response,created_at AS "createdAt"';
function commentPage(rows) {
  return { items: rows.slice(0,20), hasMore: rows.length > 20 };
}

function attachMemorialParticipation(repo, pool, {active, lockHall, audit, publicValue}) {
  async function access(client, id, uid, audience, enabled, lock = false) {
    if (audience === "public" && !enabled) unavailable();
    const condition = audience === "public" ? publicAccess : memberAccess;
    const args = audience === "public" ? [id] : [id, uid];
    const {rows} = await client.query(`SELECT h.* FROM memorial_halls h ${approvedHall}
     WHERE h.id=$1 AND h.status='published' AND ${condition}`+(lock?' FOR SHARE OF h':''), args);
    return rows[0] || unavailable();
  }
  repo.memorialIssueInvite = (uid, id) => transaction(pool, async client => {
    const hall = await lockHall(client, uid, id);
    await access(client, id, uid, "members", false);
    const {rows:[{count}]} = await client.query(`SELECT count(*)::int AS count FROM (
      SELECT 1 FROM memorial_member_invites WHERE hall_id=$1 AND authorization_id=$2 AND expires_at>now() AND redeemed_at IS NULL AND revoked_at IS NULL
      UNION ALL SELECT 1 FROM memorial_members WHERE hall_id=$1 AND authorization_id=$2 AND revoked_at IS NULL
    ) capacity`, [id, hall.authorization_id]);
    if (count >= 20) fail("MEMORIAL_MEMBER_LIMIT", "请撤销过期或无需保留的授权后再邀请", 409);
    const token = randomBytes(18).toString("base64url");
    const {rows:[invite]} = await client.query(`INSERT INTO memorial_member_invites(hall_id,authorization_id,secret_digest,expires_at)
      VALUES($1,$2,$3,clock_timestamp()+interval '24 hours') RETURNING expires_at AS "expiresAt"`, [id,hall.authorization_id,digest(token)]);
    await audit(client,hall,"member_invite_created",uid);
    return {token,...invite};
  });
  repo.memorialAcceptInvite = (uid, token) => transaction(pool, async client => {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{24}$/.test(token)) unavailable();
    await active(client, uid);
    const hash = digest(token);
    const {rows:[invitation]} = await client.query("SELECT hall_id FROM memorial_member_invites WHERE secret_digest=$1", [hash]);
    if (!invitation) unavailable();
    const {rows:[hall]} = await client.query(`SELECT h.* FROM memorial_halls h ${approvedHall}
      WHERE h.id=$1 AND h.status='published' FOR UPDATE OF h`, [invitation.hall_id]);
    if (!hall || hall.owner_id === uid) unavailable();
    const result = await client.query(`UPDATE memorial_member_invites SET redeemed_at=clock_timestamp()
      WHERE secret_digest=$1 AND authorization_id=$2 AND expires_at>clock_timestamp() AND redeemed_at IS NULL AND revoked_at IS NULL`,[hash,hall.authorization_id]);
    if (!result.rowCount) unavailable();
    await client.query(`INSERT INTO memorial_members(hall_id,user_id,authorization_id) VALUES($1,$2,$3)
      ON CONFLICT(hall_id,user_id) DO UPDATE SET authorization_id=excluded.authorization_id,granted_at=clock_timestamp(),revoked_at=NULL`,[hall.id,uid,hall.authorization_id]);
    await audit(client,hall,"member_invite_accepted",uid);
    return {hallId:hall.id};
  });
  repo.memorialManageMembers = (uid,id) => transaction(pool, async client => {
    const hall = await lockHall(client,uid,id);
    const {rows:members} = await client.query(`SELECT m.user_id AS id, m.granted_at AS "grantedAt", u.status='active' AS active
      FROM memorial_members m JOIN app_users u ON u.id=m.user_id
      WHERE m.hall_id=$1 AND m.authorization_id=$2 AND m.revoked_at IS NULL ORDER BY m.granted_at DESC,m.user_id`,[id,hall.authorization_id]);
    const {rows:invites} = await client.query(`SELECT id,created_at AS "createdAt",expires_at AS "expiresAt" FROM memorial_member_invites
      WHERE hall_id=$1 AND authorization_id=$2 AND expires_at>now() AND redeemed_at IS NULL AND revoked_at IS NULL ORDER BY created_at DESC,id`,[id,hall.authorization_id]);
    return {members,invites};
  });
  repo.memorialRevokeMember = (uid,id,type,target) => transaction(pool, async client => {
    if (!uuid(target)) unavailable();
    const hall = await lockHall(client,uid,id);
    const sql = type==="members" ? ["memorial_members","user_id",""] : ["memorial_member_invites","id"," AND redeemed_at IS NULL"];
    const result = await client.query(`UPDATE ${sql[0]} SET revoked_at=clock_timestamp()
      WHERE hall_id=$1 AND ${sql[1]}=$2 AND revoked_at IS NULL${sql[2]}`,[id,target]);
    if (result.rowCount) await audit(client,hall,type==="members"?"member_revoked":"member_invite_revoked",uid,target);
    return {ok:true};
  });
  repo.memorialSharedList = async (uid,offset) => {
    const {rows} = await pool.query(`SELECT h.id,h.payload->>'name' AS name FROM memorial_halls h ${approvedHall}
      JOIN memorial_members m ON m.hall_id=h.id AND m.user_id=$1 AND m.authorization_id=h.authorization_id AND m.revoked_at IS NULL
      JOIN app_users u ON u.id=m.user_id AND u.status='active'
      WHERE h.status='published' ORDER BY m.granted_at DESC,h.id DESC LIMIT 21 OFFSET $2`,[uid,offset]);
    return commentPage(rows);
  };
  repo.memorialSharedHall = async (uid,id) => ({...publicValue(await access(pool,id,uid,"members",false)),portraitUrl:""});
  repo.memorialReadComments = (uid,id,audience,enabled,offset) => transaction(pool,async client=>{
    const hall = await access(client,id,uid,audience,enabled,true);
    const {rows} = await client.query(`SELECT c.id,c.body,c.created_at AS "createdAt" FROM memorial_comments c
      JOIN app_users u ON u.id=c.user_id AND u.status='active'
      WHERE c.hall_id=$1 AND c.authorization_id=$2 AND c.audience=$3 AND c.status='approved'
      AND ($3='public' OR c.user_id=$5 OR c.user_id=$6 OR EXISTS(SELECT 1 FROM memorial_members m WHERE m.hall_id=c.hall_id
       AND m.user_id=c.user_id AND m.authorization_id=c.authorization_id AND m.revoked_at IS NULL))
      ORDER BY c.created_at DESC,c.id DESC LIMIT 21 OFFSET $4`,[id,hall.authorization_id,audience,offset,uid,hall.owner_id]);
    return commentPage(rows);
  });
  repo.memorialOwnComment = async (uid,id) => {
    const {rows:[item]}=await pool.query("SELECT "+commentFields+" FROM memorial_comments WHERE user_id=$1 AND id=$2",[uid,id]);
    return item || unavailable();
  };
  repo.memorialOwnComments = async(uid,offset) => commentPage((await pool.query(
    "SELECT "+commentFields+" FROM memorial_comments WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET $2",[uid,offset])).rows);
  repo.memorialPostComment = (uid,id,audience,enabled,input) => transaction(pool, async client=>{
    const body=text(input.body,500,2),key=text(input.clientKey,64,8);
    if (!/^[a-zA-Z0-9_-]+$/.test(key)) fail("MEMORIAL_COMMENT_KEY","留言编号无效");
    if (redact(body)!==body || signals(body).length) fail("MEMORIAL_COMMENT_PRIVATE","请删除个人号码、外部联系方式及支付信息");
    await active(client,uid);
    const hall = await access(client,id,uid,audience,enabled,true);
    const {rows:[existing]} = await client.query("SELECT "+commentFields+" FROM memorial_comments WHERE user_id=$1 AND client_key=$2",[uid,key]);
    if(existing){
      if(existing.hallId!==id||existing.audience!==audience||existing.body!==body)fail("MEMORIAL_COMMENT_CHANGED","留言内容已变更，请重新提交",409);
      return existing;
    }
    const {rows:[{count}]}=await client.query("SELECT count(*)::int AS count FROM memorial_comments WHERE user_id=$1 AND created_at>now()-interval '24 hours'",[uid]);
    if(count>=10)fail("MEMORIAL_COMMENT_LIMIT","今日留言次数已达上限，请明天再试",429);
    const {rows:[comment]}=await client.query(`INSERT INTO memorial_comments(hall_id,user_id,authorization_id,audience,body,client_key)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING `+commentFields,[id,uid,hall.authorization_id,audience,body,key]);
    return comment;
  });
  repo.memorialCommentQueue = async (status,offset) => {
    if (!["pending","approved","rejected","removed"].includes(status)) fail("MEMORIAL_COMMENT_STATE","留言状态无效");
    const {rows}=await pool.query("SELECT "+commentFields+" FROM memorial_comments WHERE status=$1 ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET $2",[status,offset]);
    return commentPage(rows);
  };
  repo.memorialAdminComment = async id => {
    const {rows:[item]}=await pool.query("SELECT "+commentFields+" FROM memorial_comments WHERE id=$1",[id]);
    return item || unavailable();
  };
  repo.memorialReviewComment = (id,input,session,enabled) => transaction(pool,async client=>{
    const response=text(input.response,500,8);
    if(redact(response)!==response) fail("MEMORIAL_COMMENT_PRIVATE","审核答复不能包含个人号码");
    const {rows:[current]}=await client.query("SELECT * FROM memorial_comments WHERE id=$1 FOR UPDATE",[id]);
    if(!current)unavailable();
    const valid={pending:["approved","rejected"],approved:["removed"]}[current.status]||[];
    if(current.revision!==revision(input.revision)||!valid.includes(input.status))
      fail("MEMORIAL_COMMENT_CHANGED","留言已经变化，请重新读取",409);
    if(input.status==="approved"){
      const hall=await access(client,current.hall_id,current.user_id,current.audience,enabled,true);
      if(hall.authorization_id!==current.authorization_id||input.confirmed!==true)
        fail("MEMORIAL_COMMENT_REVIEW","请核对留言内容和授权范围",409);
    }
    const {rows:[item]}=await client.query(`UPDATE memorial_comments SET status=$2,response=$3,revision=revision+1,updated_at=clock_timestamp()
      WHERE id=$1 RETURNING `+commentFields,[id,input.status,response]);
    await client.query(`INSERT INTO admin_audit_events(action,target_type,target_id,notes,admin_account_id)
      VALUES($1,'memorialcomment',$2,$3,$4)`,["comment_"+input.status,id,response,session.accountId||null]);
    await client.query(`INSERT INTO user_notifications(user_id,title,body,target_kind,target_id)
      VALUES($1,'纪念馆留言审核','留言审核状态已更新，请查看本人记录。','memorial-comment',$2)`,[current.user_id,id]);
    return item;
  });
}
module.exports={attachMemorialParticipation};
