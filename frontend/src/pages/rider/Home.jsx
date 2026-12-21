import { Link } from 'react-router-dom';
import Map from '../../components/Map.jsx';
import { Badge, Empty, ErrorNote, Load, StatusBadge, useAction } from '../../components/ui.jsx';
import { dateTime, money, slot } from '../../lib/format.js';
import { useQuery, useSession } from '../../lib/session.jsx';
import { useRider } from './RiderContext.jsx';

export default function Home() {
  const { config } = useSession();
  const { jobs, available, position, gpsError, setDuty, sim, toggleSim, simAllowed } = useRider();
  const past = jobs.data?.past.length;
  const earnings = useQuery(past === undefined ? null : `/rider/earnings?n=${past}`);
  const act = useAction();
  return (
    <div className="page narrow">
      <h1>Jobs</h1>
      <section className="card stack">
        <div className="duty">
          <div>
            <h2>{available ? 'You are available' : 'You are off duty'}</h2>
            <p className="muted">{available ? 'New jobs will pop up here. Keep this page open.' : 'Switch on to share your location and receive jobs.'}</p>
          </div>
          <button type="button" className="switch" role="switch" aria-checked={available} aria-label="Available for jobs"
            disabled={act.busy || !jobs.data} onClick={() => act.run(() => setDuty(!available))} />
        </div>
        <ErrorNote error={act.error ?? gpsError} />
        {simAllowed && <label className="check small"><input type="checkbox" checked={sim} onChange={toggleSim} />Demo mode: simulate my GPS position</label>}
      </section>
      <Load q={jobs}>{(d) => (
        <>
          <section className="stack">
            <h2>Current jobs</h2>
            {d.active.length ? (
              <div className="list">
                {d.active.map((j) => (
                  <Link key={j.assignmentId} to={`/orders/${j.orderId}`}>
                    <div>
                      <div className="row"><b>{j.leg === 'pickup' ? 'Pickup' : 'Delivery'}, {j.area}</b><StatusBadge status={j.status} />{j.urgency === 'express' && <Badge tone="warn">Express</Badge>}</div>
                      <div className="small muted">{j.orderNo} · {j.weightKg} kg{j.leg === 'pickup' && ` · ${slot(j.slotStart, j.slotEnd)}`}</div>
                    </div>
                    <span className="btn primary">Open</span>
                  </Link>
                ))}
              </div>
            ) : <Empty><p>No jobs right now.</p></Empty>}
          </section>
          {position && (
            <Map label="Your position and next stops" markers={[
              { id: 'me', kind: 'rider', ...position, label: 'You' },
              ...d.active.filter((j) => j.destination).map((j) => ({ id: j.orderId, kind: j.destination.kind, lat: j.destination.lat, lng: j.destination.lng, label: j.orderNo })),
            ]} />
          )}
          <Load q={earnings}>{(e) => <div className="stats"><div><b className="num">{money(e.today, config?.currency)}</b>Earned today</div><div><b className="num">{e.jobs}</b>Jobs completed</div></div>}</Load>
          {d.past.length > 0 && (
            <section className="stack">
              <h2>Completed</h2>
              <div className="list">
                {d.past.slice(0, 10).map((j) => (
                  <div key={j.assignmentId}><div><b>{j.leg === 'pickup' ? 'Pickup' : 'Delivery'}, {j.area}</b><div className="small muted">{j.orderNo} · {dateTime(j.completedAt)}</div></div><span className="num">{money(j.earned, config?.currency)}</span></div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
      </Load>
    </div>
  );
}
