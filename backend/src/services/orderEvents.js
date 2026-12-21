import { db } from '../db.js';
import { emitTo } from './realtime.js';

export const addHistory = (t, orderId, status, actorId = null, note = null) => t.q(
  'INSERT INTO order_status_history (order_id, status, actor_id, note) VALUES (?,?,?,?)', [orderId, status, actorId, note]);

/** Tells the client, admins and any rider on the job that the order changed. */
export async function emitStatus(orderId) {
  const o = await db.one(
    `SELECT o.status, o.dispatch_state AS dispatchState, c.user_id AS clientUserId
       FROM orders o JOIN client_profiles c ON c.id = o.client_id WHERE o.id = ?`, [orderId]);
  const riders = await db.q("SELECT DISTINCT rider_id AS id FROM order_assignments WHERE order_id = ? AND status = 'accepted'", [orderId]);
  emitTo(['admin', `order:${orderId}`, `user:${o.clientUserId}`, ...riders.map((r) => `rider:${r.id}`)],
    'order:status', { orderId, status: o.status, dispatchState: o.dispatchState });
}
