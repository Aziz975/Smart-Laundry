// One-time setup: installs packages, starts the database, creates tables and demo data.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ensureEnv, root } from './env.js';

const run = (cmd, dir = '.') => {
  const r = spawnSync(cmd, { cwd: path.join(root, dir), stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
ensureEnv();
run('npm install', 'backend');
run('npm install', 'frontend');
run('node scripts/db.js start');
run('npm run migrate', 'backend');
run('npm run seed', 'backend');
console.log('\nReady. Start everything with: npm run dev');
