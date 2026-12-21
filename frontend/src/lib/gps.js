const HELP = 'Location is blocked. Open the site settings from the icon beside the address bar, allow Location, then try again.';

/** Current device position. Rejects with a message the rider can act on. */
export const devicePosition = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) { reject(new Error('This browser cannot share your location.')); return; }
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }),
    (err) => reject(new Error(err.code === 1 ? HELP : 'Your location could not be found. Turn on GPS and try again.')),
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 4000 },
  );
});

/** Moves a point towards a target by at most stepKm, for the demo GPS simulator. */
export function stepTowards(from, to, stepKm) {
  const kLat = 111.32;
  const kLng = 111.32 * Math.cos((from.lat * Math.PI) / 180);
  const dy = (to.lat - from.lat) * kLat;
  const dx = (to.lng - from.lng) * kLng;
  const dist = Math.hypot(dx, dy);
  if (dist <= stepKm) return { lat: to.lat, lng: to.lng };
  const f = stepKm / dist;
  return { lat: from.lat + (to.lat - from.lat) * f, lng: from.lng + (to.lng - from.lng) * f };
}
