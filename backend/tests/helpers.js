// Each test file gets its own database, so files run in parallel without interfering.
import { after } from 'node:test';

export async function setup(name) {
  process.env.NODE_ENV = 'test';
  process.env.DB_NAME = `smart_laundry_test_${name}`;
  process.env.MAPS_PROVIDER = 'haversine';
  process.env.PAYMENT_PROVIDER = 'simulated';
  const { migrate } = await import('../scripts/migrate.js');
  await migrate({ fresh: true });
  const { db, pool } = await import('../src/db.js');
  const { createApp } = await import('../src/app.js');
  const auth = await import('../src/services/auth.js');
  const allocation = await import('../src/services/allocation.js');
  const { default: request } = await import('supertest');
  const app = createApp();
  after(() => pool.end());

  const SHOP = { lat: 28.5706, lng: 77.3261 };
  await db.q("INSERT INTO service_zones (id, name, center_lat, center_lng, radius_km) VALUES (1,'Main',?,?,30)", [SHOP.lat, SHOP.lng]);
  await db.q("INSERT INTO services (id, name, unit, unit_weight_kg) VALUES (1,'Wash','kg',1),(2,'Iron','piece',0.5)");
  await db.q('INSERT INTO service_prices (service_id, price, effective_from) VALUES (1,50,NOW(3)),(2,12.5,NOW(3))');

  let n = 0;
  async function user(role) {
    n += 1;
    const u = await auth.createUser({ name: `${role} ${n}`, email: `${role}${n}@test.dev`, phone: '+911234567890', password: 'Passw0rd!', role });
    const token = auth.accessToken(u);
    const call = (method) => (path, body) => request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);
    return { ...u, token, get: call('get'), post: call('post'), put: call('put'), patch: call('patch'), del: call('delete') };
  }
  async function client() {
    const c = await user('client');
    const a = await c.post('/client/addresses', { label: 'Home', line1: '1 Test St', area: 'Sector 1', city: 'Noida', postcode: '201301', ...SHOP });
    return { ...c, addressId: a.body.id };
  }
  /** An available rider at the shop, with a fresh location. */
  async function rider({ lat = SHOP.lat, lng = SHOP.lng, available = 1, idleMin = 60, maxJobs = 4, capacity = 40 } = {}) {
    const r = await user('rider');
    await db.q(`UPDATE rider_profiles SET is_available = ?, last_lat = ?, last_lng = ?, last_location_at = NOW(3), max_jobs = ?,
      capacity_kg = ?, last_assigned_at = NOW(3) - INTERVAL ? MINUTE WHERE id = ?`,
    [available, lat, lng, maxJobs, capacity, idleMin, r.profileId]);
    await db.q('INSERT INTO rider_zones VALUES (?,1)', [r.profileId]);
    return r;
  }
  const basket = (c, extra = {}) => ({
    pickupAddressId: c.addressId,
    deliveryAddressId: c.addressId,
    items: [{ serviceId: 1, quantity: 6 }],
    pickupSlot: { start: new Date(Date.now() + 3600e3).toISOString(), end: new Date(Date.now() + 7200e3).toISOString() },
    ...extra,
  });
  const order = async (c, extra) => (await c.post('/orders', basket(c, extra))).body;
  const row = (id) => db.one('SELECT * FROM orders WHERE id = ?', [id]);
  const offers = (id) => db.q('SELECT * FROM order_assignments WHERE order_id = ? ORDER BY id', [id]);
  const clearRiders = () => db.q('UPDATE rider_profiles SET is_available = 0');
  return { app, request, db, allocation, tick: allocation.tick, user, client, rider, basket, order, row, offers, clearRiders, SHOP };
}
