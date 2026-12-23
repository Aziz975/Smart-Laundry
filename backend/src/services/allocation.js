// Automatic rider allocation (SRS chapter 11). All state is in MySQL: orders.dispatch_state is
// the queue and order_assignments holds every offer, so a restart resumes where it stopped.
import { db, tx } from '../db.js';
import { conflict, forbidden, notFound } from '../utils/errors.js';
import { haversineKm } from '../utils/geo.js';
import { logger } from '../utils/logger.js';
import { businessTime } from '../utils/time.js';
import { audit } from './audit.js';
import { roadEtas } from './maps.js';
import { notify, notifyAdmins } from './notifications.js';
import { addHistory, emitStatus } from './orderEvents.js';
import { emitTo } from './realtime.js';
import { suitability } from './scoring.js';
import { getSettings } from './settings.js';

const EXPRESS_WEIGHT = 50;
const HIGH_PRIORITY = 40; // customers at or above this weight get the express search effort

const legOf = (status) => (status === 'ready' ? 'delivery' : 'pickup');

const loadOrder = (id) => db.one(`
  SELECT o.id, o.order_no AS orderNo, o.status, o.urgency, o.est_weight_kg AS weightKg,
         o.dispatch_state AS dispatchState, o.dispatch_round AS round,
         o.pickup_slot_start AS slotStart, o.pickup_slot_end AS slotEnd, cp.weight AS priority,
         c.user_id AS clientUserId, a.lat, a.lng, a.area, a.city
    FROM orders o
    JOIN client_profiles c ON c.id = o.client_id
    JOIN customer_priorities cp ON cp.id = c.priority_id
    JOIN addresses a ON a.id = IF(o.status = 'ready', o.delivery_address_id, o.pickup_address_id)
   WHERE o.id = ?`, [id]);

/** Riders that pass every check in SRS 11.2, nearest first. busy = has another offer pending.
 * Zone distance is plain haversine SQL: TiDB, a common hosted MySQL, has no spatial functions. */
async function eligibleRiders(order, leg, target, settings, radiusKm) {
  const riders = await db.q(`
    SELECT rp.id, rp.user_id AS userId, u.name, rp.capacity_kg AS capacityKg, rp.max_jobs AS maxJobs,
           rp.last_lat AS lat, rp.last_lng AS lng, rp.last_assigned_at AS lastAssignedAt,
           COALESCE(w.jobs, 0) AS activeJobs, COALESCE(w.kg, 0) AS loadKg,
           EXISTS (SELECT 1 FROM order_assignments p WHERE p.rider_id = rp.id AND p.status = 'offered') AS busy
      FROM rider_profiles rp
      JOIN users u ON u.id = rp.user_id AND u.status = 'active' AND u.deleted_at IS NULL
      LEFT JOIN (SELECT oa.rider_id, COUNT(*) AS jobs, SUM(o.est_weight_kg) AS kg
                   FROM order_assignments oa JOIN orders o ON o.id = oa.order_id
                  WHERE oa.status = 'accepted' AND oa.completed_at IS NULL GROUP BY oa.rider_id) w
             ON w.rider_id = rp.id
     WHERE rp.is_available = 1
       AND rp.last_location_at > NOW(3) - INTERVAL ? SECOND
       AND EXISTS (SELECT 1 FROM rider_zones rz JOIN service_zones z ON z.id = rz.zone_id AND z.active = 1
                    WHERE rz.rider_id = rp.id
                      AND 12742 * ASIN(LEAST(1, SQRT(POW(SIN(RADIANS(z.center_lat - ?) / 2), 2)
                          + COS(RADIANS(z.center_lat)) * COS(RADIANS(?)) * POW(SIN(RADIANS(z.center_lng - ?) / 2), 2))))
                          <= z.radius_km)
       AND NOT EXISTS (SELECT 1 FROM order_assignments t
                        WHERE t.rider_id = rp.id AND t.order_id = ? AND t.leg = ? AND t.round = ?)`,
  [settings.freshLocationSec, order.lat, order.lat, order.lng, order.id, leg, order.round]);
  if (!riders.length) return [];

  const { weekday, time } = businessTime();
  const shifts = await db.q(
    'SELECT rider_id, weekday, start_time, end_time FROM rider_shifts WHERE rider_id IN (?)', [riders.map((r) => r.id)]);
  const onShift = (id) => {
    const own = shifts.filter((s) => s.rider_id === id);
    // A rider with no shifts configured is limited only by the availability switch.
    return !own.length || own.some((s) => s.weekday === weekday && s.start_time <= time && time <= s.end_time);
  };
  return riders
    .map((r) => ({ ...r, km: haversineKm(r, target) }))
    .filter((r) => r.km <= radiusKm && r.activeJobs < r.maxJobs
      && r.loadKg + order.weightKg <= r.capacityKg && onShift(r.id))
    .sort((a, b) => a.km - b.km);
}

async function escalate(order, reason) {
  const r = await db.q("UPDATE orders SET dispatch_state = 'escalated' WHERE id = ? AND dispatch_state = 'queued'", [order.id]);
  if (!r.affectedRows) return 'skipped';
  await audit(null, 'assignment.escalated', 'order', order.id, { reason });
  await notifyAdmins({ title: `${order.orderNo} needs a rider`, body: reason, orderId: order.id });
  emitTo('admin', 'order:status', { orderId: order.id, status: order.status, dispatchState: 'escalated' });
  return 'escalated';
}

/** Offers a queued order to the best rider. Returns offered | waiting | escalated | skipped. */
export async function offerNext(orderId) {
  const [order, settings] = await Promise.all([loadOrder(orderId), getSettings()]);
  if (!order || order.dispatchState !== 'queued' || !['confirmed', 'ready'].includes(order.status)) return 'skipped';
  const leg = legOf(order.status);
  // Pickups start at the client's door; deliveries start at the laundry.
  const target = leg === 'pickup' ? order : { lat: settings.shopLat, lng: settings.shopLng };

  const { n } = await db.one(
    'SELECT COUNT(*) AS n FROM order_assignments WHERE order_id = ? AND leg = ? AND round = ?', [order.id, leg, order.round]);
  if (n >= settings.maxAttempts) return escalate(order, `No rider accepted after ${n} offers.`);

  const tryHard = order.urgency === 'express' || order.priority >= HIGH_PRIORITY;
  const radius = tryHard ? settings.expressSearchRadiusKm : settings.searchRadiusKm;
  const eligible = await eligibleRiders(order, leg, target, settings, radius);
  if (!eligible.length) {
    return escalate(order, n ? 'Every eligible rider has declined or not answered.' : 'No eligible rider is available right now.');
  }
  // Everyone suitable is answering another offer: keep the order in the queue.
  const free = eligible.filter((r) => !r.busy).slice(0, settings.shortlistSize);
  if (!free.length) return 'waiting';

  const etas = await roadEtas(free, target);
  const ranked = free.map((r, i) => {
    const idleMin = r.lastAssignedAt ? (Date.now() - r.lastAssignedAt.getTime()) / 60000 : 60;
    const rider = { ...r, etaMin: etas[i], idleMin };
    return { ...rider, score: suitability(rider, order.weightKg, settings.weights) };
  }).sort((a, b) => b.score - a.score);

  const seconds = tryHard ? settings.expressOfferTimeoutSec : settings.offerTimeoutSec;
  for (const rider of ranked) {
    const offer = await createOffer(order, rider, leg, seconds);
    if (offer === 'skipped') return offer;
    if (offer) {
      emitTo(`rider:${rider.id}`, 'assignment:offered', offerPayload({
        assignmentId: offer.id, orderId: order.id, orderNo: order.orderNo, leg, expiresAt: offer.expiresAt,
        area: order.area, city: order.city, slotStart: order.slotStart, slotEnd: order.slotEnd,
        weightKg: order.weightKg, urgency: order.urgency, etaMin: rider.etaMin,
      }, settings));
      await notify(rider.userId, {
        title: `New ${leg} offer`, body: `${order.area}, ${order.weightKg} kg. Answer within ${seconds} seconds.`, orderId: order.id,
      });
      emitTo('admin', 'order:status', { orderId: order.id, status: order.status, dispatchState: 'offered' });
      return 'offered';
    }
  }
  return 'waiting';
}

/** What a rider sees before accepting: area only, never the client's name, phone or full address. */
export const offerPayload = (o, settings) => ({
  ...o,
  etaMin: o.etaMin == null ? null : Math.max(1, Math.round(o.etaMin)),
  pay: o.leg === 'pickup' ? settings.riderPayPickup : settings.riderPayDelivery,
  expiresInSec: Math.max(0, Math.round((new Date(o.expiresAt) - Date.now()) / 1000)),
});

/** Locks the order, then the rider, so two orders can never hold the same rider. */
const createOffer = (order, rider, leg, seconds) => tx(async (t) => {
  const o = await t.one('SELECT status, dispatch_state FROM orders WHERE id = ? FOR UPDATE', [order.id]);
  if (o.dispatch_state !== 'queued' || o.status !== order.status) return 'skipped';
  const r = await t.one('SELECT is_available, max_jobs FROM rider_profiles WHERE id = ? FOR UPDATE', [rider.id]);
  const jobs = await t.q(
    `SELECT status FROM order_assignments
      WHERE rider_id = ? AND (status = 'offered' OR (status = 'accepted' AND completed_at IS NULL)) FOR UPDATE`, [rider.id]);
  if (!r.is_available || jobs.length >= r.max_jobs || jobs.some((j) => j.status === 'offered')) return null;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + seconds * 1000);
  const { insertId: id } = await t.q(
    `INSERT INTO order_assignments (order_id, rider_id, leg, round, status, score, eta_min, offered_at, expires_at)
     VALUES (?,?,?,?,'offered',?,?,?,?)`,
    [order.id, rider.id, leg, order.round, rider.score, Math.min(99999, rider.etaMin), now, expiresAt]);
  await t.q("UPDATE orders SET dispatch_state = 'offered' WHERE id = ?", [order.id]);
  return { id, expiresAt };
});

/** Rider answers an offer (FR-021). */
export async function respond(assignmentId, rider, accept) {
  const found = await db.one('SELECT order_id, rider_id FROM order_assignments WHERE id = ?', [assignmentId]);
  if (!found) throw notFound('Offer not found');
  if (found.rider_id !== rider.profileId) throw forbidden('This offer was made to another rider');

  const result = await tx(async (t) => {
    const order = await t.one('SELECT id, status FROM orders WHERE id = ? FOR UPDATE', [found.order_id]);
    const a = await t.one('SELECT status, leg, expires_at FROM order_assignments WHERE id = ? FOR UPDATE', [assignmentId]);
    if (a.status === 'expired' || (a.status === 'offered' && a.expires_at <= new Date())) throw conflict('This offer has expired');
    if (a.status !== 'offered') throw conflict('This offer was already answered or withdrawn');
    await t.q('UPDATE order_assignments SET status = ?, responded_at = NOW(3) WHERE id = ?', [accept ? 'accepted' : 'rejected', assignmentId]);
    if (accept) await confirmAssignment(t, order, a.leg, rider.profileId, rider.id);
    else await t.q("UPDATE orders SET dispatch_state = 'queued' WHERE id = ?", [order.id]);
    return { orderId: order.id, leg: a.leg };
  });
  await audit(rider.id, accept ? 'assignment.accepted' : 'assignment.rejected', 'order', result.orderId, { assignmentId });
  if (accept) await announceAssignment(result.orderId, rider.name, result.leg);
  else kick();
  return { assignmentId, orderId: result.orderId, status: accept ? 'accepted' : 'rejected' };
}

async function confirmAssignment(t, order, leg, riderId, actorId) {
  const status = leg === 'pickup' ? 'rider_assigned' : order.status;
  await t.q("UPDATE orders SET dispatch_state = 'assigned', status = ? WHERE id = ?", [status, order.id]);
  await t.q('UPDATE rider_profiles SET last_assigned_at = NOW(3) WHERE id = ?', [riderId]);
  await addHistory(t, order.id, status, actorId, leg === 'pickup' ? 'Pickup rider assigned' : 'Delivery rider assigned');
}

async function announceAssignment(orderId, riderName, leg) {
  const order = await loadOrder(orderId);
  const message = { title: 'Rider assigned', body: `${riderName} will handle the ${leg} for ${order.orderNo}.`, orderId };
  await notify(order.clientUserId, message);
  await notifyAdmins(message);
  await emitStatus(orderId);
}

/** Closes a pending offer and puts the order back in the queue. */
async function expireOffer(assignmentId, orderId) {
  const riderId = await tx(async (t) => {
    await t.one('SELECT id FROM orders WHERE id = ? FOR UPDATE', [orderId]);
    const a = await t.one('SELECT status, rider_id FROM order_assignments WHERE id = ? FOR UPDATE', [assignmentId]);
    if (a.status !== 'offered') return null;
    await t.q("UPDATE order_assignments SET status = 'expired', responded_at = NOW(3) WHERE id = ?", [assignmentId]);
    await t.q("UPDATE orders SET dispatch_state = 'queued' WHERE id = ? AND dispatch_state = 'offered'", [orderId]);
    return a.rider_id;
  });
  if (!riderId) return;
  emitTo(`rider:${riderId}`, 'assignment:closed', { assignmentId, reason: 'expired' });
  await audit(null, 'assignment.expired', 'order', orderId, { assignmentId });
}

/** Admin picks the rider (FR-023). The job is theirs immediately, with no offer step. */
export async function assignManually(orderId, riderId, admin) {
  const rider = await db.one(
    `SELECT rp.id, rp.user_id AS userId, u.name FROM rider_profiles rp JOIN users u ON u.id = rp.user_id
      WHERE rp.id = ? AND u.status = 'active' AND u.deleted_at IS NULL`, [riderId]);
  if (!rider) throw notFound('Rider not found or suspended');

  const { leg, replaced } = await tx(async (t) => {
    const order = await t.one('SELECT id, status, dispatch_round AS round FROM orders WHERE id = ? FOR UPDATE', [orderId]);
    if (!order) throw notFound('Order not found');
    if (!['placed', 'confirmed', 'rider_assigned', 'ready'].includes(order.status)) {
      throw conflict('A rider can only be assigned before pickup, or when the order is ready for delivery');
    }
    const thisLeg = legOf(order.status);
    const open = await t.q(
      `SELECT oa.id, oa.rider_id AS riderId, rp.user_id AS userId, oa.status FROM order_assignments oa
         JOIN rider_profiles rp ON rp.id = oa.rider_id
        WHERE oa.order_id = ? AND oa.leg = ? AND oa.status IN ('offered','accepted') FOR UPDATE`, [orderId, thisLeg]);
    if (open.some((a) => a.riderId === riderId && a.status === 'accepted')) throw conflict('This rider already has the job');
    if (open.length) await t.q("UPDATE order_assignments SET status = 'cancelled' WHERE id IN (?)", [open.map((a) => a.id)]);
    await t.q(
      `INSERT INTO order_assignments (order_id, rider_id, leg, round, status, source, offered_at, expires_at, responded_at)
       VALUES (?,?,?,?,'accepted','manual',NOW(3),NOW(3),NOW(3))`, [orderId, riderId, thisLeg, order.round]);
    await confirmAssignment(t, order, thisLeg, riderId, admin.id);
    return { leg: thisLeg, replaced: open };
  });

  for (const old of replaced) {
    emitTo(`rider:${old.riderId}`, 'assignment:closed', { assignmentId: old.id, reason: 'cancelled' });
    if (old.riderId !== riderId) await notify(old.userId, { title: 'Job reassigned', body: 'The admin gave this job to another rider.', orderId });
  }
  await audit(admin.id, 'assignment.manual', 'order', orderId, { riderId, leg });
  await notify(rider.userId, { title: `New ${leg} job`, body: 'The admin assigned this job to you.', orderId });
  await announceAssignment(orderId, rider.name, leg);
}

/** Admin re-runs automatic allocation. Riders who declined earlier may be asked again. */
export async function autoAssign(orderId, admin) {
  await tx(async (t) => {
    const o = await t.one('SELECT status, dispatch_state FROM orders WHERE id = ? FOR UPDATE', [orderId]);
    if (!o) throw notFound('Order not found');
    if (!['confirmed', 'ready'].includes(o.status)) throw conflict('Only confirmed or ready orders can be allocated');
    if (['offered', 'assigned'].includes(o.dispatch_state)) throw conflict('This order already has a rider or a pending offer');
    await t.q("UPDATE orders SET dispatch_state = 'queued', dispatch_round = dispatch_round + 1 WHERE id = ?", [orderId]);
  });
  await audit(admin.id, 'assignment.auto', 'order', orderId);
  await offerNext(orderId);
  return (await loadOrder(orderId)).dispatchState;
}

/** Rider or admin switches availability. Going offline ends a pending offer at once. */
export async function setAvailability(riderId, available) {
  await db.q('UPDATE rider_profiles SET is_available = ? WHERE id = ?', [available, riderId]);
  if (!available) {
    const pending = await db.q("SELECT id, order_id FROM order_assignments WHERE rider_id = ? AND status = 'offered'", [riderId]);
    for (const p of pending) await expireOffer(p.id, p.order_id);
    if (pending.length) kick();
  }
  emitTo('admin', 'rider:status', { riderId, available });
}

// Dispatch loop ---------------------------------------------------------------
let timer = null;
let running = null;
let again = false;

async function runOnce() {
  const expired = await db.q("SELECT id, order_id FROM order_assignments WHERE status = 'offered' AND expires_at <= NOW(3)");
  for (const a of expired) await expireOffer(a.id, a.order_id);

  const settings = await getSettings();
  if (settings.autoConfirm) {
    for (const { id } of await db.q("SELECT id FROM orders WHERE status = 'placed'")) await confirmOrder(id);
  }

  const queue = await db.q(`
    SELECT o.id FROM orders o
      JOIN client_profiles c ON c.id = o.client_id JOIN customer_priorities cp ON cp.id = c.priority_id
     WHERE o.dispatch_state = 'queued'
       AND (o.status = 'ready' OR ? = 0 OR o.pickup_slot_start <= NOW() + INTERVAL ? MINUTE)
     ORDER BY cp.weight + IF(o.urgency = 'express', ?, 0) DESC, o.created_at, o.id`,
  [settings.dispatchLeadMinutes, settings.dispatchLeadMinutes, EXPRESS_WEIGHT]);
  for (const { id } of queue) {
    await offerNext(id).catch((err) => logger.error({ err, orderId: id }, 'Allocation failed for order'));
  }
}

/** Moves placed to confirmed and queues the order for allocation. */
export async function confirmOrder(orderId, actorId = null) {
  const changed = await tx(async (t) => {
    const r = await t.q("UPDATE orders SET status = 'confirmed', dispatch_state = 'queued' WHERE id = ? AND status = 'placed'", [orderId]);
    if (r.affectedRows) await addHistory(t, orderId, 'confirmed', actorId);
    return r.affectedRows > 0;
  });
  if (changed) {
    const o = await loadOrder(orderId);
    await notify(o.clientUserId, { title: 'Order confirmed', body: `${o.orderNo} is confirmed. We are finding a rider.`, orderId });
    await emitStatus(orderId);
  }
  return changed;
}

/** One pass of the queue. Overlapping calls join up instead of running twice. */
export function tick() {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await runOnce();
    } while (again);
  })().finally(() => { running = null; });
  return running;
}

const safeTick = () => tick().catch((err) => logger.error({ err }, 'Dispatch loop failed'));

/** Asks the loop to run now instead of at the next second. */
export function kick() {
  if (timer) setImmediate(safeTick);
}
export function startDispatcher(everyMs = 1000) {
  timer = setInterval(safeTick, everyMs);
}
export async function stopDispatcher() {
  clearInterval(timer);
  timer = null;
  await running;
}
