// Live rider location (SRS chapter 12).
import { db } from '../db.js';
import { roadEtas } from './maps.js';
import { emitTo } from './realtime.js';
import { getSettings } from './settings.js';

const HISTORY_EVERY_MS = 20000;
const ETA_CACHE_MS = 30000;
const lastSaved = new Map(); // riderId -> time
const etaCache = new Map(); // order, status and rider -> { at, etaMin }

const JOBS_SQL = `
  SELECT oa.rider_id AS riderId, oa.leg, o.id AS orderId, o.order_no AS orderNo, o.status,
         p.lat AS pLat, p.lng AS pLng, d.lat AS dLat, d.lng AS dLng
    FROM order_assignments oa JOIN orders o ON o.id = oa.order_id
    JOIN addresses p ON p.id = o.pickup_address_id JOIN addresses d ON d.id = o.delivery_address_id
   WHERE oa.status = 'accepted' AND oa.completed_at IS NULL AND `;

/** Where the rider is heading next for a job. */
export function destination(job, settings) {
  if (job.status === 'rider_assigned') return { lat: job.pLat, lng: job.pLng, kind: 'pickup' };
  if (job.status === 'out_for_delivery') return { lat: job.dLat, lng: job.dLng, kind: 'delivery' };
  return { lat: settings.shopLat, lng: settings.shopLng, kind: 'laundry' };
}

async function etaFor(job, from, settings) {
  const key = `${job.orderId}:${job.status}:${job.riderId}`;
  const hit = etaCache.get(key);
  if (hit && Date.now() - hit.at < ETA_CACHE_MS) return hit.etaMin;
  const [min] = await roadEtas([from], destination(job, settings));
  if (etaCache.size > 5000) etaCache.clear();
  const etaMin = Math.max(1, Math.round(min));
  etaCache.set(key, { at: Date.now(), etaMin });
  return etaMin;
}

/** Next stop for each of a rider's active jobs, keyed by order id. */
export async function nextStops(riderId) {
  const [jobs, settings] = await Promise.all([db.q(`${JOBS_SQL} oa.rider_id = ?`, [riderId]), getSettings()]);
  return new Map(jobs.map((j) => [j.orderId, destination(j, settings)]));
}

/** Stores a rider's position and sends it to the people allowed to see it. */
export async function recordLocation(rider, { lat, lng, accuracy = null }) {
  const [profile, jobs] = await Promise.all([
    db.one('SELECT is_available FROM rider_profiles WHERE id = ?', [rider.profileId]),
    db.q(`${JOBS_SQL} oa.rider_id = ?`, [rider.profileId]),
  ]);
  if (!profile.is_available && !jobs.length) return false; // privacy: off duty means no tracking

  const acc = accuracy == null ? null : Math.min(65535, Math.round(accuracy));
  await db.q('UPDATE rider_profiles SET last_lat = ?, last_lng = ?, last_location_at = NOW(3) WHERE id = ?', [lat, lng, rider.profileId]);
  if (Date.now() - (lastSaved.get(rider.profileId) ?? 0) >= HISTORY_EVERY_MS) {
    lastSaved.set(rider.profileId, Date.now());
    await db.q('INSERT INTO rider_locations (rider_id, lat, lng, accuracy_m, recorded_at) VALUES (?,?,?,?,NOW())',
      [rider.profileId, lat, lng, acc]);
  }
  const base = { riderId: rider.profileId, riderName: rider.name, lat, lng };
  if (!jobs.length) {
    emitTo('admin', 'rider:position', { ...base, orderId: null, etaMin: null });
    return true;
  }
  const settings = await getSettings();
  for (const job of jobs) {
    const etaMin = await etaFor(job, { lat, lng }, settings);
    emitTo(['admin', `order:${job.orderId}`], 'rider:position', { ...base, orderId: job.orderId, etaMin });
  }
  return true;
}

/** Latest position for one order, or null when no rider is on the job. */
export async function trackOrder(orderId) {
  const job = await db.one(`${JOBS_SQL} o.id = ?`, [orderId]);
  if (!job) return null;
  const [rider, settings] = await Promise.all([
    db.one(`SELECT u.name, u.phone, rp.last_lat AS lat, rp.last_lng AS lng, rp.last_location_at AS at,
                   rp.vehicle_type AS vehicle, rp.vehicle_no AS vehicleNo
              FROM rider_profiles rp JOIN users u ON u.id = rp.user_id WHERE rp.id = ?`, [job.riderId]),
    getSettings(),
  ]);
  const position = rider.lat == null ? null : { lat: rider.lat, lng: rider.lng, at: rider.at };
  return {
    orderId,
    leg: job.leg,
    rider: { id: job.riderId, name: rider.name, phone: rider.phone, vehicle: rider.vehicle, vehicleNo: rider.vehicleNo },
    position,
    destination: destination(job, settings),
    etaMin: position && await etaFor(job, position, settings),
  };
}

/** All riders on duty, for the admin map (FR-032). */
export async function activeRiders() {
  const riders = await db.q(`
    SELECT rp.id, u.name, u.phone, rp.last_lat AS lat, rp.last_lng AS lng, rp.last_location_at AS at, rp.is_available AS available
      FROM rider_profiles rp JOIN users u ON u.id = rp.user_id
     WHERE u.status = 'active' AND u.deleted_at IS NULL AND rp.last_lat IS NOT NULL
       AND (rp.is_available = 1 OR EXISTS (SELECT 1 FROM order_assignments a
             WHERE a.rider_id = rp.id AND a.status = 'accepted' AND a.completed_at IS NULL))`);
  const jobs = await db.q(`${JOBS_SQL} TRUE`);
  return riders.map((r) => ({
    ...r,
    jobs: jobs.filter((j) => j.riderId === r.id).map(({ orderId, orderNo, status, leg }) => ({ orderId, orderNo, status, leg })),
  }));
}

/** Deletes location history past the retention limit, and dead refresh tokens. */
export async function purgeOldData() {
  const { gpsRetentionDays } = await getSettings();
  await db.q('DELETE FROM rider_locations WHERE recorded_at < NOW() - INTERVAL ? DAY', [gpsRetentionDays]);
  await db.q('DELETE FROM refresh_tokens WHERE expires_at < NOW() - INTERVAL 1 DAY');
}
