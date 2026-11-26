'use strict';

const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { transaction } = require('./points-repository');
const { ApiError, text } = require('./rules');
const policy = require('./admin-permissions');

const derive = promisify(scrypt);
const lock = 'citylife-admin-account-directory';
const fields = 'id,username,display_name AS "displayName",role,grants,active,revision';
const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,47}$/;
const fallback = {password_salt:Buffer.alloc(16),password_hash:Buffer.alloc(64)};
const fail = (status, code, message) => { throw new ApiError(status, code, message); };

async function secret(password) {
  if (typeof password !== 'string' || password.length < 16 || password.length > 128) {
    fail(400, 'ADMIN_PASSWORD_LENGTH', '管理员密码长度须为 16–128 个字符');
  }
  const salt = randomBytes(16);
  return [salt, await derive(password, salt, 64)];
}

function assignment(role, grants) {
  if (!Object.hasOwn(policy.roles, role) || !Array.isArray(grants)
      || grants.some(grant => !policy.optionalPermissions.includes(grant))) {
    fail(400, 'INVALID_ADMIN_PERMISSIONS', '管理员角色或附加权限无效');
  }
  return {role,grants:[...new Set(grants)]};
}

async function verify(row, password) {
  const {password_salt:salt,password_hash:hash} = row || fallback;
  const usable = typeof password === 'string' && password.length <= 128;
  const derived = await derive(usable ? password : '', salt, hash.length);
  return timingSafeEqual(derived, hash) && usable && !!row?.active;
}

function adminDirectory(pool) {
  const first = async (client, sql, args = []) => (await client.query(sql, args)).rows[0] || null;
  const audit = (client, actor, target, action) => client.query(
    `INSERT INTO admin_audit_events(action,target_type,target_id,admin_account_id)
     VALUES($1,'admin_account',$2,$3)`, [action,target,actor]);
  const locked = fn => transaction(pool, async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [lock]);
    return fn(client);
  });

  async function insert(client, input, password, actor) {
    const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
    if (!usernamePattern.test(username)) fail(400, 'INVALID_ADMIN_USERNAME', '账号名须为 3–48 个字母、数字、点、下划线或短横线');
    const name = text(input.displayName, 80, 2);
    const access = assignment(input.role, input.grants || []);
    const created = await first(client,
      `INSERT INTO admin_accounts(username,display_name,role,grants,password_salt,password_hash)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(username) DO NOTHING RETURNING ${fields}`,
      [username,name,access.role,access.grants,...password]);
    if (!created) fail(409, 'ADMIN_USERNAME_TAKEN', '该管理员账号已存在');
    await audit(client, actor || created.id, created.id, actor ? 'admin_account_created' : 'admin_account_bootstrap');
    return created;
  }

  return {
    async authenticate(username, password) {
      const normalized = typeof username === 'string' ? username.trim().toLowerCase() : '';
      const row = usernamePattern.test(normalized) ? await first(pool,
        `SELECT ${fields},password_salt,password_hash FROM admin_accounts WHERE username=$1`, [normalized]) : null;
      if (!await verify(row, password)) return null;
      const {password_salt,password_hash,...account} = row;
      return account;
    },
    find: id => first(pool, `SELECT ${fields} FROM admin_accounts WHERE id=$1`, [id]),
    list: async () => (await pool.query(`SELECT ${fields} FROM admin_accounts ORDER BY username`)).rows,
    async bootstrap(input) {
      const password = await secret(input.password);
      return locked(async client => {
        if (await first(client, 'SELECT id FROM admin_accounts LIMIT 1')) {
          fail(409, 'ADMIN_BOOTSTRAP_CLOSED', '已有管理员账号，请通过后台管理权限');
        }
        return insert(client, {...input,role:'superadmin',grants:[]}, password, null);
      });
    },
    async create(input, actor) {
      const password = await secret(input.password);
      return locked(async client => {
        if (!await first(client, "SELECT id FROM admin_accounts WHERE id=$1 AND active AND role='superadmin' AND revision=$2", [actor.id,actor.revision])) {
          fail(403, 'ADMIN_FORBIDDEN', '当前账号已失去授权');
        }
        return insert(client, input, password, actor.id);
      });
    },
    async change(id, input, actor) {
      const {role,grants} = assignment(input.role, input.grants);
      const displayName = text(input.displayName, 80, 2);
      if (!Number.isSafeInteger(input.revision) || input.revision < 1 || typeof input.active !== 'boolean') {
        fail(400, 'INVALID_ADMIN_ACCOUNT_CHANGE', '账号状态或版本无效');
      }
      if (id === actor.id && (!input.active || role !== 'superadmin')) {
        fail(409, 'ADMIN_CANNOT_LOCK_SELF', '不可停用或降权当前登录的超级管理员');
      }
      const password = input.password === undefined || input.password === '' ? [null,null] : await secret(input.password);
      return locked(async client => {
        if (!await first(client, "SELECT id FROM admin_accounts WHERE id=$1 AND active AND role='superadmin' AND revision=$2", [actor.id,actor.revision])) {
          fail(403, 'ADMIN_FORBIDDEN', '当前账号已失去授权');
        }
        const account = await first(client, `UPDATE admin_accounts SET display_name=$2,role=$3,grants=$4,active=$5,
         password_salt=COALESCE($6,password_salt),password_hash=COALESCE($7,password_hash),revision=revision+1
         WHERE id=$1 AND revision=$8 RETURNING ${fields}`,
        [id,displayName,role,grants,input.active,...password,input.revision]);
        if (!account) fail(409, 'ADMIN_ACCOUNT_CHANGED', '账号已变更，请刷新后重试');
        await audit(client, actor.id, account.id, input.active ? 'admin_account_updated' : 'admin_account_disabled');
        return account;
      });
    }
  };
}

module.exports = { adminDirectory };
