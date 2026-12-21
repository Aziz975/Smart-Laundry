import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { setup } from './helpers.js';

const t = await setup('allocation');
const { db, tick, order, row, offers, SHOP } = t;
const c = await t.client();
const admin = await t.user('admin');
beforeEach(async () => {
  await t.clearRiders();
  await db.q("UPDATE order_assignments SET status = 'cancelled' WHERE status IN ('offered','accepted')");
  await db.q("UPDATE orders SET dispatch_state = 'none', status = 'cancelled'");
  await db.q('DELETE FROM settings');
});

test('TC-005 the best score gets the offer, not the nearest rider', async () => {
  const near = await t.rider({ idleMin: 0, maxJobs: 2 });
  const far = await t.rider({ lat: SHOP.lat + 0.01 });
  const { insertId } = await db.q(
    `INSERT INTO orders (order_no, client_id, pickup_address_id, delivery_address_id, est_weight_kg, pickup_slot_start,
       pickup_slot_end, pickup_otp, delivery_otp, status) VALUES ('BUSY',?,?,?,28,NOW(),NOW(),'1','1','picked_up')`,
    [c.profileId, c.addressId, c.addressId]);
  await db.q(
    `INSERT INTO order_assignments (order_id, rider_id, leg, status, offered_at, expires_at)
     VALUES (?,?,'pickup','accepted',NOW(3),NOW(3))`, [insertId, near.profileId]);
  const o = await order(c);
  await tick();
  const [offer] = await offers(o.id);
  assert.equal(offer.rider_id, far.profileId);
  assert.equal(offer.status, 'offered');
  assert.equal((await row(o.id)).status, 'confirmed');
});

test('TC-006 rejection moves the offer to the next rider', async () => {
  const [a, b] = [await t.rider(), await t.rider({ lat: SHOP.lat + 0.02 })];
  const o = await order(c);
  await tick();
  const [first] = await offers(o.id);
  assert.equal(first.rider_id, a.profileId);
  assert.equal((await b.post(`/assignments/${first.id}/reject`)).status, 403);
  assert.equal((await a.post(`/assignments/${first.id}/reject`)).status, 200);
  assert.equal((await a.post(`/assignments/${first.id}/accept`)).status, 409);
  await tick();
  assert.deepEqual((await offers(o.id)).map((x) => [x.rider_id, x.status]), [[a.profileId, 'rejected'], [b.profileId, 'offered']]);
});

test('TC-007 a timed-out offer expires and the next rider is asked', async () => {
  const [a, b] = [await t.rider(), await t.rider({ lat: SHOP.lat + 0.02 })];
  const o = await order(c);
  await tick();
  await db.q('UPDATE order_assignments SET expires_at = NOW(3) - INTERVAL 1 SECOND WHERE order_id = ?', [o.id]);
  const [first] = await offers(o.id);
  assert.equal((await a.post(`/assignments/${first.id}/accept`)).status, 409, 'late accept is refused');
  await tick();
  assert.deepEqual((await offers(o.id)).map((x) => [x.rider_id, x.status]), [[a.profileId, 'expired'], [b.profileId, 'offered']]);
});

test('TC-008 no eligible rider sends the order to the admin queue with an alert', async () => {
  const o = await order(c);
  await tick();
  assert.equal((await row(o.id)).dispatch_state, 'escalated');
  const alerts = (await admin.get('/notifications')).body.filter((x) => x.orderId === o.id && /needs a rider/.test(x.title));
  assert.equal(alerts.length, 1);
  assert.ok((await admin.get('/orders?unassigned=true')).body.items.some((x) => x.id === o.id));
  // A rider comes online and the admin runs allocation again.
  await t.rider();
  assert.equal((await admin.post(`/admin/orders/${o.id}/auto-assign`)).body.dispatchState, 'offered');
  assert.equal((await admin.post(`/admin/orders/${o.id}/auto-assign`)).status, 409);
});

test('each eligibility rule excludes a rider', async () => {
  const cases = {
    unavailable: 'UPDATE rider_profiles SET is_available = 0 WHERE id = ?',
    'stale GPS': 'UPDATE rider_profiles SET last_location_at = NOW(3) - INTERVAL 5 MINUTE WHERE id = ?',
    'no zone': 'DELETE FROM rider_zones WHERE rider_id = ?',
    'too small': 'UPDATE rider_profiles SET capacity_kg = 5 WHERE id = ?',
    'too far': 'UPDATE rider_profiles SET last_lat = last_lat + 0.2 WHERE id = ?',
    'off shift': "INSERT INTO rider_shifts (rider_id, weekday, start_time, end_time) SELECT ?, (WEEKDAY(NOW()) + 4) % 7, '00:00', '23:59'",
    suspended: "UPDATE users SET status = 'suspended' WHERE id = (SELECT user_id FROM rider_profiles WHERE id = ?)",
  };
  for (const [name, sql] of Object.entries(cases)) {
    const r = await t.rider();
    await db.q(sql, [r.profileId]);
    const o = await order(c);
    await tick();
    assert.equal((await row(o.id)).dispatch_state, 'escalated', name);
    await t.clearRiders();
  }
});

test('express goes first, and the other order waits for the rider instead of escalating', async () => {
  const r = await t.rider();
  const plain = await order(c);
  const express = await order(c, { urgency: 'express' });
  await tick();
  const [offer] = await offers(express.id);
  assert.equal(offer.rider_id, r.profileId);
  assert.equal((await offers(plain.id)).length, 0);
  assert.equal((await row(plain.id)).dispatch_state, 'queued');
  await r.post(`/assignments/${offer.id}/accept`);
  await tick();
  assert.equal((await offers(plain.id)).length, 1);
});

test('simultaneous allocations never offer one rider two jobs', async () => {
  await t.rider();
  const ids = [];
  for (let i = 0; i < 4; i += 1) ids.push((await order(c)).id);
  await db.q("UPDATE orders SET status = 'confirmed', dispatch_state = 'queued' WHERE id IN (?)", [ids]);
  await Promise.all([...ids, ...ids].map((id) => t.allocation.offerNext(id)));
  const { n } = await db.one("SELECT COUNT(*) AS n FROM order_assignments WHERE order_id IN (?) AND status = 'offered'", [ids]);
  assert.equal(n, 1);
});

test('going offline ends a pending offer, and the attempt limit escalates', async () => {
  await db.q("REPLACE INTO settings VALUES ('maxAttempts', '1')");
  const a = await t.rider();
  await t.rider({ lat: SHOP.lat + 0.02 });
  const o = await order(c);
  await tick();
  await a.patch('/rider/availability', { available: false });
  assert.equal((await offers(o.id))[0].status, 'expired');
  await tick();
  assert.equal((await row(o.id)).dispatch_state, 'escalated');
});

test('manual assignment replaces the current rider before pickup', async () => {
  const [a, b] = [await t.rider(), await t.rider({ available: 0 })];
  const o = await order(c);
  await tick();
  const [offer] = await offers(o.id);
  await a.post(`/assignments/${offer.id}/accept`);
  assert.equal((await admin.post(`/admin/orders/${o.id}/assign`, { riderId: a.profileId })).status, 409);
  assert.equal((await admin.post(`/admin/orders/${o.id}/assign`, { riderId: b.profileId })).status, 200);
  assert.deepEqual((await offers(o.id)).map((x) => [x.rider_id, x.status, x.source]),
    [[a.profileId, 'cancelled', 'auto'], [b.profileId, 'accepted', 'manual']]);
  assert.equal((await a.get(`/orders/${o.id}`)).status, 403, 'the old rider loses access');
});

test('cancelling during an offer withdraws it', async () => {
  const a = await t.rider();
  const o = await order(c);
  await tick();
  assert.equal((await c.patch(`/orders/${o.id}/cancel`, {})).status, 200);
  const [offer] = await offers(o.id);
  assert.equal(offer.status, 'cancelled');
  assert.equal((await a.post(`/assignments/${offer.id}/accept`)).status, 409);
});
