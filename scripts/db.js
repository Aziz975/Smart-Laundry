// Runs a project-local MySQL 8 on DB_PORT (default 3307). It never touches a MySQL
// service you already have. Usage: node scripts/db.js start | stop
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ensureEnv, root } from './env.js';

const base = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local/share'), 'smart-laundry');
const data = path.join(base, 'mysql-data');

function findMysqld() {
  const pf = process.env.ProgramFiles || 'C:/Program Files';
  const found = [
    process.env.MYSQLD_PATH,
    ...['8.4', '8.0'].map((v) => path.join(pf, `MySQL/MySQL Server ${v}/bin/mysqld.exe`)),
    '/usr/sbin/mysqld', '/usr/local/bin/mysqld', '/opt/homebrew/bin/mysqld',
  ].find((p) => p && fs.existsSync(p));
  if (!found) throw new Error('MySQL 8 not found. Install it, or set MYSQLD_PATH to mysqld.');
  return found;
}

const driver = () => createRequire(path.join(root, 'backend/package.json'))('mysql2/promise');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(env, user, password) {
  return driver().createConnection({
    host: '127.0.0.1', port: Number(env.DB_PORT), user, password, allowPublicKeyRetrieval: true, // loopback only
  });
}

/** Creates the app user on the project-local server. Safe to repeat. */
async function provision(env) {
  if (env.DB_USER === 'root') {
    throw new Error('Set DB_USER=laundry_app in backend/.env. The app must not connect as root (SRS 17.1).');
  }
  let conn;
  try {
    conn = await connect(env, 'root', env.LOCAL_DB_ROOT_PASSWORD);
  } catch (err) {
    if (err.code !== 'ER_ACCESS_DENIED_ERROR') throw err;
    conn = await connect(env, 'root', ''); // first start: no root password yet
    await conn.query("ALTER USER 'root'@'localhost' IDENTIFIED BY ?", [env.LOCAL_DB_ROOT_PASSWORD]);
  }
  // The app user can reach only this project's databases (and its test copies).
  await conn.query("CREATE USER IF NOT EXISTS ?@'%' IDENTIFIED BY ?", [env.DB_USER, env.DB_PASSWORD]);
  await conn.query("ALTER USER ?@'%' IDENTIFIED BY ?", [env.DB_USER, env.DB_PASSWORD]);
  await conn.query("GRANT ALL ON `smart\\_laundry%`.* TO ?@'%'", [env.DB_USER]);
  await conn.end();
}

/** True when the server is up and usable, false when nothing is listening. */
async function isReady(env) {
  try {
    await (await connect(env, env.DB_USER, env.DB_PASSWORD)).end();
    return true;
  } catch (err) {
    if (err.code === 'ECONNREFUSED') return false;
    if (err.code !== 'ER_ACCESS_DENIED_ERROR' || !fs.existsSync(data) || !env.LOCAL_DB_ROOT_PASSWORD) {
      throw new Error(`Login to the database on port ${env.DB_PORT} failed: ${err.message}`);
    }
    await provision(env);
    await (await connect(env, env.DB_USER, env.DB_PASSWORD)).end(); // prove the login works before saying so
    return true;
  }
}

export async function startDb() {
  const env = ensureEnv();
  if (!['127.0.0.1', 'localhost'].includes(env.DB_HOST)) return; // remote database: nothing to start
  if (await isReady(env)) {
    console.log(`Database running on port ${env.DB_PORT}.`);
    return;
  }
  if (!env.LOCAL_DB_ROOT_PASSWORD) throw new Error('Your configured MySQL is not running. Start it first.');

  const mysqld = findMysqld();
  fs.mkdirSync(base, { recursive: true });
  if (!fs.existsSync(path.join(data, 'mysql.ibd'))) {
    console.log('Preparing the local database (first run only)...');
    const init = spawnSync(mysqld, ['--no-defaults', '--initialize-insecure', `--datadir=${data}`], { encoding: 'utf8' });
    if (init.status !== 0) throw new Error(`MySQL initialise failed:\n${init.stderr}`);
  }
  const log = fs.openSync(path.join(base, 'mysql.log'), 'a');
  spawn(mysqld, ['--no-defaults', `--datadir=${data}`, `--port=${env.DB_PORT}`, '--bind-address=127.0.0.1', '--mysqlx=OFF', '--console',
    // Development server only: skip binary logs and flush to disk once a second.
    '--skip-log-bin', '--innodb-flush-log-at-trx-commit=2'],
    { detached: true, windowsHide: true, stdio: ['ignore', log, log] }).unref();

  for (let i = 0; i < 60; i += 1) {
    await sleep(500);
    if (await isReady(env)) {
      console.log(`Database running on port ${env.DB_PORT}. Data: ${data}`);
      return;
    }
  }
  throw new Error(`MySQL did not start. See ${path.join(base, 'mysql.log')}`);
}

async function stopDb() {
  const env = ensureEnv();
  const conn = await connect(env, 'root', env.LOCAL_DB_ROOT_PASSWORD);
  await conn.query('SHUTDOWN');
  conn.destroy();
  console.log('Database stopped.');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await (process.argv[2] === 'stop' ? stopDb() : startDb());
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
