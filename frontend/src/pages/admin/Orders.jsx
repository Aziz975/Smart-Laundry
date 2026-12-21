import { Link, useSearchParams } from 'react-router-dom';
import { Badge, DispatchBadge, Empty, Load, Pager, Search, StatusBadge, Table } from '../../components/ui.jsx';
import { money, slot, STATUS } from '../../lib/format.js';
import { useQuery, useSession, useSocketEvent } from '../../lib/session.jsx';

export default function Orders() {
  const { config } = useSession();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const q = params.get('q') ?? '';
  const unassigned = params.has('unassigned');
  const page = Number(params.get('page') ?? 1);
  const query = new URLSearchParams({ page, ...(status && { status }), ...(q && { q }), ...(unassigned && { unassigned: 'true' }) });
  const orders = useQuery(`/orders?${query}`);
  useSocketEvent('order:status', orders.reload);
  const set = (changes) => {
    const next = Object.fromEntries(Object.entries({ status, q, unassigned: unassigned ? '1' : '', ...changes }).filter(([, v]) => v));
    setParams(next, { replace: true });
  };
  return (
    <div className="page">
      <div className="row between"><h1>Orders</h1><Link className="btn primary" to="/orders/new">New order</Link></div>
      <div className="toolbar field">
        <Search key={q ? 'q' : 'none'} label="Search order, client or phone" value={q} onChange={(v) => set({ q: v })} />
        <select aria-label="Status" value={status} onChange={(e) => set({ status: e.target.value })}>
          <option value="">All statuses</option><option value="active">In progress</option>
          {Object.entries(STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={unassigned} onChange={(e) => set({ unassigned: e.target.checked ? '1' : '' })} />Without a rider</label>
      </div>
      <Load q={orders}>{(d) => (d.items.length ? (
        <>
          <Table head={['Order', 'Client', 'Pickup slot', 'Status', 'Rider', 'Payment', { label: 'Total' }]}>
            {d.items.map((o) => (
              <tr key={o.id}>
                <td><Link to={`/orders/${o.id}`}><b>{o.orderNo}</b></Link> {o.urgency === 'express' && <Badge tone="warn">Express</Badge>}</td>
                <td>{o.clientName}</td><td className="small">{slot(o.slotStart, o.slotEnd)}</td><td><StatusBadge status={o.status} /></td>
                <td>{['queued', 'offered', 'escalated'].includes(o.dispatchState) ? <DispatchBadge state={o.dispatchState} /> : o.riderName}</td>
                <td>{o.paymentStatus ? <StatusBadge status={o.paymentStatus} /> : <span className="muted">Not paid</span>}</td>
                <td className="right num">{money(o.totalAmount, config?.currency)}</td>
              </tr>
            ))}
          </Table>
          <Pager data={d} onPage={(p) => set({ page: String(p) })} />
        </>
      ) : <Empty><p>No orders match these filters.</p>{(q || status || unassigned) && <button type="button" className="btn" onClick={() => setParams({})}>Clear filters</button>}</Empty>)}
      </Load>
    </div>
  );
}
