import { Router } from 'express';
import { db } from '../db.js';
import { h, validate } from '../middleware/index.js';
import { offerPayload, respond, setAvailability } from '../services/allocation.js';
import { getSettings } from '../services/settings.js';
import { nextStops } from '../services/tracking.js';
import { businessTime, startOfBusinessDay } from '../utils/time.js';
import * as v from '../validators.js';

export const rider = Router();

rider.patch('/availability', validate(v.availability), h(async (req, res) => {
  await setAvailability(req.user.profileId, req.body.available);
  res.json(req.body);
}));

rider.get('/assignments', h(async (req, res) => {
  const [rows, settings, me, stops] = await Promise.all([
    db.q(`SELECT a.id AS assignmentId, a.leg, a.status AS assignmentStatus, a.expires_at AS expiresAt, a.eta_min AS etaMin,
                 a.completed_at AS completedAt, o.id AS orderId, o.order_no AS orderNo, o.status, o.urgency,
                 o.est_weight_kg AS weightKg, o.pickup_slot_start AS slotStart, o.pickup_slot_end AS slotEnd,
                 ad.area, ad.city, e.amount AS earned
            FROM order_assignments a JOIN orders o ON o.id = a.order_id
            JOIN addresses ad ON ad.id = IF(a.leg = 'delivery', o.delivery_address_id, o.pickup_address_id)
            LEFT JOIN rider_earnings e ON e.assignment_id = a.id
           WHERE a.rider_id = ? AND (a.status = 'accepted' OR (a.status = 'offered' AND a.expires_at > NOW(3)))
           ORDER BY a.id DESC LIMIT 100`, [req.user.profileId]),
    getSettings(),
    db.one('SELECT is_available AS available, last_lat AS lat, last_lng AS lng FROM rider_profiles WHERE id = ?', [req.user.profileId]),
    nextStops(req.user.profileId),
  ]);
  const offer = rows.find((r) => r.assignmentStatus === 'offered');
  const accepted = rows.filter((r) => r.assignmentStatus === 'accepted');
  res.json({
    available: Boolean(me.available),
    lastPosition: me.lat == null ? null : { lat: me.lat, lng: me.lng },
    offer: offer ? offerPayload(offer, settings) : null,
    active: accepted.filter((r) => !r.completedAt).reverse().map((r) => ({ ...r, destination: stops.get(r.orderId) ?? null })),
    past: accepted.filter((r) => r.completedAt),
  });
}));

rider.get('/earnings', h(async (req, res) => {
  const { date } = businessTime();
  const today = startOfBusinessDay(date);
  const month = startOfBusinessDay(`${date.slice(0, 7)}-01`);
  const [totals, items] = await Promise.all([
    db.one(`SELECT COALESCE(SUM(IF(created_at >= ?, amount, 0)), 0) AS today,
                   COALESCE(SUM(IF(created_at >= ?, amount, 0)), 0) AS month,
                   COALESCE(SUM(amount), 0) AS total, COUNT(*) AS jobs
              FROM rider_earnings WHERE rider_id = ?`, [today, month, req.user.profileId]),
    db.q(`SELECT e.id, e.amount, e.created_at AS createdAt, a.leg, o.order_no AS orderNo FROM rider_earnings e
            JOIN order_assignments a ON a.id = e.assignment_id JOIN orders o ON o.id = a.order_id
           WHERE e.rider_id = ? ORDER BY e.id DESC LIMIT 100`, [req.user.profileId]),
  ]);
  res.json({ ...totals, items });
}));

export const assignments = Router();
for (const [action, accept] of [['accept', true], ['reject', false]]) {
  assignments.post(`/:id/${action}`, validate(v.idParam, 'params'), h(async (req, res) => {
    res.json(await respond(req.params.id, req.user, accept));
  }));
}
