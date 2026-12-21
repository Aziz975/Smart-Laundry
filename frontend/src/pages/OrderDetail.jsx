import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import AdminOrderActions from '../components/AdminOrderActions.jsx';
import Map from '../components/Map.jsx';
import OrderFeedback from '../components/OrderFeedback.jsx';
import { Badge, DispatchBadge, ErrorNote, Field, Load, Modal, StatusBadge, useAction } from '../components/ui.jsx';
import { patch, post } from '../lib/api.js';
import { dateTime, FLOW, money, slot, STATUS, time } from '../lib/format.js';
import { useQuery, useSession, useSocketEvent } from '../lib/session.jsx';

const HEADING_TO = { pickup: 'to the pickup address', laundry: 'to the laundry', delivery: 'to the delivery address' };

function Progress({ order, history }) {
  const reached = new globalThis.Map(history.map((h) => [h.status, h]));
  const steps = order.status === 'cancelled' ? [...FLOW.filter((s) => reached.has(s)), 'cancelled'] : FLOW;
  return (
    <ol className="steps">
      {steps.map((s) => {
        const h = reached.get(s);
        const state = s === order.status && s !== 'delivered' ? 'now' : h ? 'done' : 'todo';
        return (
          <li key={s} className={state} aria-current={state === 'now' ? 'step' : undefined}>
            <b>{STATUS[s]}</b>
            {h && <div className="small muted">{dateTime(h.createdAt)}, {h.actor}{h.note && `. ${h.note}`}</div>}
          </li>
        );
      })}
    </ol>
  );
}

function LiveTracking({ order, track, isClient }) {
  const { config } = useSession();
  if (!track) return null;
  const { rider, position, destination: d, etaMin } = track;
  const markers = [
    ...(position ? [{ id: 'r', kind: 'rider', lat: position.lat, lng: position.lng, label: rider.name }] : []),
    { id: d.kind, kind: d.kind, lat: d.lat, lng: d.lng, label: d.kind === 'laundry' ? (config?.shopName ?? 'Laundry') : 'Your address' },
  ];
  return (
    <section className="card stack">
      <div className="row between">
        <div>
          <h2>{position && etaMin ? `About ${etaMin} min ${HEADING_TO[d.kind]}` : `${rider.name} has this job`}</h2>
          <p className="muted">{rider.name}{rider.vehicleNo && `, ${rider.vehicleNo}`}{position && `. Last seen ${time(position.at)}`}</p>
        </div>
        <a className="btn" href={`tel:${rider.phone.replace(/[^+\d]/g, '')}`}>Call rider</a>
      </div>
      <Map label={`Live position of the rider for ${order.orderNo}`} markers={markers} />
      {!position && <p className="muted">{isClient ? 'The map updates when your rider sets off.' : 'This rider has not shared a location yet.'}</p>}
    </section>
  );
}

function Pay({ order, reload }) {
  const { config, toast } = useSession();
  const online = config?.onlinePayments === 'simulated';
  const cashChosen = order.payment?.method === 'cash';
  const [method, setMethod] = useState('');
  const act = useAction();
  const options = [...(online ? [['upi', 'UPI'], ['card', 'Card']] : []), ...(cashChosen ? [] : [['cash', 'Cash to rider']])];
  if (!options.length) return null;
  const pay = async (e) => {
    e.preventDefault();
    if (await act.run(() => post('/payments', { orderId: order.id, method }))) { toast(method === 'cash' ? 'You will pay the rider in cash' : 'Payment received'); reload(); }
  };
  return (
    <form className="stack" onSubmit={pay}>
      <fieldset className="choice">{options.map(([v, l]) => <label key={v}><input type="radio" name="method" checked={method === v} onChange={() => setMethod(v)} />{l}</label>)}</fieldset>
      {online && <p className="small muted">Demo payments: UPI and card succeed without charging you.</p>}
      <ErrorNote error={act.error} />
      <button className="btn primary" disabled={!method || act.busy}>{method === 'cash' ? 'Pay the rider in cash' : `Pay ${money(order.totalAmount, config?.currency)}`}</button>
    </form>
  );
}

export default function OrderDetail() {
  const { id } = useParams();
  const orderId = Number(id);
  const { user, config, socket, toast } = useSession();
  const isClient = user.role === 'client';
  const order = useQuery(`/orders/${id}`);
  const history = useQuery(`/orders/${id}/history`);
  const tracking = useQuery(`/orders/${id}/tracking`);
  const [moved, setMoved] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const act = useAction();

  const reload = () => { setMoved(null); return Promise.all([order.reload(), history.reload(), tracking.reload()]); };
  useSocketEvent('order:status', (p) => { if (p.orderId === orderId) reload(); });
  useSocketEvent('rider:position', (p) => { if (p.orderId === orderId) setMoved(p); });
  useEffect(() => {
    if (!socket) return undefined;
    const join = () => socket.emit('order:subscribe', { orderId });
    if (socket.connected) join();
    socket.on('connect', join);
    return () => { socket.off('connect', join); socket.emit('order:unsubscribe', { orderId }); };
  }, [socket, orderId]);

  const cancel = async (e) => {
    e.preventDefault();
    if (await act.run(() => patch(`/orders/${id}/cancel`, { reason }))) { setCancelling(false); toast('Order cancelled'); reload(); }
  };
  const cash = (n) => money(n, config?.currency);
  const track = tracking.data && moved
    ? { ...tracking.data, etaMin: moved.etaMin, position: { lat: moved.lat, lng: moved.lng, at: Date.now() } } : tracking.data;

  return (
    <div className="page">
      <Load q={order}>{(o) => {
        const code = ['placed', 'confirmed', 'rider_assigned'].includes(o.status) ? ['Pickup code', o.pickupOtp]
          : ['ready', 'out_for_delivery'].includes(o.status) ? ['Delivery code', o.deliveryOtp] : null;
        const paid = o.payment?.status === 'paid';
        return (
          <>
            <div className="row between">
              <div className="row"><h1>{o.orderNo}</h1><StatusBadge status={o.status} /><DispatchBadge state={o.dispatchState} />{o.urgency === 'express' && <Badge tone="warn">Express</Badge>}</div>
              {['placed', 'confirmed', 'rider_assigned'].includes(o.status) && <button type="button" className="btn danger" onClick={() => setCancelling(true)}>Cancel order</button>}
            </div>
            <div className="cols">
              <div className="stack">
                {!isClient && <AdminOrderActions order={o} reload={reload} />}
                <LiveTracking order={o} track={track} isClient={isClient} />
                <section className="card stack"><h2>Progress</h2><Load q={history}>{(h) => <Progress order={o} history={h} />}</Load></section>
                <OrderFeedback order={o} reload={reload} />
              </div>
              <div className="stack">
                {isClient && code && <section className="card stack"><h2>{code[0]}</h2><p className="code">{code[1]}</p><p className="muted small">Give this to the rider when you hand over or receive your clothes. Do not share it before then.</p></section>}
                <section className="card stack">
                  <h2>Payment</h2>
                  <dl className="sum">
                    {o.items.map((i) => [<dt key={`t${i.serviceId}`}>{i.name} × {i.quantity}</dt>, <dd key={`d${i.serviceId}`}>{cash(i.lineTotal)}</dd>])}
                    {o.expressFee > 0 && <><dt>Express</dt><dd>{cash(o.expressFee)}</dd></>}
                    {o.discount > 0 && <><dt>Discount</dt><dd>−{cash(o.discount)}</dd></>}
                    <dt className="total">Total</dt><dd className="total">{cash(o.totalAmount)}</dd>
                  </dl>
                  {o.payment && <div className="row"><StatusBadge status={o.payment.status} /><span>{{ cash: 'Cash', upi: 'UPI', card: 'Card' }[o.payment.method]}</span><Link to={`/orders/${id}/invoice`}>View invoice</Link></div>}
                  {isClient && !paid && o.status !== 'cancelled' && <Pay order={o} reload={reload} />}
                </section>
                <section className="card stack">
                  <h2>Pickup and delivery</h2>
                  {!isClient && <div><b>{o.clientName}</b><p><a href={`tel:${o.clientPhone.replace(/[^+\d]/g, '')}`}>{o.clientPhone}</a></p></div>}
                  <div><span className="muted small">Pickup slot</span><p>{slot(o.slotStart, o.slotEnd)}</p></div>
                  {[['Collect from', o.pickupAddress], ['Deliver to', o.deliveryAddress]].map(([l, a]) => <div key={l}><span className="muted small">{l}</span><p>{a.line1}, {a.area}, {a.city} {a.postcode}</p></div>)}
                  {o.notes && <div><span className="muted small">Notes</span><p>{o.notes}</p></div>}
                </section>
              </div>
            </div>
            {cancelling && (
              <Modal title={`Cancel ${o.orderNo}?`} onClose={() => setCancelling(false)}>
                <form className="stack" onSubmit={cancel}>
                  {paid && <p>This order is paid. The payment will be marked as refunded.</p>}
                  <Field label="Reason (optional)"><input maxLength="250" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                  <ErrorNote error={act.error} />
                  <div className="row"><button className="btn danger" disabled={act.busy}>Cancel order</button><button type="button" className="btn plain" onClick={() => setCancelling(false)}>Keep order</button></div>
                </form>
              </Modal>
            )}
          </>
        );
      }}
      </Load>
    </div>
  );
}
