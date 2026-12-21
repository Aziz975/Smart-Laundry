// Writes a compressed dump to BACKUP_DIR (default backend/backups) and deletes dumps older than
// BACKUP_KEEP_DAYS (default 14). Run it nightly, and copy the folder to another machine (SRS 17.2).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';
import { config } from '../src/config.js';
import { connectionArgs, env, finished, tool } from './mysql-tools.js';

const dir = process.env.BACKUP_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../backups');
const keepDays = Number(process.env.BACKUP_KEEP_DAYS ?? 14);
const { database } = config.db;

const file = path.join(dir, `${database}-${new Date().toISOString().replace(/[:.]/g, '-')}.sql.gz`);
const partial = `${file}.partial`; // renamed only once complete, so a failed dump never looks like a good one
try {
  if (!(keepDays >= 1)) throw new Error('BACKUP_KEEP_DAYS must be 1 or more');
  fs.mkdirSync(dir, { recursive: true });
  const dump = spawn(tool('mysqldump'),
    [...connectionArgs, '--single-transaction', '--no-tablespaces', '--set-gtid-purged=OFF', database],
    { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  await Promise.all([finished(dump), pipeline(dump.stdout, createGzip(), fs.createWriteStream(partial, { mode: 0o600 }))]);
  fs.renameSync(partial, file);
  console.log(`Backup written: ${file}`);

  const mine = new RegExp(`^${database}-\\d{4}-\\d{2}-\\d{2}T[\\d-]+Z\\.sql\\.gz$`);
  for (const name of fs.readdirSync(dir).filter((f) => mine.test(f))) {
    const old = path.join(dir, name);
    if (Date.now() - fs.statSync(old).mtimeMs > keepDays * 86400000) fs.unlinkSync(old);
  }
} catch (err) {
  fs.rmSync(partial, { force: true });
  console.error(`Backup failed: ${err.message}`);
  process.exitCode = 1;
}
