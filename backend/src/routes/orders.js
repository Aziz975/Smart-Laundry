import { Router } from 'express';
import { db } from '../db.js';
import { allow, h, validate } from '../middleware/index.js';
import { notifyAdmins } from '../services/notifications.js';
import * as orders from '../services/orders.js';
import { invoiceFor } from '../services/payments.js';
import { trackOrder } from '../services/tracking.js';
import { conflict } from '../utils/errors.js';
import * as v from '../validators.js';

const router = Router();
const byId = validate(v.idParam, 'params');
const owned = h(async (req, _res, next) => {
  req.order = await orders.authorise(req.params.id, req.user);
  next();
});

router.post('/', allow('client', 'admin'), validate(v.order), h(async (req, res) => {
  res.status(201).json(await orders.createOrder(req.body, req.user));
}));
router.post('/estimate', allow('client', 'admin'), validate(v.estimate), h(async (req, res) => {
  const { promoId: _p, ...price } = await orders.priceOrder(req.body);
  res.json(price);
}));
router.get('/', validate(v.orderList, 'query'), h(async (req, res) => {
  res.json(await orders.listOrders(req.user, req.query));
}));
router.get('/:id', byId, h(async (req, res) => {
  res.json(await orders.orderDetail(req.params.id, req.user));
}));
router.get('/:id/history', allow('client', 'admin'), byId, owned, h(async (req, res) => {
  res.json(await orders.orderHistory(req.params.id));
}));
router.get('/:id/tracking', allow('client', 'admin'), byId, owned, h(async (req, res) => {
  res.json(await trackOrder(req.params.id));
}));
router.get('/:id/invoice', allow('client', 'admin'), byId, owned, h(async (req, res) => {
  res.json(await invoiceFor(req.params.id));
}));
router.patch('/:id/cancel', allow('client', 'admin'), byId, validate(v.cancel), h(async (req, res) => {
  await orders.cancelOrder(req.params.id, req.user, req.body.reason);
  res.json({ id: req.params.id, status: 'cancelled' });
}));
router.patch('/:id/status', allow('rider', 'admin'), byId, validate(v.advance), h(async (req, res) => {
  await orders.advanceOrder(req.params.id, req.user, req.body);
  res.json({ id: req.params.id, status: req.body.status });
}));

router.post('/:id/review', allow('client'), byId, owned, validate(v.review), h(async (req, res) => {
  if (req.order.status !== 'delivered') throw conflict('You can review an order once it is delivered');
  const rider = await db.one(
    "SELECT rider_id AS id FROM order_assignments WHERE order_id = ? AND leg = 'delivery' AND completed_at IS NOT NULL", [req.params.id]);
  try {
    await db.q('INSERT INTO reviews (order_id, client_id, rider_id, rating, comment) VALUES (?,?,?,?,?)',
      [req.params.id, req.user.profileId, rider?.id ?? null, req.body.rating, req.body.comment || null]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw conflict('You have already reviewed this order');
    throw err;
  }
  res.status(201).json(req.body);
}));
router.post('/:id/complaints', allow('client'), byId, owned, validate(v.complaint), h(async (req, res) => {
  const { insertId } = await db.q('INSERT INTO complaints (order_id, client_id, subject, body) VALUES (?,?,?,?)',
    [req.params.id, req.user.profileId, req.body.subject, req.body.body]);
  await notifyAdmins({ title: 'New complaint', body: req.body.subject, orderId: req.params.id });
  res.status(201).json({ id: insertId, status: 'open', ...req.body });
}));

export default router;
