// Shared by backup.js and restore.js.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';

/** Finds a MySQL command-line tool: MYSQL_BIN, the usual Windows folder, then PATH. */
export function tool(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const pf = process.env.ProgramFiles ?? 'C:/Program Files';
  const dirs = [process.env.MYSQL_BIN, ...['8.4', '8.0'].map((v) => path.join(pf, `MySQL/MySQL Server ${v}/bin`))];
  return dirs.filter(Boolean).map((d) => path.join(d, exe)).find((p) => fs.existsSync(p)) ?? exe;
}

const { host, port, user, password } = config.db;
// TCP, not the local socket, so the configured port is the one that is used.
export const connectionArgs = ['--protocol=TCP', `--host=${host}`, `--port=${port}`, `--user=${user}`];
/** The password travels in the environment, so it never shows in the process list. */
export const env = { ...process.env, MYSQL_PWD: password };

/** Resolves when the child exits cleanly, rejects with its error output otherwise. */
export function finished(child) {
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim() || `Exit code ${code}`))));
  });
}
