// Starts the database, the API and the web app together. Ctrl+C stops the API and web app.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { root } from './env.js';
import { startDb } from './db.js';

try {
  await startDb();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
for (const [dir, cmd] of [['backend', 'npm run dev'], ['frontend', 'npm run dev']]) {
  spawn(cmd, { cwd: path.join(root, dir), stdio: 'inherit', shell: true });
}
process.on('SIGINT', () => {});
