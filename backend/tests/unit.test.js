import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.BUSINESS_TIMEZONE = 'Asia/Kolkata';
const { suitability } = await import('../src/services/scoring.js');
const { defaults } = await import('../src/services/settings.js');
const { roadEtas } = await import('../src/services/maps.js');
const { haversineKm, estimateMinutes } = await import('../src/utils/geo.js');
const { businessOffset, businessTime, startOfBusinessDay } = await import('../src/utils/time.js');
const { pool } = await import('../src/db.js');
await pool.end();

test('scores match SRS table 11.1 and rider C wins', () => {
  const base = { maxJobs: 4, capacityKg: 40 };
  const score = (r) => Math.round(suitability({ ...base, ...r }, 6, defaults.weights) * 10) / 10;
  assert.equal(score({ etaMin: 8, activeJobs: 1, loadKg: 10, idleMin: 45 }), 72);
  assert.equal(score({ etaMin: 4, activeJobs: 3, loadKg: 28, idleMin: 10 }), 50.4);
  assert.equal(score({ etaMin: 15, activeJobs: 0, loadKg: 0, idleMin: 60 }), 75.3);
});

test('haversine distance is right for a known pair', () => {
  const km = haversineKm({ lat: 28.6139, lng: 77.209 }, { lat: 19.076, lng: 72.8777 }); // Delhi to Mumbai
  assert.ok(Math.abs(km - 1148) < 10, `${km}`);
});

test('business time uses the configured zone', () => {
  const t = new Date('2026-12-20T20:00:00Z'); // 01:30 on Monday in Kolkata
  assert.deepEqual(businessTime(t), { weekday: 1, time: '01:30:00', date: '2026-12-21' });
  assert.equal(businessOffset(t), '+05:30');
  assert.equal(startOfBusinessDay('2026-12-21').toISOString(), '2026-12-20T18:30:00.000Z');
});

test('OSRM durations are used, and failures fall back to straight-line time', async (t) => {
  const origins = [{ lat: 28.5, lng: 77.3 }, { lat: 28.6, lng: 77.4 }];
  const dest = { lat: 28.55, lng: 77.35 };
  let fail = false;
  let url;
  const server = http.createServer((req, res) => {
    url = req.url;
    res.statusCode = fail ? 500 : 200;
    res.end(JSON.stringify({ durations: [[600], [null]] }));
  }).listen(0);
  t.after(() => server.close());
  await new Promise((r) => { server.once('listening', r); });
  const maps = { provider: 'osrm', osrmUrl: `http://localhost:${server.address().port}` };
  assert.deepEqual(await roadEtas(origins, dest, maps), [10, estimateMinutes(origins[1], dest)]);
  assert.match(url, /sources=0;1&destinations=2$/);
  fail = true;
  assert.deepEqual(await roadEtas(origins, dest, maps), origins.map((o) => estimateMinutes(o, dest)));
});

test('an unreachable database gives 503 with a plain message, other faults 500', async () => {
  process.env.NODE_ENV = 'test';
  const { errorHandler } = await import('../src/middleware/index.js');
  const send = (err) => {
    const res = { status(s) { this.code = s; return this; }, json(b) { this.body = b; return this; } };
    errorHandler(err, { log: { error() {} } }, res);
    return [res.code, res.body.error.message];
  };
  assert.equal(send(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))[0], 503);
  assert.equal(send(new Error('Pool is closed.'))[0], 503);
  assert.match(send(new Error('Pool is closed.'))[1], /temporarily unavailable/);
  assert.deepEqual(send(new TypeError('x is undefined')), [500, 'Something went wrong on our side. Please try again.']);
});

test('SQL avoids MySQL-only features that TiDB rejects', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../src/services/', import.meta.url);
  const routes = new URL('../src/routes/', import.meta.url);
  const files = [...readdirSync(dir).map((f) => new URL(f, dir)), ...readdirSync(routes).map((f) => new URL(f, routes))];
  for (const f of files) {
    const sql = readFileSync(f, 'utf8');
    assert.doesNotMatch(sql, /FOR UPDATE OF|FOR SHARE OF|ST_[A-Z]\w*\(|POINT\(|SKIP LOCKED|NOWAIT/, f.pathname);
  }
});
