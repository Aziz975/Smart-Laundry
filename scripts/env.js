// Creates backend/.env and frontend/.env with random secrets if they do not exist.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const secret = (n) => crypto.randomBytes(n).toString('hex');

export function ensureEnv() {
  const api = path.join(root, 'backend/.env');
  if (!fs.existsSync(api)) {
    const text = fs.readFileSync(`${api}.example`, 'utf8')
      .replace(/^DB_PASSWORD=.*/m, `DB_PASSWORD=${secret(16)}`)
      .replace(/^JWT_SECRET=.*/m, `JWT_SECRET=${secret(32)}`);
    fs.writeFileSync(api, `${text}\n# Root password of the project-local MySQL (scripts/db.js)\nLOCAL_DB_ROOT_PASSWORD=${secret(16)}\n`);
    console.log('Created backend/.env');
  }
  const web = path.join(root, 'frontend/.env');
  if (!fs.existsSync(web)) fs.copyFileSync(`${web}.example`, web);
  return Object.fromEntries(fs.readFileSync(api, 'utf8').split(/\r?\n/)
    .filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}
