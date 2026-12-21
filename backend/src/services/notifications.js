import { db } from '../db.js';
import { emitTo } from './realtime.js';

export async function notify(userId, { title, body = '', orderId = null }) {
  const { insertId } = await db.q(
    'INSERT INTO notifications (user_id, order_id, title, body) VALUES (?,?,?,?)', [userId, orderId, title, body]);
  emitTo(`user:${userId}`, 'notification:new', { id: insertId, title, body, orderId, createdAt: new Date(), readAt: null });
}

export async function notifyAdmins(message) {
  const admins = await db.q("SELECT id FROM users WHERE role_id = 3 AND status = 'active' AND deleted_at IS NULL");
  await Promise.all(admins.map((a) => notify(a.id, message)));
}

export const listNotifications = (userId) => db.q(
  `SELECT id, order_id AS orderId, title, body, read_at AS readAt, created_at AS createdAt
     FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50`, [userId]);

export async function markRead(userId, id) {
  const r = await db.q('UPDATE notifications SET read_at = COALESCE(read_at, NOW()) WHERE id = ? AND user_id = ?', [id, userId]);
  return r.affectedRows > 0;
}

export const markAllRead = (userId) =>
  db.q('UPDATE notifications SET read_at = NOW() WHERE user_id = ? AND read_at IS NULL', [userId]);
