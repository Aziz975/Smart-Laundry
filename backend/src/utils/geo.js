const rad = (d) => (d * Math.PI) / 180;

/** Straight-line distance in km between two { lat, lng } points. */
export function haversineKm(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Estimated road minutes when no maps provider is available: 1.3x detour at 22 km/h. */
export const estimateMinutes = (a, b) => ((haversineKm(a, b) * 1.3) / 22) * 60;
