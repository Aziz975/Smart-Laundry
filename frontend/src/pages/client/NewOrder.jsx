import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AddressForm from '../../components/AddressForm.jsx';
import { ErrorNote, Field, Load, Search, useAction } from '../../components/ui.jsx';
import { post } from '../../lib/api.js';
import { isoDay, money, time } from '../../lib/format.js';
import { useQuery, useSession } from '../../lib/session.jsx';

/** Two-hour pickup windows between 8 am and 8 pm that have not ended. */
export function pickupWindows(day, now = new Date()) {
  const [y, m, d] = day.split('-').map(Number);
  return [8, 10, 12, 14, 16, 18]
    .map((hour) => ({ start: new Date(y, m - 1, d, hour), end: new Date(y, m - 1, d, hour + 2) }))
    .filter((w) => w.end - now > 15 * 60000);
}

function ClientPicker({ client, onPick }) {
  const [q, setQ] = useState('');
  const list = useQuery(`/admin/clients?pageSize=8&q=${encodeURIComponent(q)}`);
  if (client) {
    return <div className="card row between"><span>Order for <b>{client.name}</b>, {client.phone}</span><button type="button" className="btn" onClick={() => onPick(null)}>Change client</button></div>;
  }
  return (
    <section className="card stack">
      <h2>Who is this order for?</h2>
      <Search label="Search name, email or phone" value={q} onChange={setQ} />
      <Load q={list}>{(d) => (d.items.length
        ? <div className="row">{d.items.map((c) => <button type="button" className="btn" key={c.id} onClick={() => onPick(c)}>{c.name}</button>)}</div>
        : <p className="muted">No client matches. Add them on the Clients page first.</p>)}
      </Load>
    </section>
  );
}

export default function NewOrder() {
  const { user } = useSession();
  const isAdmin = user.role === 'admin';
  const [client, setClient] = useState(null);
  return (
    <div className="page">
      <h1>New order</h1>
      {isAdmin && <ClientPicker client={client} onPick={setClient} />}
      {(!isAdmin || client) && <OrderForm key={client?.id} client={client} />}
    </div>
  );
}

function OrderForm({ client }) {
  const { config, toast } = useSession();
  const navigate = useNavigate();
  const services = useQuery('/services');
  const addresses = useQuery(client ? `/admin/clients/${client.id}/addresses` : '/client/addresses');
  const [qty, setQty] = useState({});
  const [urgency, setUrgency] = useState('standard');
  const [pickup, setPickup] = useState('');
  const [delivery, setDelivery] = useState('');
  const [day, setDay] = useState(() => {
    const today = isoDay();
    return pickupWindows(today).length ? today : isoDay(new Date(Date.now() + 86400000));
  });
  const [slotIndex, setSlotIndex] = useState(0);
  const [promo, setPromo] = useState('');
  const [notes, setNotes] = useState('');
  const [estimate, setEstimate] = useState({ data: null, error: null });
  const act = useAction();

  const items = useMemo(() => Object.entries(qty).filter(([, n]) => Number(n) > 0)
    .map(([id, n]) => ({ serviceId: Number(id), quantity: Number(n) })), [qty]);
  const windows = pickupWindows(day);
  const cash = (n) => money(n, config?.currency);

  useEffect(() => {
    if (!items.length) { setEstimate({ data: null, error: null }); return undefined; }
    let live = true;
    const t = setTimeout(() => {
      post('/orders/estimate', { items, urgency, promoCode: promo }).then(
        (data) => live && setEstimate({ data, error: null }),
        (error) => live && setEstimate((e) => ({ data: error.fields?.promoCode ? e.data : null, error })),
      );
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [items, urgency, promo]);

  const saved = addresses.data ?? [];
  const pickupId = Number(pickup || saved[0]?.id);
  const deliveryId = Number(delivery || pickupId);
  const slot = windows[slotIndex] ?? windows[0];

  const submit = async (e) => {
    e.preventDefault();
    const order = await act.run(() => post('/orders', {
      items, urgency, promoCode: promo, notes, pickupAddressId: pickupId, deliveryAddressId: deliveryId,
      pickupSlot: { start: slot.start.toISOString(), end: slot.end.toISOString() }, ...(client && { clientId: client.id }),
    }));
    if (order) { toast(`${order.orderNo} placed`); navigate(`/orders/${order.id}`); }
  };
  const setCount = (s, n) => setQty({ ...qty, [s.id]: n });

  return (
    <Load q={addresses}>{(list) => {
      if (!list.length) {
        return client
          ? <p className="note warn">{client.name} has no saved address. Ask them to add one in their account first.</p>
          : <section className="card stack"><h2>Where should we collect from?</h2><AddressForm onSaved={addresses.reload} /></section>;
      }
      const options = list.map((a) => <option key={a.id} value={a.id}>{a.label}: {a.line1}, {a.area}</option>);
      return (
        <form className="cols" onSubmit={submit} noValidate>
          <div className="stack">
            <section className="card">
              <h2>What needs cleaning?</h2>
              <Load q={services}>{(all) => all.map((s) => (
                <div className="item-row" key={s.id}>
                  <div><b>{s.name}</b><div className="small muted">{s.description}</div><div className="num">{cash(s.price)} per {s.unit}</div></div>
                  <div className="stepper">
                    <button type="button" aria-label={`Less ${s.name}`} onClick={() => setCount(s, Math.max(0, Number(qty[s.id] ?? 0) - 1))}>−</button>
                    <input type="number" min="0" max="500" step={s.unit === 'kg' ? 0.5 : 1} aria-label={`${s.name}, ${s.unit === 'kg' ? 'kilograms' : 'pieces'}`}
                      value={qty[s.id] ?? 0} onChange={(e) => setCount(s, e.target.value)} />
                    <button type="button" aria-label={`More ${s.name}`} onClick={() => setCount(s, Math.min(500, Number(qty[s.id] ?? 0) + 1))}>+</button>
                  </div>
                </div>
              ))}
              </Load>
            </section>
            <section className="card stack">
              <h2>Pickup and delivery</h2>
              <div className="grid2">
                <Field label="Collect from"><select value={pickupId} onChange={(e) => setPickup(e.target.value)}>{options}</select></Field>
                <Field label="Deliver to"><select value={deliveryId} onChange={(e) => setDelivery(e.target.value)}>{options}</select></Field>
              </div>
              {!client && <Link className="small" to="/addresses">Manage addresses</Link>}
              <div className="grid2">
                <Field label="Pickup day">
                  <input type="date" min={isoDay()} max={isoDay(new Date(Date.now() + 59 * 86400000))} value={day}
                    onChange={(e) => { if (e.target.value) { setDay(e.target.value); setSlotIndex(0); } }} />
                </Field>
                <Field label="Pickup time" error={slot ? null : 'No pickups left on this day. Choose another day.'}>
                  <select value={slotIndex} disabled={!slot} onChange={(e) => setSlotIndex(Number(e.target.value))}>
                    {windows.map((w, i) => <option key={w.start.getTime()} value={i}>{time(w.start)} to {time(w.end)}</option>)}
                  </select>
                </Field>
              </div>
              <fieldset className="choice">
                {[['standard', 'Standard', 'Normal price'], ['express', 'Express', `First in the queue, ${config?.expressSurchargePct ?? 0}% extra`]].map(([value, name, text]) => (
                  <label key={value}><input type="radio" name="urgency" checked={urgency === value} onChange={() => setUrgency(value)} /><span><b>{name}</b><br /><span className="small muted">{text}</span></span></label>
                ))}
              </fieldset>
              <Field label="Notes for the rider (optional)"><textarea rows="2" maxLength="500" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
            </section>
          </div>
          <section className="card stack">
            <h2>Price estimate</h2>
            {items.length > 0 && estimate.data ? (
              <dl className="sum">
                {estimate.data.lines.map((l) => [<dt key={`t${l.serviceId}`}>{l.name} × {l.quantity}</dt>, <dd key={`d${l.serviceId}`}>{cash(l.lineTotal)}</dd>])}
                {estimate.data.expressFee > 0 && <><dt>Express</dt><dd>{cash(estimate.data.expressFee)}</dd></>}
                {estimate.data.discount > 0 && <><dt>Discount</dt><dd>−{cash(estimate.data.discount)}</dd></>}
                <dt className="total">Total</dt><dd className="total">{cash(estimate.data.total)}</dd>
                <dt className="muted">Estimated weight</dt><dd className="muted">{estimate.data.weightKg} kg</dd>
              </dl>
            ) : <p className="muted">Add at least one item to see the price.</p>}
            <Field label="Promo code (optional)" error={estimate.error?.fields?.promoCode}><input value={promo} autoCapitalize="characters" onChange={(e) => setPromo(e.target.value.trim())} /></Field>
            {estimate.error && !estimate.error.fields?.promoCode && <ErrorNote error={estimate.error} />}
            <ErrorNote error={act.error} />
            <button className="btn primary big wide" disabled={act.busy || !items.length || !slot || Boolean(estimate.error)}>{act.busy ? 'Placing order…' : 'Place order'}</button>
          </section>
        </form>
      );
    }}
    </Load>
  );
}
