import assert from 'node:assert/strict';
import http from 'node:http';
import { after, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { io as connect } from 'socket.io-client';
import { setup } from './helpers.js';

const t = await setup('sockets');
const { attachSockets } = await import('../src/sockets.js');
const { config } = await import('../src/config.js');
const server = http.createServer(t.app);
const io = attachSockets(server);
await new Promise((r) => { server.listen(0, r); });
const open = [];
after(async () => {
  open.forEach((s) => s.close());
  await io.close();
});

function socket(token) {
  const s = connect(`http://localhost:${server.address().port}`, { auth: { token }, transports: ['websocket'], reconnection: false });
  open.push(s);
  return new Promise((resolve, reject) => {
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
}
const next = (s, event, match = () => true) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`no ${event} within 2 s`)), 2000);
  s.on(event, function handler(p) {
    if (!match(p)) return;
    clearTimeout(timer);
    s.off(event, handler);
    resolve(p);
  });
});
const send = (s, event, payload) => s.timeout(2000).emitWithAck(event, payload);

const c = await t.client();
const stranger = await t.client();
const admin = await t.user('admin');
const rider = await t.rider();

test('TC-010 expired, missing and forged tokens are refused', async () => {
  const claims = [{ role: 'client' }, config.jwtSecret, { subject: String(c.id) }];
  await assert.rejects(socket(jwt.sign(claims[0], claims[1], { ...claims[2], expiresIn: -10 })), /unauthorized/);
  await assert.rejects(socket(undefined), /unauthorized/);
  await assert.rejects(socket(jwt.sign(claims[0], 'x'.repeat(40), claims[2])), /unauthorized/);
});

test('TC-009 offer, accept and live position reach the right people only', async () => {
  const [cs, ss, as, rs] = await Promise.all([c, stranger, admin, rider].map((u) => socket(u.token)));
  const leaked = [];
  ss.on('rider:position', (p) => leaked.push(p));
  const o = await t.order(c);
  assert.equal((await send(ss, 'order:subscribe', { orderId: o.id })).ok, false);
  assert.equal((await send(cs, 'order:subscribe', { orderId: o.id })).ok, true);

  const offered = next(rs, 'assignment:offered');
  await t.tick();
  const offer = await offered;
  assert.equal(offer.orderId, o.id);
  assert.ok(offer.expiresInSec > 50 && offer.area);
  assert.equal('clientName' in offer, false);

  assert.equal((await send(cs, 'assignment:respond', { assignmentId: offer.assignmentId, accept: true })).ok, false, 'wrong role');
  const status = next(cs, 'order:status', (p) => p.status === 'rider_assigned');
  const note = next(cs, 'notification:new', (p) => p.title === 'Rider assigned');
  assert.equal((await send(rs, 'assignment:respond', { assignmentId: offer.assignmentId, accept: true })).ok, true);
  await Promise.all([status, note]);

  const atClient = next(cs, 'rider:position');
  const atAdmin = next(as, 'rider:position');
  await send(rs, 'rider:location', { lat: 28.58, lng: 77.33, accuracy: 12, ts: 1797600000 });
  const p = await atClient;
  assert.deepEqual([p.orderId, p.lat, p.lng], [o.id, 28.58, 77.33]);
  assert.ok(p.etaMin >= 1);
  assert.equal((await atAdmin).riderId, rider.profileId);
  assert.equal(leaked.length, 0);
  assert.equal((await send(rs, 'rider:location', { lat: 200, lng: 0 })).ok, false);
  assert.equal((await send(cs, 'rider:location', { lat: 1, lng: 1 })).ok, false);
  assert.equal((await admin.get('/admin/riders/locations')).body[0].jobs[0].orderId, o.id);
});

test('an off-duty rider with no job is not tracked', async () => {
  const idle = await t.rider({ available: 0 });
  const s = await socket(idle.token);
  assert.equal((await send(s, 'rider:location', { lat: 28.1, lng: 77.1 })).data, false);
  const row = await t.db.one('SELECT last_lat FROM rider_profiles WHERE id = ?', [idle.profileId]);
  assert.notEqual(row.last_lat, 28.1);
});

test('suspending a user closes their socket', async () => {
  const x = await t.client();
  const s = await socket(x.token);
  const closed = next(s, 'disconnect');
  await admin.put(`/admin/clients/${x.profileId}`, { name: 'X', phone: '+911234567', status: 'suspended' });
  await closed;
});
