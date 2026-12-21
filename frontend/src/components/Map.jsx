import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { Circle, MapContainer, Marker, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';

const icon = (letter, rider) => L.divIcon({
  className: '', html: `<div class="pin${rider ? ' rider' : ''}"><span>${letter}</span></div>`,
  iconSize: [32, 32], iconAnchor: rider ? [16, 16] : [16, 36],
});
const ICONS = {
  rider: icon('R', true), pickup: icon('P'), delivery: icon('D'), laundry: icon('L'), place: icon(''),
};

/** Frames all points when the set of places changes, not on every movement. */
function Fit({ points, fitKey }) {
  const map = useMap();
  const latest = useRef(points);
  useEffect(() => { latest.current = points; });
  useEffect(() => {
    const p = latest.current;
    if (p.length === 1) map.setView(p[0], 14);
    else if (p.length > 1) map.fitBounds(p, { padding: [45, 45], maxZoom: 15 });
  }, [map, fitKey]);
  return null;
}
function Clicks({ onPick }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

/** markers: [{ id, kind, lat, lng, label }]. circles: [{ id, lat, lng, km }]. */
export default function Map({ markers = [], circles = [], center, tall, onPick, label = 'Map' }) {
  const points = [...markers, ...circles].map((m) => [m.lat, m.lng]);
  const start = points[0] ?? [center?.lat ?? 28.5706, center?.lng ?? 77.3261];
  const fitKey = [...markers, ...circles].map((m) => `${m.kind}${m.id}`).join() + (onPick ? points.join() : '');
  return (
    <section className={`map${tall ? ' tall' : ''}`} aria-label={label}>
      <MapContainer center={start} zoom={13} style={{ height: '100%' }}>
        <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19}
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' />
        {circles.map((c) => <Circle key={c.id} center={[c.lat, c.lng]} radius={c.km * 1000} pathOptions={{ color: '#0b7180', weight: 1.5, fillOpacity: 0.07 }} />)}
        {markers.map((m) => (
          <Marker key={`${m.kind}${m.id}`} position={[m.lat, m.lng]} icon={ICONS[m.kind]} title={m.label} alt={m.label}>
            {m.label && <Popup>{m.label}</Popup>}
          </Marker>
        ))}
        <Fit points={points} fitKey={fitKey} />
        {onPick && <Clicks onPick={onPick} />}
      </MapContainer>
    </section>
  );
}
