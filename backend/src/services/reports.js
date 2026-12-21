import { db } from '../db.js';
import { addDays, businessOffset, businessTime, startOfBusinessDay } from '../utils/time.js';

const ymd = (date) => date.toISOString().slice(0, 10);
const utcDay = (s) => new Date(`${s}T00:00:00Z`);
/** [start, end) in UTC for a range of business calendar days. */
const range = ({ from, to }) => [startOfBusinessDay(from), startOfBusinessDay(ymd(addDays(utcDay(to), 1)))];

/** Adds zero rows for days with no data so charts keep an honest time axis. */
function fillDays({ from, to }, rows, empty) {
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const out = [];
  for (let d = utcDay(from); d <= utcDay(to); d = addDays(d, 1)) out.push(byDay.get(ymd(d)) ?? { day: ymd(d), ...empty });
  return out;
}

const DAY = (col) => `DATE_FORMAT(CONVERT_TZ(${col}, '+00:00', ?), '%Y-%m-%d')`;
const COUNT_IF = (cond) => `CAST(SUM(${cond}) AS SIGNED)`;

export async function ordersReport(r) {
  const [a, b] = range(r);
  const [days, byStatus] = await Promise.all([
    db.q(`SELECT ${DAY('created_at')} AS day, COUNT(*) AS orders, ${COUNT_IF("status = 'delivered'")} AS delivered,
                 ${COUNT_IF("status = 'cancelled'")} AS cancelled
            FROM orders WHERE created_at >= ? AND created_at < ? GROUP BY day ORDER BY day`, [businessOffset(), a, b]),
    db.q('SELECT status, COUNT(*) AS orders FROM orders WHERE created_at >= ? AND created_at < ? GROUP BY status', [a, b]),
  ]);
  return { ...r, days: fillDays(r, days, { orders: 0, delivered: 0, cancelled: 0 }), byStatus };
}

export async function revenueReport(r) {
  const [a, b] = range(r);
  const paid = "p.status = 'paid' AND p.paid_at >= ? AND p.paid_at < ?";
  const [days, byService, byMethod] = await Promise.all([
    db.q(`SELECT ${DAY('p.paid_at')} AS day, SUM(p.amount) AS revenue, COUNT(*) AS payments
            FROM payments p WHERE ${paid} GROUP BY day ORDER BY day`, [businessOffset(), a, b]),
    // Item value before express fees and discounts, so it can differ from the total.
    db.q(`SELECT s.name, SUM(i.line_total) AS revenue FROM payments p JOIN order_items i ON i.order_id = p.order_id
            JOIN services s ON s.id = i.service_id WHERE ${paid} GROUP BY s.id ORDER BY revenue DESC`, [a, b]),
    db.q(`SELECT p.method, SUM(p.amount) AS revenue, COUNT(*) AS payments FROM payments p WHERE ${paid} GROUP BY p.method`, [a, b]),
  ]);
  const total = Math.round(days.reduce((s, d) => s + d.revenue, 0) * 100) / 100;
  return { ...r, total, days: fillDays(r, days, { revenue: 0, payments: 0 }), byService, byMethod };
}

export async function ridersReport(r) {
  const [a, b] = range(r);
  const riders = await db.q(`
    SELECT rp.id, u.name, COALESCE(j.offers, 0) AS offers, COALESCE(j.accepted, 0) AS accepted,
           COALESCE(j.completed, 0) AS completed, j.avgResponseSec, COALESCE(e.earned, 0) AS earned, v.rating
      FROM rider_profiles rp JOIN users u ON u.id = rp.user_id AND u.deleted_at IS NULL
      LEFT JOIN (SELECT rider_id, ${COUNT_IF("source = 'auto'")} AS offers,
                        ${COUNT_IF("source = 'auto' AND status = 'accepted'")} AS accepted,
                        ${COUNT_IF('completed_at IS NOT NULL')} AS completed,
                        ROUND(AVG(IF(source = 'auto' AND status IN ('accepted','rejected'),
                          TIMESTAMPDIFF(MICROSECOND, offered_at, responded_at) / 1000000, NULL))) AS avgResponseSec
                   FROM order_assignments WHERE offered_at >= ? AND offered_at < ? GROUP BY rider_id) j ON j.rider_id = rp.id
      LEFT JOIN (SELECT rider_id, SUM(amount) AS earned FROM rider_earnings
                  WHERE created_at >= ? AND created_at < ? GROUP BY rider_id) e ON e.rider_id = rp.id
      LEFT JOIN (SELECT rider_id, ROUND(AVG(rating), 1) AS rating FROM reviews
                  WHERE created_at >= ? AND created_at < ? GROUP BY rider_id) v ON v.rider_id = rp.id
     ORDER BY completed DESC, u.name`, [a, b, a, b, a, b]);
  return { ...r, riders };
}

export async function dashboard() {
  const today = startOfBusinessDay(businessTime().date);
  const [counts, byStatus, queue] = await Promise.all([
    db.one(`SELECT (SELECT COUNT(*) FROM orders WHERE created_at >= ?) AS ordersToday,
                   (SELECT COUNT(*) FROM rider_profiles r JOIN users u ON u.id = r.user_id
                     WHERE r.is_available = 1 AND u.status = 'active') AS activeRiders,
                   (SELECT COUNT(*) FROM orders WHERE dispatch_state IN ('queued','offered','escalated')) AS unassigned,
                   (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'paid' AND paid_at >= ?) AS revenueToday,
                   (SELECT COUNT(*) FROM complaints WHERE status <> 'resolved') AS openComplaints`, [today, today]),
    db.q("SELECT status, COUNT(*) AS orders FROM orders WHERE status NOT IN ('delivered','cancelled') GROUP BY status"),
    db.q(`SELECT o.id, o.order_no AS orderNo, o.status, o.urgency, o.dispatch_state AS dispatchState,
                 o.pickup_slot_start AS slotStart, o.pickup_slot_end AS slotEnd, u.name AS clientName
            FROM orders o JOIN client_profiles c ON c.id = o.client_id JOIN users u ON u.id = c.user_id
           WHERE o.dispatch_state IN ('queued','offered','escalated')
           ORDER BY o.dispatch_state = 'escalated' DESC, o.urgency = 'express' DESC, o.id LIMIT 20`),
  ]);
  return { ...counts, byStatus, queue };
}
