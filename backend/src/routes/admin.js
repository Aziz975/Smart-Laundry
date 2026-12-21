import { Router } from 'express';
import { db, tx } from '../db.js';
import { h, validate } from '../middleware/index.js';
import { assignManually, autoAssign, setAvailability } from '../services/allocation.js';
import { audit } from '../services/audit.js';
import { createUser, revokeAll } from '../services/auth.js';
import { notify } from '../services/notifications.js';
import { markCashReceived } from '../services/payments.js';
import { disconnectUser } from '../services/realtime.js';
import { dashboard, ordersReport, revenueReport, ridersReport } from '../services/reports.js';
import { getSettings, saveSettings, settingsSchema } from '../services/settings.js';
import { activeRiders } from '../services/tracking.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import * as v from '../validators.js';
import { listAddresses } from './client.js';

export const admin = Router();
const byId = validate(v.idParam, 'params');
const log = (req, action, entity, entityId, details) => audit(req.user.id, action, entity, entityId, details, req.ip);
const found = (row, what) => {
  if (!row) throw notFound(`${what} not found`);
  return row;
};
const like = (q) => `%${(q ?? '').replace(/[\\%_]/g, '\\$&')}%`;
const nameTaken = (err) => {
  throw err.code === 'ER_DUP_ENTRY' ? conflict('That name or code is already in use') : err;
};
/** Runs a list query plus its count, given a shared FROM/WHERE clause. */
async function paged({ page, pageSize }, select, from, order, params) {
  const [items, count] = await Promise.all([
    db.q(`${select} ${from} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]),
    db.one(`SELECT COUNT(*) AS n ${from}`, params),
  ]);
  return { items, total: count.n, page, pageSize };
}

admin.get('/dashboard', h(async (_req, res) => res.json(await dashboard())));
admin.get('/riders/locations', h(async (_req, res) => res.json(await activeRiders())));

admin.post('/orders/:id/assign', byId, validate(v.assign), h(async (req, res) => {
  await assignManually(req.params.id, req.body.riderId, req.user);
  res.json({ orderId: req.params.id, dispatchState: 'assigned' });
}));
admin.post('/orders/:id/auto-assign', byId, h(async (req, res) => {
  res.json({ orderId: req.params.id, dispatchState: await autoAssign(req.params.id, req.user) });
}));
admin.post('/orders/:id/cash-received', byId, h(async (req, res) => {
  await markCashReceived(req.params.id, req.user);
  res.json({ orderId: req.params.id, paymentStatus: 'paid' });
}));

// Clients -------------------------------------------------------------------
const updateUser = (conn, userId, { name, phone, status }) =>
  conn.q('UPDATE users SET name = ?, phone = ?, status = ? WHERE id = ?', [name, phone, status, userId]);
async function lockOut(userId) {
  await revokeAll(userId);
  disconnectUser(userId);
}

admin.get('/clients', validate(v.peopleList, 'query'), h(async (req, res) => {
  const q = like(req.query.q);
  res.json(await paged(req.query,
    `SELECT c.id, u.name, u.email, u.phone, u.status, p.id AS priorityId, p.name AS priority, u.created_at AS createdAt,
            (SELECT COUNT(*) FROM orders o WHERE o.client_id = c.id) AS orders`,
    `FROM client_profiles c JOIN users u ON u.id = c.user_id JOIN customer_priorities p ON p.id = c.priority_id
      WHERE u.deleted_at IS NULL AND (u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)`,
    'u.name, c.id', [q, q, q]));
}));
admin.post('/clients', validate(v.newClient), h(async (req, res) => {
  const user = await createUser({ ...req.body, role: 'client' });
  await log(req, 'client.created', 'client', user.profileId);
  res.status(201).json({ id: user.profileId, name: user.name, email: user.email });
}));
admin.put('/clients/:id', byId, validate(v.editClient), h(async (req, res) => {
  const { userId } = found(await db.one('SELECT user_id AS userId FROM client_profiles WHERE id = ?', [req.params.id]), 'Client');
  await updateUser(db, userId, req.body);
  if (req.body.status === 'suspended') await lockOut(userId);
  await log(req, 'client.updated', 'client', req.params.id, req.body);
  res.json({ id: req.params.id, ...req.body });
}));
admin.put('/clients/:id/priority', byId, validate(v.priority), h(async (req, res) => {
  found(await db.one('SELECT id FROM customer_priorities WHERE id = ?', [req.body.priorityId]), 'Priority level');
  found(await db.one('SELECT id FROM client_profiles WHERE id = ?', [req.params.id]), 'Client');
  await db.q('UPDATE client_profiles SET priority_id = ? WHERE id = ?', [req.body.priorityId, req.params.id]);
  await log(req, 'client.priority', 'client', req.params.id, req.body);
  res.json({ id: req.params.id, ...req.body });
}));
admin.get('/clients/:id/addresses', byId, h(async (req, res) => res.json(await listAddresses(req.params.id))));
admin.get('/priorities', h(async (_req, res) => {
  res.json(await db.q('SELECT id, name, weight FROM customer_priorities ORDER BY weight'));
}));

// Riders --------------------------------------------------------------------
admin.get('/riders', validate(v.peopleList, 'query'), h(async (req, res) => {
  const q = like(req.query.q);
  const list = await paged(req.query,
    `SELECT r.id, u.name, u.email, u.phone, u.status, r.vehicle_type AS vehicleType, r.vehicle_no AS vehicleNo,
            r.capacity_kg AS capacityKg, r.max_jobs AS maxJobs, r.is_available AS available, r.last_location_at AS lastLocationAt,
            (SELECT COUNT(*) FROM order_assignments a WHERE a.rider_id = r.id AND a.status = 'accepted' AND a.completed_at IS NULL) AS activeJobs,
            (SELECT COALESCE(SUM(amount), 0) FROM rider_earnings e WHERE e.rider_id = r.id) AS earned`,
    `FROM rider_profiles r JOIN users u ON u.id = r.user_id
      WHERE u.deleted_at IS NULL AND (u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)`,
    'u.name, r.id', [q, q, q]);
  const ids = list.items.map((r) => r.id);
  const [zones, shifts] = ids.length ? await Promise.all([
    db.q('SELECT rider_id AS riderId, zone_id AS zoneId FROM rider_zones WHERE rider_id IN (?)', [ids]),
    db.q(`SELECT rider_id AS riderId, weekday, TIME_FORMAT(start_time, '%H:%i') AS start, TIME_FORMAT(end_time, '%H:%i') AS end
            FROM rider_shifts WHERE rider_id IN (?) ORDER BY weekday, start_time`, [ids]),
  ]) : [[], []];
  const items = list.items.map((r) => ({
    ...r,
    available: Boolean(r.available),
    zoneIds: zones.filter((z) => z.riderId === r.id).map((z) => z.zoneId),
    shifts: shifts.filter((s) => s.riderId === r.id).map(({ weekday, start, end }) => ({ weekday, start, end })),
  }));
  res.json({ ...list, items });
}));

const saveRider = (riderId, b, userId) => tx(async (t) => {
  if (userId) await updateUser(t, userId, b);
  await t.q('UPDATE rider_profiles SET vehicle_type = ?, vehicle_no = ?, capacity_kg = ?, max_jobs = ? WHERE id = ?',
    [b.vehicleType, b.vehicleNo || null, b.capacityKg, b.maxJobs, riderId]);
  await t.q('DELETE FROM rider_zones WHERE rider_id = ?', [riderId]);
  if (b.zoneIds.length) {
    await t.q('INSERT INTO rider_zones (rider_id, zone_id) VALUES ?', [[...new Set(b.zoneIds)].map((z) => [riderId, z])]);
  }
  await t.q('DELETE FROM rider_shifts WHERE rider_id = ?', [riderId]);
  if (b.shifts.length) {
    await t.q('INSERT INTO rider_shifts (rider_id, weekday, start_time, end_time) VALUES ?',
      [b.shifts.map((s) => [riderId, s.weekday, s.start, `${s.end}:59`])]);
  }
});
async function checkZones(ids) {
  if (!ids.length) return;
  const rows = await db.q('SELECT id FROM service_zones WHERE id IN (?)', [ids]);
  if (rows.length !== new Set(ids).size) throw badRequest('One of the zones no longer exists');
}
admin.post('/riders', validate(v.newRider), h(async (req, res) => {
  await checkZones(req.body.zoneIds);
  const user = await createUser({ ...req.body, role: 'rider' });
  await saveRider(user.profileId, req.body);
  await log(req, 'rider.created', 'rider', user.profileId);
  res.status(201).json({ id: user.profileId, name: user.name, email: user.email });
}));
admin.put('/riders/:id', byId, validate(v.editRider), h(async (req, res) => {
  const { userId } = found(await db.one('SELECT user_id AS userId FROM rider_profiles WHERE id = ?', [req.params.id]), 'Rider');
  await checkZones(req.body.zoneIds);
  await saveRider(req.params.id, req.body, userId);
  if (req.body.status === 'suspended') {
    await setAvailability(req.params.id, false);
    await lockOut(userId);
  } else if (req.body.available !== undefined) {
    await setAvailability(req.params.id, req.body.available);
  }
  await log(req, 'rider.updated', 'rider', req.params.id, req.body);
  res.json({ id: req.params.id, ...req.body });
}));

// Pricing, zones, promo codes -------------------------------------------------
export const listServices = async (all) => (await db.q(
  `SELECT s.id, s.name, s.description, s.unit, s.unit_weight_kg AS unitWeightKg, s.active, p.price
     FROM services s JOIN service_prices p ON p.service_id = s.id AND p.effective_to IS NULL
    ${all ? '' : 'WHERE s.active = 1'} ORDER BY s.id`)).map((s) => ({ ...s, active: Boolean(s.active) }));

admin.get('/pricing', h(async (_req, res) => res.json(await listServices(true))));
/** Creates or updates one service. A new price closes the old one, so price history is kept. */
admin.put('/pricing', validate(v.service), h(async (req, res) => {
  const { id, price, unitWeightKg, ...rest } = req.body;
  const fields = { ...rest, unit_weight_kg: unitWeightKg };
  const saved = await tx(async (t) => {
    let serviceId = id;
    let oldPrice = null;
    if (id) {
      found(await t.one('SELECT id FROM services WHERE id = ? FOR UPDATE', [id]), 'Service');
      await t.q('UPDATE services SET ? WHERE id = ?', [fields, id]);
      oldPrice = (await t.one('SELECT price FROM service_prices WHERE service_id = ? AND effective_to IS NULL', [id])).price;
    } else {
      serviceId = (await t.q('INSERT INTO services SET ?', [fields])).insertId;
    }
    if (oldPrice !== price) {
      const now = new Date();
      await t.q('UPDATE service_prices SET effective_to = ? WHERE service_id = ? AND effective_to IS NULL', [now, serviceId]);
      await t.q('INSERT INTO service_prices (service_id, price, effective_from) VALUES (?,?,?)', [serviceId, price, now]);
    }
    return { serviceId, oldPrice };
  }).catch(nameTaken);
  await log(req, id ? 'service.updated' : 'service.created', 'service', saved.serviceId, { price, oldPrice: saved.oldPrice });
  res.status(id ? 200 : 201).json({ ...req.body, id: saved.serviceId });
}));

const crud = (path, table, entity, schema, toRow, select) => {
  admin.get(path, h(async (_req, res) => {
    res.json((await db.q(select)).map((r) => ({ ...r, active: Boolean(r.active) })));
  }));
  admin.post(path, validate(schema), h(async (req, res) => {
    const { insertId } = await db.q('INSERT INTO ?? SET ?', [table, toRow(req.body)]).catch(nameTaken);
    await log(req, `${entity}.created`, entity, insertId, req.body);
    res.status(201).json({ id: insertId, ...req.body });
  }));
  admin.put(`${path}/:id`, byId, validate(schema), h(async (req, res) => {
    const r = await db.q('UPDATE ?? SET ? WHERE id = ?', [table, toRow(req.body), req.params.id]).catch(nameTaken);
    if (!r.affectedRows) throw notFound();
    await log(req, `${entity}.updated`, entity, req.params.id, req.body);
    res.json({ id: req.params.id, ...req.body });
  }));
};
crud('/zones', 'service_zones', 'zone', v.zone,
  (b) => ({ name: b.name, center_lat: b.centerLat, center_lng: b.centerLng, radius_km: b.radiusKm, active: b.active }),
  `SELECT id, name, center_lat AS centerLat, center_lng AS centerLng, radius_km AS radiusKm, active
     FROM service_zones ORDER BY name`);
crud('/promo-codes', 'promo_codes', 'promo', v.promo,
  (b) => ({
    code: b.code, type: b.type, value: b.value, min_order: b.minOrder,
    max_uses: b.maxUses ?? null, expires_at: b.expiresAt ?? null, active: b.active,
  }),
  `SELECT id, code, type, value, min_order AS minOrder, max_uses AS maxUses, used_count AS usedCount, expires_at AS expiresAt, active
     FROM promo_codes ORDER BY id DESC`);

// Feedback, audit, settings ---------------------------------------------------
admin.get('/complaints', h(async (_req, res) => {
  res.json(await db.q(
    `SELECT k.id, k.subject, k.body, k.status, k.resolution, k.created_at AS createdAt,
            o.id AS orderId, o.order_no AS orderNo, u.name AS clientName
       FROM complaints k JOIN orders o ON o.id = k.order_id JOIN client_profiles c ON c.id = k.client_id JOIN users u ON u.id = c.user_id
      ORDER BY k.status = 'resolved', k.id DESC LIMIT 200`));
}));
admin.put('/complaints/:id', byId, validate(v.complaintUpdate), h(async (req, res) => {
  const { status, resolution } = req.body;
  const k = found(await db.one(
    `SELECT k.order_id AS orderId, k.subject, c.user_id AS userId
       FROM complaints k JOIN client_profiles c ON c.id = k.client_id WHERE k.id = ?`, [req.params.id]), 'Complaint');
  await db.q("UPDATE complaints SET status = ?, resolution = ?, resolved_at = IF(? = 'resolved', NOW(), NULL) WHERE id = ?",
    [status, resolution || null, status, req.params.id]);
  await notify(k.userId, {
    title: status === 'resolved' ? 'Complaint resolved' : 'Complaint updated',
    body: resolution?.slice(0, 280) || k.subject,
    orderId: k.orderId,
  });
  await log(req, 'complaint.updated', 'complaint', req.params.id, { status });
  res.json({ id: req.params.id, ...req.body });
}));
admin.get('/reviews', h(async (_req, res) => {
  res.json(await db.q(
    `SELECT r.id, r.rating, r.comment, r.created_at AS createdAt, o.id AS orderId, o.order_no AS orderNo,
            u.name AS clientName, ru.name AS riderName
       FROM reviews r JOIN orders o ON o.id = r.order_id JOIN client_profiles c ON c.id = r.client_id JOIN users u ON u.id = c.user_id
       LEFT JOIN rider_profiles rp ON rp.id = r.rider_id LEFT JOIN users ru ON ru.id = rp.user_id ORDER BY r.id DESC LIMIT 200`));
}));
admin.get('/audit-logs', validate(v.peopleList, 'query'), h(async (req, res) => {
  const q = like(req.query.q);
  res.json(await paged(req.query,
    `SELECT a.id, a.action, a.entity, a.entity_id AS entityId, a.details, a.ip, a.created_at AS createdAt, COALESCE(u.name, 'System') AS actor`,
    "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id WHERE (a.action LIKE ? OR COALESCE(u.name, 'System') LIKE ?)",
    'a.id DESC', [q, q]));
}));
admin.get('/settings', h(async (_req, res) => res.json(await getSettings())));
admin.put('/settings', validate(settingsSchema.partial()), h(async (req, res) => {
  const saved = await saveSettings(req.body);
  await log(req, 'settings.updated', 'settings', null, req.body);
  res.json(saved);
}));

export const reports = Router();
for (const [path, report] of [['orders', ordersReport], ['revenue', revenueReport], ['riders', ridersReport]]) {
  reports.get(`/${path}`, validate(v.dateRange, 'query'), h(async (req, res) => res.json(await report(req.query))));
}
