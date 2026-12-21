// Usage: npm run restore -- <file.sql.gz> <new_database_name>
// Restores into a new, empty database only, so it can never overwrite live data.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';
import { connectionArgs, env, finished, tool } from './mysql-tools.js';

const [file, database] = process.argv.slice(2);
try {
  if (!file || !/^\w{1,64}$/.test(database ?? '')) throw new Error('Usage: npm run restore -- <file.sql.gz> <new_database_name>');
  if (!fs.existsSync(file)) throw new Error(`${file} does not exist`);
  const { database: _live, ...server } = config.db;
  const conn = await mysql.createConnection(server);
  try {
    await conn.query('CREATE DATABASE IF NOT EXISTS ?? CHARACTER SET utf8mb4', [database]);
    const [tables] = await conn.query('SELECT 1 FROM information_schema.tables WHERE table_schema = ? LIMIT 1', [database]);
    if (tables.length) throw new Error(`Database ${database} is not empty. Choose a new name.`);

    const client = spawn(tool('mysql'), [...connectionArgs, database], { env, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    await Promise.all([finished(client), pipeline(fs.createReadStream(file), createGunzip(), client.stdin)]);
    const [[counts]] = await conn.query(
      'SELECT (SELECT COUNT(*) FROM ??.users) AS users, (SELECT COUNT(*) FROM ??.orders) AS orders', [database, database]);
    console.log(`Restored into ${database}: ${counts.users} users, ${counts.orders} orders.`);
  } finally {
    await conn.end();
  }
} catch (err) {
  console.error(`Restore failed: ${err.message}`);
  process.exitCode = 1;
}
