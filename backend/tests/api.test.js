import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './helpers.js';

const t = await setup('api');
const { businessTime } = await import('../src/utils/time.js');
const { db, app, request, tick } = t;
const c = await t.client();
const other = await t.client();
const admin = await t.user('admin');
const api = (method, path) => request(app)[method](`/api/v1${path}`);

test('TC-001 register creates an account with a hashed password', async () => {
  const body = { name: 'Asha', email: 'Asha@Example.com', phone: '+91 98765 43210', password: 'Secret123' };
  const res = await api('post', '/auth/register').send({ ...body, role: 'admin' });
  assert.equal(res.status, 201);
  assert.equal(res.body.user.role, 'client', 'nobody can register as admin');
  assert.match((await db.one("SELECT password_hash FROM users WHERE email = 'asha@example.com'")).password_hash, /^\$2/);
  assert.equal((await api('post', '/auth/register').send(body)).status, 409);
  const bad = await api('post', '/auth/register').send({ ...body, email: 'x', password: 'short' });
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys(bad.body.error.fields).sort(), ['email', 'password']);
});

test('TC-002 wrong password gives 401 and no token', async () => {
  const res = await api('post', '/auth/login').send({ email: c.email, password: 'wrong' });
  assert.equal(res.status, 401);
  assert.equal(res.body.accessToken, undefined);
  assert.equal(res.headers['set-cookie'], undefined);
});

test('refresh cookie renews, and logout or a password change revokes it', async () => {
  const login = async (password) => {
    const r = await api('post', '/auth/login').send({ email: other.email, password });
    assert.match(r.headers['set-cookie'][0], /^refresh_client=.*HttpOnly.*SameSite=Strict/);
    return r.headers['set-cookie'][0].split(';')[0];
  };
  const refresh = (cookie, origin = 'http://localhost:5173') =>
    api('post', '/auth/refresh').set('Cookie', cookie).set('Origin', origin).send({ role: 'client' });
  const first = await login('Passw0rd!');
  assert.equal((await refresh(first)).status, 200);
  assert.equal((await refresh(first, 'https://evil.example')).status, 403);
  await api('post', '/auth/logout').set('Cookie', first).send({ role: 'client' });
  assert.equal((await refresh(first)).status, 401);
  const second = await login('Passw0rd!');
  assert.equal((await other.post('/auth/change-password', { currentPassword: 'nope', newPassword: 'N3wPassword' })).status, 400);
  assert.equal((await other.post('/auth/change-password', { currentPassword: 'Passw0rd!', newPassword: 'N3wPassword' })).status, 200);
  assert.equal((await refresh(second)).status, 401);
  await login('N3wPassword');
});

test('TC-003 roles and ownership are enforced', async () => {
  const o = await t.order(c);
  for (const path of ['', '/history', '/tracking', '/invoice']) {
    assert.equal((await other.get(`/orders/${o.id}${path}`)).status, 403, path);
  }
  assert.equal((await other.patch(`/orders/${o.id}/cancel`, {})).status, 403);
  assert.equal((await other.post('/payments', { orderId: o.id, method: 'cash' })).status, 404);
  assert.equal((await other.post('/orders', t.basket(c))).status, 400, 'another client\'s address');
  assert.equal((await c.get('/orders/999999')).status, 404);
  assert.equal((await api('get', '/orders')).status, 401);
  const rider = await t.rider({ available: 0 });
  for (const u of [c, rider]) {
    for (const path of ['/admin/dashboard', '/admin/clients', '/admin/settings', '/reports/orders?from=2026-01-01&to=2026-01-02']) {
      assert.equal((await u.get(path)).status, 403, path);
    }
  }
  assert.equal((await rider.get(`/orders/${o.id}`)).status, 403);
  assert.equal((await rider.post('/orders', t.basket(c))).status, 403);
  assert.equal((await c.patch(`/orders/${o.id}/status`, { status: 'delivered' })).status, 403);
});

test('TC-004 placing an order returns 201, writes history and prices it exactly', async () => {
  await db.q("INSERT INTO promo_codes (code, type, value, min_order, max_uses) VALUES ('TEN','percent',10,100,1)");
  const extra = { urgency: 'express', promoCode: 'ten', items: [{ serviceId: 1, quantity: 6 }, { serviceId: 2, quantity: 3 }] };
  const res = await c.post('/orders', t.basket(c, extra));
  assert.equal(res.status, 201);
  assert.equal(res.body.status, 'placed');
  assert.match(res.body.orderNo, /^LDY-\d{6}$/);
  assert.equal(res.body.totalAmount, 388.13); // 337.50 + 25% express (84.38) - 10% (33.75)
  const history = (await c.get(`/orders/${res.body.id}/history`)).body;
  assert.deepEqual(history.map((h) => [h.status, h.actor]), [['placed', c.name]]);
  assert.equal((await c.post('/orders', t.basket(c, extra))).status, 400, 'the code had one use');
  await c.patch(`/orders/${res.body.id}/cancel`, {});
  assert.equal((await db.one("SELECT used_count AS n FROM promo_codes WHERE code = 'TEN'")).n, 0, 'cancelling frees the code');
});

test('order input is validated', async () => {
  const past = { start: '2020-01-01T10:00:00Z', end: '2020-01-01T11:00:00Z' };
  const bad = [
    { items: [] }, { pickupSlot: past }, { items: [{ serviceId: 1, quantity: -1 }] }, { items: [{ serviceId: 99, quantity: 1 }] },
    { items: [{ serviceId: 2, quantity: 1.5 }] }, { promoCode: 'NOPE' }, { pickupAddressId: { id: 1 } },
  ];
  for (const extra of bad) assert.equal((await c.post('/orders', t.basket(c, extra))).status, 400, JSON.stringify(extra));
  assert.equal((await api('post', '/auth/login').set('Content-Type', 'application/json').send('{bad')).status, 400);
});

test('TC-011 SQL in a search field is treated as text', async () => {
  for (const q of ["' OR 1=1 --", '"; DROP TABLE orders; --', '%', '\\']) {
    for (const path of ['/orders', '/admin/clients', '/admin/riders', '/admin/audit-logs']) {
      const res = await admin.get(`${path}?q=${encodeURIComponent(q)}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.total, 0, `${path} ${q}`);
    }
  }
});

test('full journey: pickup, laundry, delivery, cash, earnings, invoice, review', async () => {
  const rider = await t.rider();
  const o = await t.order(c, { urgency: 'express' });
  await tick();
  const { offer } = (await rider.get('/rider/assignments')).body;
  assert.equal(offer.orderId, o.id);
  assert.equal(offer.clientName, undefined);
  await rider.post(`/assignments/${offer.assignmentId}/accept`);

  const seen = (await rider.get(`/orders/${o.id}`)).body;
  assert.equal(seen.clientPhone, c.phone);
  assert.equal(/otp/i.test(JSON.stringify([seen, (await rider.get('/orders')).body])), false, 'riders never see the codes');
  const codes = (await c.get(`/orders/${o.id}`)).body;
  const step = (body, who = rider) => who.patch(`/orders/${o.id}/status`, body);

  assert.equal((await step({ status: 'delivered', otp: codes.deliveryOtp })).status, 409, 'cannot skip steps');
  assert.equal((await step({ status: 'picked_up', otp: 'xxxx' })).status, 400);
  assert.equal((await step({ status: 'picked_up', otp: codes.pickupOtp })).status, 200);
  assert.equal((await c.patch(`/orders/${o.id}/cancel`, {})).status, 409);
  assert.equal((await step({ status: 'processing' })).status, 200);
  const redacted = (await rider.get(`/orders/${o.id}`)).body;
  assert.equal(redacted.clientPhone, undefined, 'contact details go once the job is done');
  assert.equal(redacted.pickupAddress.line1, undefined);
  assert.equal((await step({ status: 'ready' })).status, 403);
  assert.equal((await step({ status: 'ready' }, admin)).status, 200);
  assert.equal((await step({ status: 'out_for_delivery' }, admin)).status, 409, 'needs a delivery rider');

  // Earlier tests left orders in the queue, so assign this leg by hand.
  assert.equal((await admin.post(`/admin/orders/${o.id}/assign`, { riderId: rider.profileId })).status, 200);
  assert.equal((await step({ status: 'out_for_delivery' })).status, 200);
  assert.equal((await c.get(`/orders/${o.id}/tracking`)).body.rider.name, rider.name);
  assert.equal((await c.post('/payments', { orderId: o.id, method: 'cash' })).body.status, 'pending');
  assert.equal((await c.post(`/orders/${o.id}/review`, { rating: 5 })).status, 409);
  assert.equal((await step({ status: 'delivered', otp: codes.deliveryOtp, cashCollected: true })).status, 200);
  assert.equal((await c.get(`/orders/${o.id}/tracking`)).body, null, 'no location after delivery');

  assert.equal((await c.get(`/orders/${o.id}/invoice`)).body.paymentStatus, 'paid');
  assert.equal((await rider.get('/rider/earnings')).body.total, 80);
  assert.equal((await c.post(`/orders/${o.id}/review`, { rating: 5, comment: 'Great' })).status, 201);
  assert.equal((await c.post(`/orders/${o.id}/review`, { rating: 1 })).status, 409);
  assert.deepEqual((await c.get(`/orders/${o.id}/history`)).body.map((x) => x.status),
    ['placed', 'confirmed', 'rider_assigned', 'picked_up', 'processing', 'ready', 'ready', 'out_for_delivery', 'delivered']);

  const { date } = businessTime();
  const q = `?from=${date}&to=${date}`;
  const revenue = (await admin.get(`/reports/revenue${q}`)).body;
  assert.equal(revenue.total, 375);
  assert.deepEqual(revenue.days, [{ day: date, revenue: 375, payments: 1 }]);
  const mine = (await admin.get(`/reports/riders${q}`)).body.riders.find((r) => r.id === rider.profileId);
  assert.deepEqual([mine.offers, mine.accepted, mine.completed, mine.earned, mine.rating], [1, 1, 2, 80, 5]);
  assert.equal((await admin.get(`/reports/orders${q}`)).body.days[0].delivered, 1);
  assert.equal((await admin.get('/admin/dashboard')).body.revenueToday, 375);
  await t.clearRiders();
});

test('five wrong codes lock verification until the admin steps in', async () => {
  const rider = await t.rider();
  const o = await t.order(c);
  await admin.post(`/admin/orders/${o.id}/assign`, { riderId: rider.profileId });
  const { pickupOtp } = (await c.get(`/orders/${o.id}`)).body;
  const enter = (otp) => rider.patch(`/orders/${o.id}/status`, { status: 'picked_up', otp });
  for (let i = 0; i < 5; i += 1) assert.equal((await enter('no')).status, 400);
  assert.equal((await enter(pickupOtp)).status, 429);
  assert.equal((await admin.patch(`/orders/${o.id}/status`, { status: 'picked_up' })).status, 200);
  await t.clearRiders();
});

test('online payment, double payment and refund on cancel', async () => {
  const o = await t.order(c);
  const pay = () => c.post('/payments', { orderId: o.id, method: 'upi' });
  const results = await Promise.all([pay(), pay()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  await c.patch(`/orders/${o.id}/cancel`, {});
  assert.equal((await c.get(`/orders/${o.id}`)).body.payment.status, 'refunded');
});

test('editing an address keeps it on past orders', async () => {
  const o = await t.order(other);
  const next = { label: 'New', line1: '2 New St', area: 'B', city: 'Noida', postcode: '1', lat: 28.5, lng: 77.3 };
  const edit = await other.put(`/client/addresses/${other.addressId}`, next);
  assert.equal(edit.status, 200);
  assert.equal((await other.get(`/orders/${o.id}`)).body.pickupAddress.line1, '1 Test St');
  assert.deepEqual((await other.get('/client/addresses')).body.map((a) => a.line1), ['2 New St']);
  assert.equal((await c.del(`/client/addresses/${edit.body.id}`)).status, 404);
});

test('admin manages riders, prices, zones, promos, complaints and settings, all audited', async () => {
  const riderBody = {
    name: 'New Rider', email: 'nr@test.dev', phone: '+911111111111', password: 'Passw0rd!', vehicleType: 'van',
    capacityKg: 100, maxJobs: 6, zoneIds: [1], shifts: [{ weekday: 1, start: '09:00', end: '17:30' }],
  };
  const r = await admin.post('/admin/riders', riderBody);
  assert.equal(r.status, 201);
  const listed = (await admin.get('/admin/riders?q=nr@test')).body.items[0];
  assert.deepEqual([listed.zoneIds, listed.shifts], [[1], riderBody.shifts]);
  assert.equal((await admin.put(`/admin/riders/${r.body.id}`, { ...riderBody, status: 'suspended' })).status, 200);
  assert.equal((await api('post', '/auth/login').send({ email: 'nr@test.dev', password: 'Passw0rd!' })).status, 401);

  const service = (await admin.get('/admin/pricing')).body[0];
  assert.equal((await admin.put('/admin/pricing', { ...service, price: 55 })).status, 200);
  assert.deepEqual(await db.q('SELECT price, effective_to IS NULL AS live FROM service_prices WHERE service_id = 1 ORDER BY id'),
    [{ price: 50, live: 0 }, { price: 55, live: 1 }]);

  assert.equal((await admin.post('/admin/zones', { name: 'Main', centerLat: 1, centerLng: 1, radiusKm: 1 })).status, 409);
  assert.equal((await admin.post('/admin/promo-codes', { code: 'big', type: 'percent', value: 150 })).status, 400);
  assert.equal((await admin.post('/admin/promo-codes', { code: 'flat50', type: 'flat', value: 50 })).body.code, 'FLAT50');
  assert.equal((await admin.put(`/admin/clients/${c.profileId}/priority`, { priorityId: 3 })).status, 200);

  const o = await t.order(c);
  const k = await c.post(`/orders/${o.id}/complaints`, { subject: 'Late', body: 'Very late' });
  assert.equal((await admin.put(`/admin/complaints/${k.body.id}`, { status: 'resolved' })).status, 400);
  assert.equal((await admin.put(`/admin/complaints/${k.body.id}`, { status: 'resolved', resolution: 'Refunded' })).status, 200);
  assert.equal((await c.get(`/orders/${o.id}`)).body.complaints[0].resolution, 'Refunded');

  assert.equal((await admin.put('/admin/settings', { weights: { eta: 1, workload: 1, capacity: 0, fairness: 0 } })).status, 400);
  const weights = { eta: 0.4, workload: 0.3, capacity: 0.2, fairness: 0.1 };
  assert.deepEqual((await admin.put('/admin/settings', { weights, autoConfirm: false })).body.weights, weights);
  assert.equal((await admin.get('/admin/settings')).body.autoConfirm, false);
  await tick();
  assert.equal((await t.row(o.id)).status, 'placed', 'waits for the admin when auto-confirm is off');
  assert.equal((await admin.patch(`/orders/${o.id}/status`, { status: 'confirmed' })).status, 200);

  const actions = new Set((await admin.get('/admin/audit-logs?pageSize=100')).body.items.map((x) => x.action));
  for (const a of ['rider.created', 'rider.updated', 'service.updated', 'promo.created', 'client.priority',
    'complaint.updated', 'settings.updated', 'auth.login_failed']) assert.ok(actions.has(a), a);
});

test('suspending an account blocks its existing token', async () => {
  const x = await t.client();
  await admin.put(`/admin/clients/${x.profileId}`, { name: 'X', phone: '+911234567', status: 'suspended' });
  assert.equal((await x.get('/orders')).status, 401);
});

test('past and active order filters do not overlap', async () => {
  const c = await t.client();
  const [live, dropped] = [await t.order(c), await t.order(c)];
  await c.patch(`/orders/${dropped.id}/cancel`);
  const ids = async (status) => (await c.get(`/orders?status=${status}`)).body.items.map((o) => o.id);
  assert.deepEqual(await ids('active'), [live.id]);
  assert.deepEqual(await ids('past'), [dropped.id]);
});
