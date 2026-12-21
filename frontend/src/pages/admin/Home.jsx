import { Link } from 'react-router-dom';
import { RankBars } from '../../components/Charts.jsx';
import { Badge, DispatchBadge, Load } from '../../components/ui.jsx';
import { FLOW, money, slot, STATUS } from '../../lib/format.js';
import { useQuery, useSession, useSocketEvent } from '../../lib/session.jsx';

export default function Home() {
  const { config } = useSession();
  const q = useQuery('/admin/dashboard');
  useSocketEvent(['order:status', 'rider:status', 'notification:new'], q.reload);
  return (
    <div className="page">
      <div className="row between"><h1>Dashboard</h1><Link className="btn primary" to="/orders/new">New order</Link></div>
      <Load q={q}>{(d) => (
        <>
          <div className="stats">
            <Link to="/orders"><b className="num">{d.ordersToday}</b>Orders today</Link>
            <Link to="/map"><b className="num">{d.activeRiders}</b>Riders available</Link>
            <Link to="/orders?unassigned=1" className={d.unassigned ? 'alert' : ''}><b className="num">{d.unassigned}</b>Orders without a rider</Link>
            <Link to="/analytics"><b className="num">{money(d.revenueToday, config?.currency)}</b>Paid today</Link>
            <Link to="/feedback" className={d.openComplaints ? 'alert' : ''}><b className="num">{d.openComplaints}</b>Open complaints</Link>
          </div>
          <div className="cols">
            <section className="stack">
              <h2>Waiting for a rider</h2>
              {d.queue.length ? (
                <div className="list">
                  {d.queue.map((o) => (
                    <Link key={o.id} to={`/orders/${o.id}`}>
                      <div><div className="row"><b>{o.orderNo}</b><DispatchBadge state={o.dispatchState} />{o.urgency === 'express' && <Badge tone="warn">Express</Badge>}</div>
                        <div className="small muted">{o.clientName}, {o.status === 'ready' ? 'ready for delivery' : `pickup ${slot(o.slotStart, o.slotEnd)}`}</div></div>
                      <span className="btn">Open</span>
                    </Link>
                  ))}
                </div>
              ) : <p className="card muted">Every order has a rider.</p>}
            </section>
            <RankBars title="Orders in progress" empty="No orders in progress."
              rows={FLOW.map((s) => ({ label: STATUS[s], value: d.byStatus.find((b) => b.status === s)?.orders ?? 0 })).filter((r) => r.value)} />
          </div>
        </>
      )}
      </Load>
    </div>
  );
}
