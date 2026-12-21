import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { db, tx } from '../db.js';
import { badRequest, conflict, unauthorized } from '../utils/errors.js';
import { addDays } from '../utils/time.js';

const COST = config.env === 'test' ? 4 : 12;
const DUMMY_HASH = bcrypt.hashSync('no-such-user', COST);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const hashPassword = (p) => bcrypt.hash(p, COST);

const USER_SQL = `
  SELECT u.id, u.name, u.email, u.phone, u.status, r.name AS role, u.password_hash AS passwordHash,
         COALESCE(c.id, rp.id) AS profileId
    FROM users u JOIN roles r ON r.id = u.role_id
    LEFT JOIN client_profiles c ON c.user_id = u.id
    LEFT JOIN rider_profiles rp ON rp.user_id = u.id
   WHERE u.deleted_at IS NULL AND `;

export const publicUser = ({ id, name, email, phone, role }) => ({ id, name, email, phone, role });

/** Verifies an access token and re-checks the account against the database. */
export async function userFromToken(token) {
  let claims;
  try {
    claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw unauthorized('Your session has expired. Please sign in again.');
  }
  const user = await db.one(`${USER_SQL} u.id = ?`, [Number(claims.sub)]);
  if (!user || user.status !== 'active' || user.role !== claims.role) throw unauthorized();
  delete user.passwordHash;
  return { ...user, tokenExp: claims.exp };
}

export const accessToken = (user) => jwt.sign(
  { role: user.role }, config.jwtSecret, { subject: String(user.id), expiresIn: config.jwtExpiresIn });

export async function issueRefresh(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.q('INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES (?,?,?)',
    [userId, sha256(token), addDays(new Date(), config.refreshDays)]);
  return token;
}

export async function refresh(token) {
  const row = token && await db.one(
    'SELECT user_id FROM refresh_tokens WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > NOW()', [sha256(token)]);
  const user = row && await db.one(`${USER_SQL} u.id = ?`, [row.user_id]);
  if (!user || user.status !== 'active') throw unauthorized();
  return user;
}

export const revokeRefresh = (token) =>
  db.q('UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = ? AND revoked_at IS NULL', [sha256(token)]);

export const revokeAll = (userId) =>
  db.q('UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL', [userId]);

/** Creates a login plus its client or rider profile. */
export async function createUser({ name, email, phone, password, role }) {
  const hash = await hashPassword(password);
  try {
    return await tx(async (t) => {
      const { insertId: id } = await t.q(
        `INSERT INTO users (role_id, name, email, phone, password_hash)
         VALUES ((SELECT id FROM roles WHERE name = ?),?,?,?,?)`, [role, name, email, phone, hash]);
      let profileId = null;
      if (role === 'client') profileId = (await t.q('INSERT INTO client_profiles (user_id) VALUES (?)', [id])).insertId;
      if (role === 'rider') profileId = (await t.q('INSERT INTO rider_profiles (user_id) VALUES (?)', [id])).insertId;
      return { id, name, email, phone, role, profileId };
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw conflict('An account with this email already exists');
    throw err;
  }
}

export async function login(email, password) {
  const user = await db.one(`${USER_SQL} u.email = ?`, [email]);
  // Always run one comparison so response time does not reveal which emails exist.
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw unauthorized('Email or password is incorrect');
  if (user.status !== 'active') throw unauthorized('This account is suspended. Contact the laundry.');
  return user;
}

export async function changePassword(userId, current, next) {
  const row = await db.one('SELECT password_hash FROM users WHERE id = ?', [userId]);
  if (!(await bcrypt.compare(current, row.password_hash))) {
    throw badRequest('Check your current password', { currentPassword: 'This is not your current password' });
  }
  await db.q('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPassword(next), userId]);
  await revokeAll(userId);
}
