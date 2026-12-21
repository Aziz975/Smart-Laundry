import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Map from '../../components/Map.jsx';
import { Badge, ErrorNote, Field, Load, StatusBadge, useAction } from '../../components/ui.jsx';
import { patch } from '../../lib/api.js';
import { money, slot } from '../../lib/format.js';
import { useQuery, useSession, useSocketEvent } from '../../lib/session.jsx';
import { useRider } from './RiderContext.jsx';

const NEXT = {
  rider_assigned: { to: 'picked_up', stop: 'pickup', heading: 'Collect from client', button: 'Confirm pickup', otp: true },
  picked_up: { to: 'processing', stop: 'laundry', heading: 'Take to the laundry', button: 'I have dropped it at the laundry' },
  ready: { to: 'out_for_delivery', stop: 'laundry', heading: 'Collect from the laundry', button: 'I have the order, start delivery' },
  out_for_delivery: { to: 'delivered', stop: 'delivery', heading: 'Deliver to client', button: 'Confirm delivery', otp: true },
};

export default function Job() {
  const { id } = useParams();
  const { config, toast } = useSession();
  const { jobs, position, gpsError } = useRider();
  const q = useQuery(`/orders/${id}`);
  const [code, setCode] = useState('');
  const [cashTaken, setCashTaken] = useState(false);
  const act = useAction();
  useSocketEvent(['order:status', 'assignment:closed'], (p) => { if (!p.orderId || p.orderId === Number(id)) q.reload(); });

  return (
    <div className="page narrow">
      <Link to="/">Back to jobs</Link>
      <Load q={q}>{(o) => {
        const next = o.activeJob ? NEXT[o.status] : null;
        const title = <div className="row"><h1>{o.orderNo}</h1><StatusBadge status={o.status} />{o.urgency === 'express' && <Badge tone="warn">Express</Badge>}</div>;
        if (!next) return <>{title}<div className="card empty"><p>Your part of this order is finished.</p><Link className="btn primary" to="/">See other jobs</Link></div></>;

        const shop = config && { lat: config.shopLat, lng: config.shopLng };
        const address = next.stop === 'pickup' ? o.pickupAddress : o.deliveryAddress;
        const stop = next.stop === 'laundry' ? shop : address;
        const due = next.to === 'delivered' && o.payment?.status !== 'paid';
        const submit = async (e) => {
          e.preventDefault();
          const done = await act.run(() => patch(`/orders/${id}/status`, { status: next.to, otp: code, ...(due && { cashCollected: cashTaken }) }));
          if (done) {
            setCode('');
            toast('Order updated');
            await Promise.all([q.reload(), jobs.reload()]);
          }
        };
        return (
          <>
            {title}
            <ErrorNote error={gpsError} />
            <section className="card stack">
              <h2>{next.heading}</h2>
              {next.stop === 'laundry' ? <p>{config?.shopName}</p> : (
                <>
                  <div><b>{o.clientName}</b><p>{address.line1}, {address.area}, {address.city} {address.postcode}</p></div>
                  {next.stop === 'pickup' && <p className="muted">Slot: {slot(o.slotStart, o.slotEnd)}</p>}
                  {o.notes && <p className="note">{o.notes}</p>}
                </>
              )}
              <div className="row">
                {stop && <a className="btn" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${stop.lat},${stop.lng}`}>Navigate</a>}
                <a className="btn" href={`tel:${o.clientPhone.replace(/[^+\d]/g, '')}`}>Call {o.clientName}</a>
              </div>
              {stop && <Map label="Route" markers={[...(position ? [{ id: 'me', kind: 'rider', ...position, label: 'You' }] : []), { id: next.stop, kind: next.stop, lat: stop.lat, lng: stop.lng, label: next.heading }]} />}
            </section>
            <form className="card stack" onSubmit={submit} noValidate>
              {next.otp && (
                <Field label="Code from the client" error={act.fields.otp} hint="The client sees a 4-digit code on their order page">
                  <input className="code" inputMode="numeric" autoComplete="off" maxLength="4" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
                </Field>
              )}
              {due && <label className="check"><input type="checkbox" checked={cashTaken} onChange={(e) => setCashTaken(e.target.checked)} />I collected {money(o.totalAmount, config?.currency)} in cash</label>}
              {act.error && !act.fields.otp && <ErrorNote error={act.error} />}
              <button className="btn primary big wide" disabled={act.busy || (next.otp && code.length !== 4)}>{act.busy ? 'Saving…' : next.button}</button>
            </form>
            <section className="card">
              <h2>{o.weightKg} kg in total</h2>
              {o.items.map((i) => <div className="item-row" key={i.serviceId}><span>{i.name}</span><span className="num">{i.quantity} {i.unit}</span></div>)}
            </section>
          </>
        );
      }}
      </Load>
    </div>
  );
}
