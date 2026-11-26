'use strict';

const { Pool } = require('pg');
const { adminDirectory } = require('./admin-accounts');

async function main() {
  const [username,displayName] = process.argv.slice(2);
  if (!process.env.DATABASE_URL || !username || !displayName || process.stdin.isTTY) {
    throw Error('Supply DATABASE_URL, username and display name, and pipe the initial password on stdin');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > 1024) throw Error('Password input is too long');
    chunks.push(chunk);
  }
  const password = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
  const pool = new Pool({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,max:1});
  try {
    const account = await adminDirectory(pool).bootstrap({username,displayName,password});
    console.log('Initial administrator created: ' + account.username);
  } finally { await pool.end(); }
}

main().catch(error => {
  console.error('Administrator bootstrap failed: ' + (error instanceof require('./rules').ApiError ? error.code : 'CHECK_INPUT_AND_MIGRATIONS'));
  process.exitCode = 1;
});
