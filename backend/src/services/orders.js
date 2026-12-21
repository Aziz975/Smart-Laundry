import crypto from 'node:crypto';
import { db, tx } from '../db.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../utils/errors.js';
import { confirmOrder, kick } from './allocation.js';
import { audit } from './audit.js';
import { notify, notifyAdmins } from './notifications.js';
import { addHistory, emitStatus } from './orderEvents.js';
import { cancelPayment, collectCash } from './payments.js';
import { emitTo } from './realtime.js';
import { getSettings } from './settings.js';

const MAX_OTP_FAILURES = 5;
const money = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const otp = () => String(crypto.randomInt(0, 10000)).padStart(4, '0');

/** Prices a basket from the current price list (FR-011). */
export async function priceOrder({ items, urgency, promoCode }, conn = db) {
  const ids = items.map((i) => i.serviceId);
  if (new Set(ids).size !== ids.length) throw badRequest('Each service can appear only once');
  const services = await conn.q(
    `SELECT s.id, s.name, s.unit, s.unit_weight_kg AS unitWeight, p.price FROM services s
       JOIN service_prices p ON p.service_id = s.id AND p.effective_to IS NULL
      WHERE s.active = 1 AND s.id IN (?)`, [ids]);
  const byId = new Map(services.map((s) => [s.id, s]));
  let weightKg = 0;
  const lines = items.map(({ serviceId, quantity }) => {
    const s = byId.get(serviceId);
    if (!s) throw badRequest('One of the selected services is no longer available');
    if (s.unit === 'piece' && !Number.isInteger(quantity)) throw badRequest(`${s.name} is counted in whole pieces`);
    weightKg += s.unitWeight * quantity;
    return { serviceId, name: s.name, unit: s.unit, quantity, unitPrice: s.price, lineTotal: money(s.price * quantity) };
  });
  const subtotal = money(lines.reduce((sum, l) => sum + l.lineTotal, 0));
  const { expressSurchargePct } = await getSettings();
  const expressFee = urgency === 'express' ? money((subtotal * expressSurchargePct) / 100) : 0;

  let discount = 0;
  let promoId = null;
  if (promoCode) {
    const promo = await conn.one(
      `SELECT id, type, value, min_order AS minOrder FROM promo_codes
        WHERE code = ? AND active = 1 AND (expires_at IS NULL OR expires_at > NOW())
          AND (max_uses IS NULL OR used_count < max_uses)`, [promoCode.toUpperCase()]);
    if (!promo) throw badRequest('Check the promo code', { promoCode: 'This code is not valid or has expired' });
    if (subtotal < promo.minOrder) {
      throw badRequest('Check the promo code', { promoCode: `This code needs an order of at least ${promo.minOrder}` });
    }
    promoId = promo.id;
    discount = money(Math.min(subtotal, promo.type === 'percent' ? (subtotal * promo.value) / 100 : promo.value));
  }
  return {
    lines, subtotal, expressFee, discount, promoId,
    total: money(subtotal + expressFee - discount),
    weightKg: money(Math.max(0.1, weightKg)),
  };
}

export async function createOrder(input, user) {
  const { pickupSlot, pickupAddressId, deliveryAddressId, urgency, notes } = input;
  const clientId = user.role === 'admin' ? input.clientId : user.profileId;
  if (!clientId) throw badRequest('Choose a client', { clientId: 'Choose a client' });
  if (pickupSlot.end <= pickupSlot.start) throw badRequest('Pickup slot must end after it starts');
  if (pickupSlot.end <= new Date()) throw badRequest('Pickup slot is in the past');
  if (pickupSlot.start > new Date(Date.now() + 60 * 86400000)) throw badRequest('Pickup can be booked up to 60 days ahead');

  const order = await tx(async (t) => {
    const wanted = [...new Set([pickupAddressId, deliveryAddressId])];
    const own = await t.q('SELECT id FROM addresses WHERE id IN (?) AND client_id = ? AND deleted_at IS NULL', [wanted, clientId]);
    if (own.length !== wanted.length) throw badRequest('Choose a saved address');
    const price = await priceOrder(input, t);
    if (price.weightKg > 9999) throw badRequest('This order is too large. Please split it.');
    if (price.promoId) {
      const used = await t.q(
        'UPDATE promo_codes SET used_count = used_count + 1 WHERE id = ? AND (max_uses IS NULL OR used_count < max_uses)', [price.promoId]);
      if (!used.affectedRows) throw badRequest('Check the promo code', { promoCode: 'This code has been fully used' });
    }
    const { insertId: id } = await t.q('INSERT INTO orders SET ?', [{
      order_no: `T${crypto.randomBytes(9).toString('hex')}`, // replaced below, once the id is known
      client_id: clientId,
      pickup_address_id: pickupAddressId,
      delivery_address_id: deliveryAddressId,
      urgency,
      est_weight_kg: price.weightKg,
      pickup_slot_start: pickupSlot.start,
      pickup_slot_end: pickupSlot.end,
      notes: notes || null,
      promo_code_id: price.promoId,
      subtotal: price.subtotal,
      express_fee: price.expressFee,
      discount: price.discount,
      total_amount: price.total,
      pickup_otp: otp(),
      delivery_otp: otp(),
    }]);
    const orderNo = `LDY-${String(id).padStart(6, '0')}`;
    await t.q('UPDATE orders SET order_no = ? WHERE id = ?', [orderNo, id]);
    await t.q('INSERT INTO order_items (order_id, service_id, quantity, unit_price, line_total) VALUES ?',
      [price.lines.map((l) => [id, l.serviceId, l.quantity, l.unitPrice, l.lineTotal])]);
    await addHistory(t, id, 'placed', user.id);
    return { id, orderNo, status: 'placed', totalAmount: price.total };
  });
  await notifyAdmins({ title: 'New order', body: `${order.orderNo} was placed.`, orderId: order.id });
  await emitStatus(order.id);
  if (user.role === 'admin') await audit(user.id, 'order.created', 'order', order.id, { clientId });
  kick(); // the dispatch loop confirms the order and looks for a rider
  return order;
}

const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');

/** Orders the caller may see: clients their own, riders their jobs, admins everything (FR-014). */
export async function listOrders(user, { status, q, unassigned, page, pageSize }) {
  const where = ['o.deleted_at IS NULL'];
  const params = [];
  const add = (sql, ...p) => { where.push(sql); params.push(...p); };
  if (user.role === 'client') add('o.client_id = ?', user.profileId);
  if (user.role === 'rider') {
    add("EXISTS (SELECT 1 FROM order_assignments x WHERE x.order_id = o.id AND x.rider_id = ? AND x.status = 'accepted')", user.profileId);
  }
  if (status === 'active') add("o.status NOT IN ('delivered','cancelled')");
  else if (status === 'past') add("o.status IN ('delivered','cancelled')");
  else if (status) add('o.status = ?', status);
  if (unassigned) add("o.dispatch_state IN ('queued','offered','escalated')");
  if (q) {
    const like = `%${escapeLike(q)}%`;
    if (user.role === 'admin') add('(o.order_no LIKE ? OR cu.name LIKE ? OR cu.phone LIKE ?)', like, like, like);
    else add('o.order_no LIKE ?', like);
  }
  const from = `FROM orders o JOIN client_profiles c ON c.id = o.client_id JOIN users cu ON cu.id = c.user_id
    LEFT JOIN payments pay ON pay.order_id = o.id WHERE ${where.join(' AND ')}`;
  const [items, count] = await Promise.all([
    db.q(`SELECT o.id, o.order_no AS orderNo, o.status, o.urgency, o.dispatch_state AS dispatchState,
                 o.total_amount AS totalAmount, o.est_weight_kg AS weightKg, o.created_at AS createdAt,
                 o.pickup_slot_start AS slotStart, o.pickup_slot_end AS slotEnd, pay.status AS paymentStatus
                 ${user.role === 'admin' ? ', cu.name AS clientName' : ''},
                 (SELECT u.name FROM order_assignments a JOIN rider_profiles r ON r.id = a.rider_id JOIN users u ON u.id = r.user_id
                   WHERE a.order_id = o.id AND a.status = 'accepted' ORDER BY a.id DESC LIMIT 1) AS riderName
          ${from} ORDER BY o.id DESC LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]),
    db.one(`SELECT COUNT(*) AS n ${from}`, params),
  ]);
  return { items, total: count.n, page, pageSize };
}

/** Checks the caller may open this order. activeJob is false once a rider's part is finished. */
export async function authorise(orderId, user) {
  const order = await db.one('SELECT id, client_id, status FROM orders WHERE id = ? AND deleted_at IS NULL', [orderId]);
  if (!order) throw notFound('Order not found');
  if (user.role === 'admin') return { ...order, activeJob: true };
  if (user.role === 'client') {
    if (order.client_id !== user.profileId) throw forbidden();
    return { ...order, activeJob: true };
  }
  const jobs = await db.q(
    "SELECT completed_at FROM order_assignments WHERE order_id = ? AND rider_id = ? AND status = 'accepted'", [orderId, user.profileId]);
  if (!jobs.length) throw forbidden();
  return { ...order, activeJob: jobs.some((j) => !j.completed_at) };
}

const addressJson = (a) => `JSON_OBJECT('id', ${a}.id, 'label', ${a}.label, 'line1', ${a}.line1, 'area', ${a}.area,
  'city', ${a}.city, 'postcode', ${a}.postcode, 'lat', ${a}.lat, 'lng', ${a}.lng)`;

export async function orderDetail(orderId, user) {
  const { activeJob } = await authorise(orderId, user);
  const [order, items, payment, review, complaints, assignments] = await Promise.all([
    db.one(`SELECT o.id, o.order_no AS orderNo, o.status, o.urgency, o.dispatch_state AS dispatchState, o.notes,
                   o.est_weight_kg AS weightKg, o.pickup_slot_start AS slotStart, o.pickup_slot_end AS slotEnd,
                   o.subtotal, o.express_fee AS expressFee, o.discount, o.total_amount AS totalAmount,
                   o.pickup_otp AS pickupOtp, o.delivery_otp AS deliveryOtp, o.created_at AS createdAt,
                   c.id AS clientId, u.name AS clientName, u.phone AS clientPhone,
                   ${addressJson('p')} AS pickupAddress, ${addressJson('d')} AS deliveryAddress
              FROM orders o JOIN client_profiles c ON c.id = o.client_id JOIN users u ON u.id = c.user_id
              JOIN addresses p ON p.id = o.pickup_address_id JOIN addresses d ON d.id = o.delivery_address_id
             WHERE o.id = ?`, [orderId]),
    db.q(`SELECT i.service_id AS serviceId, s.name, s.unit, i.quantity, i.unit_price AS unitPrice, i.line_total AS lineTotal
            FROM order_items i JOIN services s ON s.id = i.service_id WHERE i.order_id = ?`, [orderId]),
    db.one('SELECT id, amount, method, status, reference, paid_at AS paidAt FROM payments WHERE order_id = ?', [orderId]),
    db.one('SELECT rating, comment FROM reviews WHERE order_id = ?', [orderId]),
    db.q(`SELECT id, subject, body, status, resolution, created_at AS createdAt
            FROM complaints WHERE order_id = ? ORDER BY id DESC`, [orderId]),
    user.role !== 'admin' ? null : db.q(
      `SELECT a.id, a.rider_id AS riderId, u.name AS riderName, a.leg, a.status, a.source, a.score, a.eta_min AS etaMin,
              a.offered_at AS offeredAt, a.responded_at AS respondedAt, a.completed_at AS completedAt
         FROM order_assignments a JOIN rider_profiles r ON r.id = a.rider_id JOIN users u ON u.id = r.user_id
        WHERE a.order_id = ? ORDER BY a.id DESC`, [orderId]),
  ]);
  const detail = { ...order, items, payment };
  if (user.role !== 'rider') return { ...detail, review, complaints, ...(assignments && { assignments }) };

  // Riders must ask the client for the code, and lose contact details once their job is done.
  delete detail.pickupOtp;
  delete detail.deliveryOtp;
  detail.activeJob = activeJob;
  if (!activeJob) {
    delete detail.clientName;
    delete detail.clientPhone;
    delete detail.notes;
    for (const k of ['pickupAddress', 'deliveryAddress']) detail[k] = { area: detail[k].area, city: detail[k].city };
  }
  return detail;
}

export const orderHistory = (orderId) => db.q(
  `SELECT h.status, h.note, h.created_at AS createdAt, COALESCE(u.name, 'System') AS actor, COALESCE(r.name, 'system') AS actorRole
     FROM order_status_history h LEFT JOIN users u ON u.id = h.actor_id LEFT JOIN roles r ON r.id = u.role_id
    WHERE h.order_id = ? ORDER BY h.id`, [orderId]);

export async function cancelOrder(orderId, user, reason) {
  await authorise(orderId, user);
  const { riders, clientUserId, orderNo } = await tx(async (t) => {
    const o = await t.one(
      `SELECT o.status, o.order_no AS orderNo, o.promo_code_id AS promoId, c.user_id AS clientUserId
         FROM orders o JOIN client_profiles c ON c.id = o.client_id WHERE o.id = ? FOR UPDATE OF o`, [orderId]);
    if (!['placed', 'confirmed', 'rider_assigned'].includes(o.status)) {
      throw conflict(o.status === 'cancelled' ? 'This order is already cancelled' : 'An order cannot be cancelled after pickup');
    }
    const open = await t.q(
      `SELECT a.id, a.rider_id AS riderId, r.user_id AS userId FROM order_assignments a JOIN rider_profiles r ON r.id = a.rider_id
        WHERE a.order_id = ? AND a.status IN ('offered','accepted') FOR UPDATE OF a`, [orderId]);
    if (open.length) await t.q("UPDATE order_assignments SET status = 'cancelled' WHERE id IN (?)", [open.map((a) => a.id)]);
    await t.q("UPDATE orders SET status = 'cancelled', dispatch_state = 'none' WHERE id = ?", [orderId]);
    if (o.promoId) await t.q('UPDATE promo_codes SET used_count = used_count - 1 WHERE id = ? AND used_count > 0', [o.promoId]);
    await cancelPayment(t, orderId);
    await addHistory(t, orderId, 'cancelled', user.id, reason || null);
    return { riders: open, clientUserId: o.clientUserId, orderNo: o.orderNo };
  });
  for (const r of riders) {
    emitTo(`rider:${r.riderId}`, 'assignment:closed', { assignmentId: r.id, reason: 'cancelled' });
    await notify(r.userId, { title: 'Order cancelled', body: `${orderNo} was cancelled. You no longer need to collect it.`, orderId });
  }
  if (user.role === 'admin') {
    await notify(clientUserId, { title: 'Order cancelled', body: `${orderNo} was cancelled by the laundry.`, orderId });
    await audit(user.id, 'order.cancelled', 'order', orderId, { reason });
  } else {
    await notifyAdmins({ title: 'Order cancelled', body: `${orderNo} was cancelled by the client.`, orderId });
  }
  await emitStatus(orderId);
}

// What each status follows, who may set it, and which leg's rider must be on the job.
const STEPS = {
  picked_up: { from: 'rider_assigned', leg: 'pickup', otp: 'pickup_otp', roles: ['rider', 'admin'] },
  processing: { from: 'picked_up', leg: 'pickup', completes: 'pickup', roles: ['rider', 'admin'] },
  ready: { from: 'processing', roles: ['admin'] },
  out_for_delivery: { from: 'ready', leg: 'delivery', roles: ['rider', 'admin'] },
  delivered: { from: 'out_for_delivery', leg: 'delivery', completes: 'delivery', otp: 'delivery_otp', roles: ['rider', 'admin'] },
};
const DISPATCH_AFTER = { picked_up: 'assigned', processing: 'none', ready: 'queued', out_for_delivery: 'assigned', delivered: 'none' };
const CLIENT_MESSAGE = {
  picked_up: ['Laundry collected', 'is with our rider and on its way to the laundry.'],
  processing: ['Cleaning started', 'has reached the laundry.'],
  ready: ['Ready for delivery', 'is clean. We are finding a rider.'],
  out_for_delivery: ['Rider on the way', 'is out for delivery.'],
  delivered: ['Delivered', 'has been delivered. Thank you!'],
};
const words = (s) => s.replace(/_/g, ' ');

/** Moves an order one step forward (PATCH /orders/:id/status). */
export async function advanceOrder(orderId, user, { status, otp: code, cashCollected }) {
  await authorise(orderId, user);
  if (status === 'confirmed') {
    if (user.role !== 'admin') throw forbidden();
    if (!(await confirmOrder(orderId, user.id))) throw conflict('Only a placed order can be confirmed');
    await audit(user.id, 'order.confirmed', 'order', orderId);
    kick();
    return;
  }
  const step = STEPS[status];
  if (!step.roles.includes(user.role)) throw forbidden();
  const settings = await getSettings();

  // Wrong codes are counted, so that failure is returned rather than thrown (a throw would roll back).
  const outcome = await tx(async (t) => {
    const o = await t.one(
      `SELECT o.status, o.order_no AS orderNo, o.pickup_otp, o.delivery_otp, o.otp_failures AS failures, c.user_id AS clientUserId
         FROM orders o JOIN client_profiles c ON c.id = o.client_id WHERE o.id = ? FOR UPDATE OF o`, [orderId]);
    if (o.status !== step.from) throw conflict(`This order is "${words(o.status)}", so it cannot move to "${words(status)}"`);
    let job = null;
    if (step.leg) {
      job = await t.one(
        `SELECT id, rider_id AS riderId FROM order_assignments
          WHERE order_id = ? AND leg = ? AND status = 'accepted' AND completed_at IS NULL FOR UPDATE`, [orderId, step.leg]);
      if (!job) throw conflict('Assign a rider first');
      if (user.role === 'rider' && job.riderId !== user.profileId) throw forbidden('This job belongs to another rider');
    }
    const checkCode = step.otp && user.role === 'rider';
    if (checkCode && o.failures >= MAX_OTP_FAILURES) {
      return { error: new HttpError(429, 'Too many wrong codes. Ask the admin to update this order.') };
    }
    if (checkCode && code !== o[step.otp]) {
      await t.q('UPDATE orders SET otp_failures = otp_failures + 1 WHERE id = ?', [orderId]);
      return { error: badRequest('That code is not right', { otp: 'Ask the client for the 4-digit code on their order page' }) };
    }
    await t.q('UPDATE orders SET status = ?, otp_failures = 0, dispatch_state = ? WHERE id = ?', [status, DISPATCH_AFTER[status], orderId]);
    if (step.completes) {
      await t.q('UPDATE order_assignments SET completed_at = NOW(3) WHERE id = ?', [job.id]);
      await t.q('INSERT INTO rider_earnings (rider_id, assignment_id, amount) VALUES (?,?,?)',
        [job.riderId, job.id, step.completes === 'pickup' ? settings.riderPayPickup : settings.riderPayDelivery]);
    }
    if (status === 'delivered' && cashCollected) await collectCash(t, orderId);
    await addHistory(t, orderId, status, user.id, checkCode ? 'Verified with client code' : null);
    return { orderNo: o.orderNo, clientUserId: o.clientUserId };
  });
  if (outcome.error) throw outcome.error;

  const [title, text] = CLIENT_MESSAGE[status];
  await notify(outcome.clientUserId, { title, body: `${outcome.orderNo} ${text}`, orderId });
  if (user.role === 'admin') await audit(user.id, 'order.status', 'order', orderId, { status });
  await emitStatus(orderId);
  if (status === 'ready') kick();
}
