'use strict';

const { ApiError } = require('./rules');
const roles = Object.freeze({
  superadmin: ['operations', 'qualification', 'privacy', 'evidence', 'charity', 'analytics', 'system'],
  operator: ['operations','analytics'],
  verifier: ['qualification']
});
const optionalPermissions = ['privacy', 'evidence', 'charity','analytics','system'];
function permissionsFor(role, grants = []) {
  if (!Object.hasOwn(roles, role)) return [];
  if (!Array.isArray(grants) || grants.some((x) => !optionalPermissions.includes(x)))
    throw Error('INVALID_ADMIN_PERMISSIONS');
  return [...new Set([...roles[role], ...grants])];
}
function hasRole(role, expected) {
  return role === expected || role === 'superadmin';
}
function requirePermission(session, permission) {
  if (!session.permissions.includes(permission))
    throw new ApiError(403, 'ADMIN_FORBIDDEN', '当前管理账号未获此项权限');
}
const credentialKinds = ['qualification', 'merchant', 'advertiser', 'industrycredential', 'memorialauth'];
function taskPermission(kind) {
  if (credentialKinds.includes(kind)) return 'qualification';
  if (kind === 'operations') return 'system';
  if (kind === 'privacy') return 'privacy';
  if (['charityrequest','charityparticipation'].includes(kind)) return 'charity';
  return 'operations';
}
// Every admin route must have an explicit method and path entry. New routes fail closed.
const routes = [
  ['GET', /^\/admin\/api\/charity\/(institutions|projects|requests|participations|report|referral-options|(?:requests|participations)\/[0-9a-f-]{36}\/receipts|projects\/[0-9a-f-]{36}\/ballots)$/i, 'charity'],
  ['POST', /^\/admin\/api\/charity\/(institutions|projects|projects\/[0-9a-f-]{36}\/(institution|ledger|close|volunteer-intake|statement-preview|statement-publish|verification|publication)|(?:requests|ballots|participations)\/[0-9a-f-]{36}\/review)$/i, 'charity'],
  ['PUT', /^\/admin\/api\/charity\/institutions\/[0-9a-f-]{36}$/i, 'charity'],
  ['GET', /^\/admin\/api\/accounts$/, 'administrator-management'],
  ['GET', /^\/admin\/api\/trust\/classification\/C\d{2}G\d{2}S\d{2}$/, 'session'],
  ['POST', /^\/admin\/api\/accounts$/, 'administrator-management'],
  ['PUT', /^\/admin\/api\/accounts\/[0-9a-f-]{36}$/i, 'administrator-management'],
  ['GET', /^\/admin\/api\/trust\/users\/[0-9a-f-]{36}\/qualification$/i, 'qualification'],
  ['GET', /^\/admin\/api\/trust\/users\/[0-9a-f-]{36}$/i, 'qualification-or-operations'],
  ['GET', /^\/admin\/api\/trust\/users\/[0-9a-f-]{36}\/governance$/i, 'operations'],
  ['GET', /^\/admin\/api\/memorial\/queue$/, 'qualification-or-operations'],
  ['GET', /^\/admin\/api\/memorial\/comments(?:\/[0-9a-f-]{36})?$/i, 'operations'],
  ['POST', /^\/admin\/api\/memorial\/comments\/[0-9a-f-]{36}$/i, 'operations'],
  ['GET', /^\/admin\/api\/memorial\/(?:authorizations|proofs)\/[0-9a-f-]{36}$/i, 'qualification'],
  ['POST', /^\/admin\/api\/memorial\/authorizations\/[0-9a-f-]{36}$/i, 'qualification'],
  ['GET', /^\/admin\/api\/memorial\/halls\/[0-9a-f-]{36}$/i, 'operations'],
  ['GET', /^\/admin\/api\/memorial\/halls\/[0-9a-f-]{36}\/portrait$/i, 'operations'],
  ['POST', /^\/admin\/api\/memorial\/halls\/[0-9a-f-]{36}\/public-review$/i, 'operations'],
  ['POST', /^\/admin\/api\/memorial\/(?:halls|reports)\/[0-9a-f-]{36}$/i, 'operations'],
  ['GET', /^\/admin\/api\/publication-records\/[0-9a-f-]{36}$/i, 'operations'],
  [
    'GET',
    /^\/admin\/api\/(session|catalog|trust\/classification|stats|trust|queue|workbench)$/,
    'session'
  ],
  ['POST', /^\/admin\/api\/logout$/, 'session'],
  ['GET', /^\/admin\/api\/report-records(?:\/[0-9a-f-]{36})?$/i, 'operations'],
  ['GET', /^\/admin\/api\/workbench\/[a-z]+\/[0-9a-f-]{36}$/i, 'task'],
  ['POST', /^\/admin\/api\/workbench\/[a-z]+\/[0-9a-f-]{36}\/assignment$/i, 'task'],
  ['GET', /^\/admin\/api\/analytics$/, 'analytics'],
  ['GET', /^\/admin\/api\/platform\/(?:records\/[a-z]+|audit|search)$/, 'session'],
  ['GET', /^\/admin\/api\/platform\/messages(?:\/receipts)?$/, 'system'],
  ['GET', /^\/admin\/api\/platform\/announcements$/, 'administrator-management'],
  ['POST', /^\/admin\/api\/platform\/announcements\/(?:preview|[0-9a-f-]{36}\/publish)$/i, 'administrator-management'],
  ['GET', /^\/admin\/api\/workspace\/(users|merchants|content|community|services|charity|memorial|business|governance)$/, 'session'],
  ['GET', /^\/admin\/api\/settings(?:\/history)?$/, 'administrator-management'],
  ['GET', /^\/admin\/api\/governance\/(?:brand|agreements|materials|wechat)$/, 'administrator-management'],
  ['POST', /^\/admin\/api\/governance\/(?:brand|agreements|materials|wechat)$/, 'administrator-management'],
  ['GET', /^\/admin\/api\/governance\/visits$/, 'analytics'],
  ['POST', /^\/admin\/api\/settings$/, 'administrator-management'],
  ['GET', /^\/admin\/api\/platform\/bookings\/[0-9a-f-]{36}\/history$/i, 'operations'],
  ['POST', /^\/admin\/api\/platform\/bookings\/[0-9a-f-]{36}\/cancel$/i, 'operations'],
  ['POST', /^\/admin\/api\/platform\/services\/[0-9a-f-]{36}\/(?:pause|allow-correction)$/i, 'operations'],
  ['GET', /^\/admin\/api\/platform\/services\/[0-9a-f-]{36}\/receipts$/i, 'operations'],
  ['GET', /^\/admin\/api\/system\/(?:status|history|alerts|alerts\/[0-9a-f-]{36}|requests)$/i, 'system'],
  ['POST', /^\/admin\/api\/system\/alerts\/[0-9a-f-]{36}$/i, 'system'],
  ['GET', /^\/admin\/api\/system\/requests\/[0-9a-f-]{36}$/i, 'system'],
  ['POST', /^\/admin\/api\/system\/requests(?:\/[0-9a-f-]{36}\/cancel)?$/i, 'administrator-management'],
  ['POST', /^\/admin\/api\/operations\/run$/, 'system'],
  ['GET', /^\/admin\/api\/operations\/health$/, 'system'],
  ['GET', /^\/admin\/api\/workbench\/(?:history|rechecks)$/, 'session'],
  ['GET', /^\/admin\/api\/workbench\/[a-z]+\/[0-9a-f-]{36}\/recheck$/i, 'task'],
  ['POST', /^\/admin\/api\/workbench\/[a-z]+\/[0-9a-f-]{36}\/recheck$/i, 'task'],
  ['GET', /^\/admin\/api\/notifications$/, 'session'],
  ['POST', /^\/admin\/api\/notifications\/[0-9a-f-]{36}\/read$/i, 'session'],
  ['GET', /^\/admin\/api\/privacy-requests(?:\/[0-9a-f-]{36}(?:\/receipts)?)?$/i, 'privacy'],
  ['POST', /^\/admin\/api\/privacy-requests\/[0-9a-f-]{36}(?:\/execute-closure)?$/i, 'privacy'],
  ['GET', /^\/admin\/api\/(?:reports|trust\/risks)\/[0-9a-f-]{36}\/evidence$/i, 'evidence'],
  ['GET', /^\/admin\/api\/licenses\/[0-9a-f-]{36}$/i, 'qualification'],
  ['POST', /^\/admin\/api\/approve-merchant$/, 'qualification'],
  ['GET', /^\/admin\/api\/merchant-renewals$/, 'qualification'],
  ['GET', /^\/admin\/api\/merchant-applications(?:\/[0-9a-f-]{36}(?:\/receipts)?)?$/i, 'qualification-or-operations'],
  ['POST', /^\/admin\/api\/merchant-applications\/[0-9a-f-]{36}\/(?:offline-evidence|renewal|qualification-revocation|qualification-reinstatement)$/i, 'qualification'],
  [
    'POST',
    /^\/admin\/api\/trust\/users\/[0-9a-f-]{36}\/(?:identity|phone|qualification)$/i,
    'qualification'
  ],
  ['GET', /^\/admin\/api\/industry\/credentials(?:\/[0-9a-f-]{36})?$/i, 'qualification'],
  ['POST', /^\/admin\/api\/industry\/credentials\/[0-9a-f-]{36}$/i, 'qualification'],
  ['GET', /^\/admin\/api\/home-advertisers$/, 'qualification-or-operations'],
  ['POST', /^\/admin\/api\/home-advertisers\/[0-9a-f-]{36}$/i, 'qualification'],
  ['GET', /^\/admin\/api\/media\/[0-9a-f-]{36}$/i, 'qualification-or-operations'],
  [
    'GET',
    /^\/admin\/api\/(?:comments|points\/rules|points\/users\/[0-9a-f-]{36})$/i,
    'operations'
  ],
  [
    'POST',
    /^\/admin\/api\/(?:regions|regions\/status|categories\/status|review|review-service|review-report|comments\/review|emergency-remove)$/,
    'operations'
  ],
  ['GET', /^\/admin\/api\/map-locations(?:\/[0-9a-f-]{36})?$/i, 'operations'],
  ['GET', /^\/admin\/api\/map-locations\/overview$/, 'operations'],
  ['POST', /^\/admin\/api\/map-locations\/(?:[0-9a-f-]{36}\/withdraw|geocoder-check)$/i, 'operations'],
  ['PUT', /^\/admin\/api\/map-locations\/[0-9a-f-]{36}$/i, 'operations'],
  [
    'POST',
    /^\/admin\/api\/trust\/(?:users\/[0-9a-f-]{36}\/risk|risks\/[0-9a-f-]{36}|appeals\/[0-9a-f-]{36})$/i,
    'operations'
  ],
  [
    'POST',
    /^\/admin\/api\/points\/(?:rules\/[a-z0-9_]+|rewards\/[0-9a-f-]{36}\/(?:review|reverse)|appeals\/[0-9a-f-]{36}\/review|users\/[0-9a-f-]{36}\/adjust)$/i,
    'operations'
  ],
  ['GET', /^\/admin\/api\/home-(?:cities|targets|content|reports(?:\/[0-9a-f-]{36})?)$/i, 'operations'],
  [
    'POST',
    /^\/admin\/api\/home-(?:content|advertisers|reports\/[0-9a-f-]{36}|content\/[0-9a-f-]{36}\/review)$/i,
    'operations'
  ],
  ['PUT', /^\/admin\/api\/home-content\/[0-9a-f-]{36}$/i, 'operations'],
  ['GET', /^\/admin\/api\/commerce\/(?:offers|orders|slots|campaigns)$/, 'operations'],
  ['GET', /^\/admin\/api\/commerce\/(?:orders|campaigns)\/[0-9a-f-]{36}$/i, 'operations'],
  ['GET', /^\/admin\/api\/commerce\/advertisers\/[0-9a-f-]{36}$/i, 'qualification'],
  [
    'POST',
    /^\/admin\/api\/commerce\/(?:offers|slots|orders\/[0-9a-f-]{36}|slots\/[0-9a-f-]{36}|campaigns\/[0-9a-f-]{36}\/(?:review|status))$/i,
    'operations'
  ],
  ['PUT', /^\/admin\/api\/commerce\/offers\/[0-9a-f-]{36}$/i, 'operations'],
  ['GET', /^\/admin\/api\/industry\/(?:entries|reports)(?:\/[0-9a-f-]{36})?$/i, 'operations'],
  ['GET', /^\/admin\/api\/industry\/reports\/[0-9a-f-]{36}\/media\/[0-9a-f-]{36}$/i, 'operations'],
  ['POST', /^\/admin\/api\/industry\/(?:entries|reports)\/[0-9a-f-]{36}$/i, 'operations'],
  ['POST', /^\/admin\/api\/industry-services\/[0-9a-f-]{36}\/review$/i, 'operations'],
  ['GET', /^\/admin\/api\/business\/(?:disputes|cases\/[0-9a-f-]{36})$/i, 'operations'],
  ['POST', /^\/admin\/api\/business\/cases\/[0-9a-f-]{36}$/i, 'operations']
];
function authorizeRoute(session, method, pathname) {
  const rule = routes.find(([verb, pattern]) => verb === method && pattern.test(pathname));
  if (!rule) throw new ApiError(403, 'ADMIN_ROUTE_DENIED', '后台接口尚未授权');
  let permission = rule[2];
  if (permission === 'administrator-management') {
    if (session.role !== 'superadmin' || !session.accountId) {
      throw new ApiError(403, 'ADMIN_FORBIDDEN', '需要有效的个人超级管理员账号');
    }
    return permission;
  }
  if (permission === 'task') permission = taskPermission(pathname.split('/')[4]);
  if (permission === 'qualification-or-operations') {
    if (!session.permissions.some((x) => ['qualification', 'operations'].includes(x)))
      requirePermission(session, 'operations');
  } else if (permission !== 'session') requirePermission(session, permission);
  return permission;
}
module.exports = {
  roles,
  optionalPermissions,
  permissionsFor,
  hasRole,
  requirePermission,
  authorizeRoute,
  taskPermission
};
