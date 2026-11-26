'use strict';

const defaults = Object.freeze({hourly:120,daily:500,parallel:12});

function budgets(env = {}) {
  function read(name, fallback, maximum) {
    const raw = env[name];
    if (raw === undefined || raw === '') return fallback;
    if (!/^[1-9][0-9]*$/.test(raw) || Number(raw)>maximum) throw Error(name + ' is invalid');
    return Number(raw);
  }
  const limits = {
    hourly:read('SMS_GLOBAL_HOURLY_BUDGET', defaults.hourly, 10000),
    daily:read('SMS_GLOBAL_DAILY_BUDGET', defaults.daily, 50000),
    parallel:read('SMS_GLOBAL_IN_FLIGHT', defaults.parallel, 64)
  };
  if (limits.parallel>limits.hourly || limits.hourly>limits.daily) throw Error('SMS_BUDGET_ORDER_INVALID');
  return limits;
}

module.exports = {budgets,defaults};
