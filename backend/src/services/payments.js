// Payment records and invoices (FR-040). No payment provider has been chosen (SRS figure 9.1), so
// card and UPI run through a simulated charge in development. Replace chargeOnline to go live.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { db, tx } from '../db.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { audit } from './audit.js';
import { notify, notifyAdmins } from './notifications.js';
import { emitStatus } from './orderEvents.js';
import { getSettings } from './settings.js';

function chargeOnline() {
  if (config.paymentProvider !== 'simulated') throw badRequest('Online payment is not available. Choose cash.');
  return `SIM-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

/** Creates or updates the single payment record of an order, plus its invoice. */
async function savePayment(t, order, existing, { method, status, reference = null }) {
  const paidAt = status === 'paid' ? new Date() : null;
  if (existing) {
    await t.q('UPDATE payments SET method = ?, status = ?, reference = ?, paid_at = ? WHERE order_id = ?',
      [method, status, reference, paidAt, order.id]);
  } else {
    await t.q('INSERT INTO payments (order_id, amount, method, status, reference, paid_at) VALUES (?,?,?,?,?,?)',
      [order.id, order.total, method, status, reference, paidAt]);
  }
  await t.q('INSERT INTO invoices (order_id, invoice_no, amount) VALUES (?,?,?) ON DUPLICATE KEY UPDATE order_id = order_id',
    [order.id, order.orderNo.replace('LDY', 'INV'), order.total]);
}

const lockOrder = (t, id) => t.one(
  'SELECT id, client_id AS clientId, order_no AS orderNo, status, total_amount AS total FROM orders WHERE id = ? FOR UPDATE', [id]);
const lockPayment = (t, id) => t.one('SELECT method, status FROM payments WHERE order_id = ? FOR UPDATE', [id]);

export async function payOrder(orderId, method, user) {
  const status = method === 'cash' ? 'pending' : 'paid';
  const orderNo = await tx(async (t) => {
    const order = await lockOrder(t, orderId);
    if (!order || order.clientId !== user.profileId) throw notFound('Order not found');
    if (order.status === 'cancelled') throw conflict('This order was cancelled');
    const existing = await lockPayment(t, orderId);
    if (existing?.status === 'paid') throw conflict('This order is already paid');
    if (existing && method === 'cash') throw conflict('This order is already set to pay by cash');
    await savePayment(t, order, existing, { method, status, reference: method === 'cash' ? null : chargeOnline() });
    return order.orderNo;
  });
  const paid = status === 'paid';
  await notify(user.id, { title: paid ? 'Payment received' : 'Cash on delivery chosen', body: orderNo, orderId });
  if (paid) await notifyAdmins({ title: 'Payment received', body: orderNo, orderId });
  await emitStatus(orderId);
  return db.one(
    'SELECT id, order_id AS orderId, amount, method, status, reference, paid_at AS paidAt FROM payments WHERE order_id = ?', [orderId]);
}

/** Records cash in hand, whether or not the client chose cash beforehand. False if already paid. */
export async function collectCash(t, orderId) {
  const order = await lockOrder(t, orderId);
  if (!order) throw notFound('Order not found');
  if (order.status === 'cancelled') throw conflict('This order was cancelled');
  const existing = await lockPayment(t, orderId);
  if (existing?.status === 'paid') return false;
  await savePayment(t, order, existing, { method: 'cash', status: 'paid' });
  return true;
}

export async function markCashReceived(orderId, admin) {
  if (!(await tx((t) => collectCash(t, orderId)))) throw conflict('This order is already paid');
  await audit(admin.id, 'payment.cash_received', 'order', orderId);
  await emitStatus(orderId);
}

/** Simulated and cash payments need no provider call. A live provider must be refunded here. */
export const cancelPayment = (t, orderId) =>
  t.q("UPDATE payments SET status = IF(status = 'paid', 'refunded', 'cancelled') WHERE order_id = ?", [orderId]);

export async function invoiceFor(orderId) {
  const invoice = await db.one(
    `SELECT i.invoice_no AS invoiceNo, i.amount, i.issued_at AS issuedAt, o.order_no AS orderNo, o.subtotal,
            o.express_fee AS expressFee, o.discount, o.total_amount AS totalAmount,
            u.name AS clientName, u.email AS clientEmail, u.phone AS clientPhone,
            CONCAT_WS(', ', a.line1, a.area, a.city, a.postcode) AS address,
            p.method, p.status AS paymentStatus, p.reference, p.paid_at AS paidAt
       FROM invoices i JOIN orders o ON o.id = i.order_id JOIN payments p ON p.order_id = o.id
       JOIN client_profiles c ON c.id = o.client_id JOIN users u ON u.id = c.user_id
       JOIN addresses a ON a.id = o.delivery_address_id WHERE i.order_id = ?`, [orderId]);
  if (!invoice) throw notFound('The invoice is created once a payment method is chosen');
  const items = await db.q(
    `SELECT s.name, s.unit, i.quantity, i.unit_price AS unitPrice, i.line_total AS lineTotal
       FROM order_items i JOIN services s ON s.id = i.service_id WHERE i.order_id = ?`, [orderId]);
  const { shopName, shopAddress, currency } = await getSettings();
  return { ...invoice, items, shopName, shopAddress, currency };
}
