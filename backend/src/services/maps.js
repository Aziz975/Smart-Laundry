import { config } from '../config.js';
import { estimateMinutes } from '../utils/geo.js';
import { logger } from '../utils/logger.js';

const TIMEOUT_MS = 4000;

async function json(url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Maps provider returned ${res.status}`);
  return res.json();
}

const providers = {
  async osrm(origins, dest, { osrmUrl }) {
    const coords = [...origins, dest].map((p) => `${p.lng},${p.lat}`).join(';');
    const sources = origins.map((_, i) => i).join(';');
    const data = await json(`${osrmUrl}/table/v1/driving/${coords}?sources=${sources}&destinations=${origins.length}`);
    return data.durations.map((row) => (row[0] == null ? null : row[0] / 60));
  },
  async google(origins, dest, { apiKey }) {
    const point = (p) => ({ waypoint: { location: { latLng: { latitude: p.lat, longitude: p.lng } } } });
    const rows = await json('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'originIndex,duration,condition',
      },
      body: JSON.stringify({
        origins: origins.map(point), destinations: [point(dest)],
        travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE',
      }),
    });
    const out = origins.map(() => null);
    for (const r of rows) if (r.condition === 'ROUTE_EXISTS') out[r.originIndex ?? 0] = parseInt(r.duration, 10) / 60;
    return out;
  },
};

/** Road minutes from each origin to dest. Falls back to straight-line estimates. */
export async function roadEtas(origins, dest, maps = config.maps) {
  const fallback = origins.map((o) => estimateMinutes(o, dest));
  const provider = providers[maps.provider];
  if (!provider || !origins.length) return fallback;
  try {
    const etas = await provider(origins, dest, maps);
    return fallback.map((f, i) => etas[i] ?? f);
  } catch (err) {
    logger.warn({ err: err.message }, 'Maps provider unavailable, using straight-line distance');
    return fallback;
  }
}
