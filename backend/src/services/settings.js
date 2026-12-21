import { z } from 'zod';
import { db } from '../db.js';

const num = (min, max) => z.number().min(min).max(max);
const int = (min, max) => num(min, max).int();

export const settingsSchema = z.object({
  shopName: z.string().trim().min(1).max(80),
  shopAddress: z.string().trim().max(200),
  shopLat: num(-90, 90),
  shopLng: num(-180, 180),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter code such as INR'),
  autoConfirm: z.boolean(),
  expressSurchargePct: num(0, 200),
  riderPayPickup: num(0, 100000),
  riderPayDelivery: num(0, 100000),
  weights: z.object({ eta: num(0, 1), workload: num(0, 1), capacity: num(0, 1), fairness: num(0, 1) })
    .refine((w) => Math.abs(w.eta + w.workload + w.capacity + w.fairness - 1) < 0.001, 'Weights must add up to 1'),
  maxAttempts: int(1, 50),
  offerTimeoutSec: int(10, 900),
  expressOfferTimeoutSec: int(10, 900),
  searchRadiusKm: num(0.5, 200),
  expressSearchRadiusKm: num(0.5, 200),
  shortlistSize: int(1, 25),
  freshLocationSec: int(30, 3600),
  dispatchLeadMinutes: int(0, 10080),
  gpsRetentionDays: int(1, 365),
});

export const defaults = {
  shopName: 'Smart Laundry',
  shopAddress: 'Sector 18, Noida',
  shopLat: 28.5706,
  shopLng: 77.3261,
  currency: 'INR',
  autoConfirm: true,
  expressSurchargePct: 25,
  riderPayPickup: 40,
  riderPayDelivery: 40,
  weights: { eta: 0.45, workload: 0.3, capacity: 0.15, fairness: 0.1 },
  maxAttempts: 5,
  offerTimeoutSec: 60,
  expressOfferTimeoutSec: 30,
  searchRadiusKm: 10,
  expressSearchRadiusKm: 20,
  shortlistSize: 5,
  freshLocationSec: 120,
  dispatchLeadMinutes: 0, // 0 = offer as soon as the order is confirmed (FR-020)
  gpsRetentionDays: 60,
};

export async function getSettings() {
  const rows = await db.q('SELECT name, value FROM settings');
  return { ...defaults, ...Object.fromEntries(rows.filter((r) => r.name in defaults).map((r) => [r.name, r.value])) };
}

export async function saveSettings(changes) {
  const entries = Object.entries(changes);
  if (entries.length) {
    await db.q('REPLACE INTO settings (name, value) VALUES ?', [entries.map(([k, v]) => [k, JSON.stringify(v)])]);
  }
  return getSettings();
}
