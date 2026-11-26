'use strict';

async function summarize(client) {
  const {rows} = await client.query(`
    WITH conflicts AS (
      SELECT count(*)::int AS bindings,count(*) FILTER (WHERE verified_until>now())::int AS current
      FROM verified_phones GROUP BY number_hmac HAVING count(*)>1
    )
    SELECT count(*)::int AS "conflictingGroups",
      coalesce(sum(bindings),0)::int AS "affectedAccounts",
      coalesce(sum(current),0)::int AS "currentlyVerifiedAccounts"
    FROM conflicts`);
  return rows[0];
}

async function main() {
  if (!process.env.DATABASE_URL) throw Error('DATABASE_URL required');
  const {Pool} = require('pg');
  const pool = new Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:5000});
  let client;
  try {
    client = await pool.connect();
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '10s'");
    const summary = await summarize(client);
    await client.query('COMMIT');
    console.log(JSON.stringify(summary));
  } finally {
    client?.release(true);
    await pool.end();
  }
}

if (require.main===module) main().catch(()=>{
  console.error('Phone ownership audit failed; check the database and permissions.');
  process.exitCode=1;
});

module.exports = {summarize};
