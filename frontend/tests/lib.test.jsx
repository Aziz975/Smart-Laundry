import { expect, test, vi } from 'vitest';
import { bucket, niceMax } from '../src/components/Charts.jsx';
import { money } from '../src/lib/format.js';
import { stepTowards } from '../src/lib/gps.js';
import { toCsv } from '../src/pages/admin/Analytics.jsx';
import { pickupWindows } from '../src/pages/client/NewOrder.jsx';

test('pickup windows that are over, or nearly over, are not offered', () => {
  expect(pickupWindows('2026-12-21', new Date(2026, 11, 20, 9))).toHaveLength(6);
  const left = pickupWindows('2026-12-21', new Date(2026, 11, 21, 13, 50));
  expect(left.map((w) => w.start.getHours())).toEqual([14, 16, 18]);
  expect(pickupWindows('2026-12-21', new Date(2026, 11, 21, 19, 50))).toEqual([]);
});

test('CSV export quotes cells and defuses formulas but keeps numbers', () => {
  expect(toCsv([['=1+1', 'a "b"', null, -5]])).toBe('"\'=1+1","a ""b""","","-5"');
});

test('long date ranges are grouped into weeks without losing any value', () => {
  const rows = Array.from({ length: 90 }, (_, i) => ({ day: `d${i}`, n: 1 }));
  expect(bucket(rows.slice(0, 45), 'n')).toHaveLength(45);
  const weeks = bucket(rows, 'n');
  expect(weeks).toHaveLength(13);
  expect(weeks.reduce((s, w) => s + w.value, 0)).toBe(90);
});

test('chart axis always covers the largest value', () => {
  for (const n of [0, 2, 3, 11, 99, 101, 7400]) expect(niceMax(n)).toBeGreaterThanOrEqual(n);
});

test('the GPS simulator moves by the step and stops at the target', () => {
  const from = { lat: 28.57, lng: 77.32 };
  const to = { lat: 28.6, lng: 77.32 };
  const p = stepTowards(from, to, 0.12);
  expect((p.lat - from.lat) * 111.32).toBeCloseTo(0.12, 3);
  expect(stepTowards(from, to, 100)).toEqual(to);
});

test('money shows paise only when there are any', () => {
  expect(money(300)).toBe('₹300');
  expect(money(12.5)).toBe('₹12.50');
});

const reply = (status, body) => ({ status, ok: status < 400, json: async () => body });

test('an expired token is refreshed once and both waiting requests are repeated', async () => {
  vi.resetModules();
  const http = await import('../src/lib/api.js');
  let current = 'old';
  const fetch = vi.fn(async (url, { headers }) => {
    if (url.endsWith('/auth/login')) return reply(200, { accessToken: 'old', user: { id: 1, role: 'client' } });
    if (url.endsWith('/auth/refresh')) { current = 'new'; return reply(200, { accessToken: 'new', user: { id: 1, role: 'client' } }); }
    return headers.Authorization === `Bearer ${current}` && current === 'new' ? reply(200, { url }) : reply(401, {});
  });
  vi.stubGlobal('fetch', fetch);
  await http.login({});
  const [a, b] = await Promise.all([http.api('/a'), http.api('/b')]);
  expect(a.url).toMatch(/\/a$/);
  expect(b.url).toMatch(/\/b$/);
  expect(fetch.mock.calls.filter(([u]) => u.endsWith('/auth/refresh'))).toHaveLength(1);
});

test('when the refresh is refused the user is signed out', async () => {
  vi.resetModules();
  const http = await import('../src/lib/api.js');
  const signedOut = vi.fn();
  http.setSignedOutHandler(signedOut);
  vi.stubGlobal('fetch', vi.fn(async (url) => (
    url.endsWith('/auth/login') ? reply(200, { accessToken: 'old', user: { role: 'client' } }) : reply(401, { error: { message: 'Please sign in' } }))));
  await http.login({});
  await expect(http.api('/orders')).rejects.toThrow('Please sign in');
  expect(signedOut).toHaveBeenCalledOnce();
});
