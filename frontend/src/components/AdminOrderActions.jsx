import { useState } from 'react';
import { patch, post } from '../lib/api.js';
import { dateTime, sentence } from '../lib/format.js';
import { useQuery, useSession } from '../lib/session.jsx';
import { Badge, ErrorNote, Load, Modal, Table, useAction } from './ui.jsx';

const NEXT = {
  placed: ['confirmed', 'Confirm order'], rider_assigned: ['picked_up', 'Mark as picked up'], picked_up: ['processing', 'Received at laundry'],
  processing: ['ready', 'Cleaning done, ready for delivery'], ready: ['out_for_delivery', 'Mark as out for delivery'], out_for_delivery: ['delivered', 'Mark as delivered'],
};

export function AssignDialog({ orderId, onClose, onDone }) {
  const q = useQuery('/admin/riders?pageSize=100');
  const act = useAction();
  const assign = (r) => act.run(async () => { await post(`/admin/orders/${orderId}/assign`, { riderId: r.id }); onDone(r); });
  return (
    <Modal title="Choose a rider" onClose={onClose}>
      <p className="muted">The rider gets this job straight away, without an offer to accept.</p>
      <ErrorNote error={act.error} />
      <Load q={q}>{(d) => {
        const riders = d.items.filter((r) => r.status === 'active').sort((a, b) => b.available - a.available || a.activeJobs - b.activeJobs);
        if (!riders.length) return <p>No active riders. Add one on the Riders page.</p>;
        return (
          <div className="list">
            {riders.map((r) => (
              <div key={r.id}>
                <div><b>{r.name}</b> <Badge tone={r.available ? 'good' : ''}>{r.available ? 'Available' : 'Off duty'}</Badge><div className="small muted">{r.activeJobs} of {r.maxJobs} jobs, carries {r.capacityKg} kg</div></div>
                <button type="button" className="btn" disabled={act.busy} onClick={() => assign(r)}>Assign</button>
              </div>
            ))}
          </div>
        );
      }}
      </Load>
    </Modal>
  );
}

/** Everything an admin can do to an order, plus its offer history. */
export default function AdminOrderActions({ order: o, reload }) {
  const { toast } = useSession();
  const [assigning, setAssigning] = useState(false);
  const act = useAction();
  const run = (fn, message) => act.run(async () => { const r = await fn(); toast(typeof message === 'function' ? message(r) : message); await reload(); });
  const next = NEXT[o.status];
  const hasRider = o.dispatchState === 'assigned';
  const canAssign = ['placed', 'confirmed', 'rider_assigned', 'ready'].includes(o.status);
  const canAuto = ['confirmed', 'ready'].includes(o.status) && !['offered', 'assigned'].includes(o.dispatchState);
  const blocked = o.status === 'ready' && !hasRider;
  return (
    <section className="card stack">
      <h2>Manage order</h2>
      {o.dispatchState === 'escalated' && <p className="note bad">Automatic allocation found no rider. Assign one yourself, or try again when more riders are available.</p>}
      <ErrorNote error={act.error} />
      <div className="row">
        {next && !blocked && <button type="button" className="btn primary" disabled={act.busy} onClick={() => run(() => patch(`/orders/${o.id}/status`, { status: next[0] }), 'Order updated')}>{next[1]}</button>}
        {canAuto && (
          <button type="button" className="btn" disabled={act.busy} onClick={() => run(() => post(`/admin/orders/${o.id}/auto-assign`),
            (r) => ({ offered: 'Offer sent to the best rider', queued: 'All suitable riders are busy with offers. The order is queued.' }[r.dispatchState] ?? 'No rider is available right now'))}>
            Find a rider automatically
          </button>
        )}
        {canAssign && <button type="button" className="btn" onClick={() => setAssigning(true)}>{hasRider ? 'Change rider' : 'Choose a rider'}</button>}
        {o.status !== 'cancelled' && o.payment?.status !== 'paid' && <button type="button" className="btn" disabled={act.busy} onClick={() => run(() => post(`/admin/orders/${o.id}/cash-received`), 'Cash payment recorded')}>Record cash payment</button>}
      </div>
      {o.assignments.length > 0 && (
        <Table bare head={['Rider', 'Job', 'Offered', 'Result', { label: 'Score' }]}>
          {o.assignments.map((a) => (
            <tr key={a.id}>
              <td>{a.riderName}</td><td>{sentence(a.leg)}</td><td>{dateTime(a.offeredAt)}</td>
              <td>{a.completedAt ? 'Completed' : sentence(a.status)}{a.source === 'manual' && ' (by admin)'}</td><td className="right num">{a.score ?? ''}</td>
            </tr>
          ))}
        </Table>
      )}
      {assigning && <AssignDialog orderId={o.id} onClose={() => setAssigning(false)} onDone={(r) => { setAssigning(false); toast(`${r.name} has the job`); reload(); }} />}
    </section>
  );
}
