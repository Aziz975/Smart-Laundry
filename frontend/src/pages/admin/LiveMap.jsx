import { useState } from 'react';
import { Link } from 'react-router-dom';
import Map from '../../components/Map.jsx';
import { Load, StatusBadge } from '../../components/ui.jsx';
import { time } from '../../lib/format.js';
import { useQuery, useSession, useSocketEvent } from '../../lib/session.jsx';

export default function LiveMap() {
  const { config } = useSession();
  const q = useQuery('/admin/riders/locations');
  const [moved, setMoved] = useState({});
  useSocketEvent(['order:status', 'rider:status'], q.reload);
  useSocketEvent('rider:position', (p) => {
    setMoved((m) => ({ ...m, [p.riderId]: { lat: p.lat, lng: p.lng, at: Date.now() } }));
    if (!q.data?.some((r) => r.id === p.riderId)) q.reload();
  });
  return (
    <div className="page">
      <h1>Live map</h1>
      <Load q={q}>{(list) => {
        const riders = list.map((r) => ({ ...r, ...moved[r.id] }));
        return (
          <div className="cols">
            <Map tall label="All active riders" markers={[
              ...riders.map((r) => ({ id: r.id, kind: 'rider', lat: r.lat, lng: r.lng, label: `${r.name}, ${r.jobs.length} jobs` })),
              ...(config ? [{ id: 0, kind: 'laundry', lat: config.shopLat, lng: config.shopLng, label: config.shopName }] : []),
            ]} />
            <section className="stack">
              <h2>{riders.length === 1 ? '1 active rider' : `${riders.length} active riders`}</h2>
              {riders.length ? (
                <div className="list">
                  {riders.map((r) => (
                    <div key={r.id}>
                      <div className="stack" style={{ gap: 6 }}>
                        <div><b>{r.name}</b> <span className="muted small">{r.phone}, last seen {time(r.at)}</span></div>
                        {r.jobs.map((j) => <div className="row" key={j.orderId}><Link to={`/orders/${j.orderId}`}>{j.orderNo}</Link><StatusBadge status={j.status} /></div>)}
                        {!r.jobs.length && <span className="muted small">Free for a job</span>}
                      </div>
                    </div>
                  ))}
                </div>
              ) : <p className="card muted">No riders are available. They appear here when they go on duty.</p>}
            </section>
          </div>
        );
      }}
      </Load>
    </div>
  );
}
