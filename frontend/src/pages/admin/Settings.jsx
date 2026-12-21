import { useState } from 'react';
import Map from '../../components/Map.jsx';
import { ErrorNote, Field, Load, useAction } from '../../components/ui.jsx';
import { put } from '../../lib/api.js';
import { useQuery, useSession } from '../../lib/session.jsx';

const WEIGHTS = [['eta', 'Travel time'], ['workload', 'Few active jobs'], ['capacity', 'Spare capacity'], ['fairness', 'Time since last job']];
const GROUPS = [
  ['Charges and pay', [['expressSurchargePct', 'Express surcharge (%)'], ['riderPayPickup', 'Rider pay per pickup'], ['riderPayDelivery', 'Rider pay per delivery']]],
  ['Offers', [
    ['offerTimeoutSec', 'Time to answer (seconds)'], ['expressOfferTimeoutSec', 'Time to answer, express (seconds)'], ['maxAttempts', 'Riders to try before alerting you'],
    ['searchRadiusKm', 'Search distance (km)'], ['expressSearchRadiusKm', 'Search distance, express (km)'], ['shortlistSize', 'Riders to compare each time'],
    ['freshLocationSec', 'Oldest usable GPS position (seconds)'], ['dispatchLeadMinutes', 'Start looking this many minutes before pickup', '0 looks as soon as the order is confirmed'],
  ]],
  ['Privacy', [['gpsRetentionDays', 'Keep location history for (days)']]],
];

function Form({ initial }) {
  const { toast } = useSession();
  const [form, setForm] = useState(() => ({ ...initial, weights: Object.fromEntries(Object.entries(initial.weights).map(([k, v]) => [k, Math.round(v * 100)])) }));
  const act = useAction();
  const total = WEIGHTS.reduce((s, [k]) => s + Number(form.weights[k]), 0);
  const submit = async (e) => {
    e.preventDefault();
    const numbers = Object.fromEntries(GROUPS.flatMap(([, f]) => f.map(([k]) => [k, form[k] === '' ? null : Number(form[k])])));
    const weights = Object.fromEntries(WEIGHTS.map(([k]) => [k, Number(form.weights[k]) / 100]));
    if (await act.run(() => put('/admin/settings', { ...form, ...numbers, weights }))) toast('Settings saved');
  };
  const text = (k) => ({ value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }) });
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <section className="card stack">
        <h2>Laundry</h2>
        <div className="grid2">
          <Field label="Name" error={act.fields.shopName}><input {...text('shopName')} /></Field>
          <Field label="Address, shown on invoices" error={act.fields.shopAddress}><input {...text('shopAddress')} /></Field>
          <Field label="Currency code" error={act.fields.currency}><input maxLength="3" {...text('currency')} /></Field>
        </div>
        <p className="muted">Tap the map to set where riders bring and collect laundry.</p>
        <Map label="Laundry location" onPick={({ lat, lng }) => setForm({ ...form, shopLat: lat, shopLng: lng })} markers={[{ id: 1, kind: 'laundry', lat: form.shopLat, lng: form.shopLng, label: form.shopName }]} />
        <label className="check"><input type="checkbox" checked={form.autoConfirm} onChange={(e) => setForm({ ...form, autoConfirm: e.target.checked })} />Confirm new orders automatically</label>
      </section>
      <section className="card stack">
        <h2>How riders are chosen</h2>
        <p className="muted">Each rider is scored on these four things. The rider with the highest score gets the offer.</p>
        <div className="grid2">
          {WEIGHTS.map(([k, label]) => <Field key={k} label={`${label} (%)`}><input type="number" min="0" max="100" value={form.weights[k]} onChange={(e) => setForm({ ...form, weights: { ...form.weights, [k]: e.target.value } })} /></Field>)}
        </div>
        <p className={total === 100 ? 'muted' : 'note bad'}>Total: {total}%{total !== 100 && '. The four must add up to 100%.'}</p>
      </section>
      {GROUPS.map(([title, fields]) => (
        <section className="card stack" key={title}>
          <h2>{title}</h2>
          <div className="grid2">{fields.map(([k, label, hint]) => <Field key={k} label={label} hint={hint} error={act.fields[k]}><input type="number" min="0" {...text(k)} /></Field>)}</div>
        </section>
      ))}
      <ErrorNote error={act.error} />
      <div><button className="btn primary big" disabled={act.busy || total !== 100}>Save settings</button></div>
    </form>
  );
}

export default function Settings() {
  const q = useQuery('/admin/settings');
  return <div className="page narrow"><h1>Settings</h1><Load q={q}>{(s) => <Form initial={s} />}</Load></div>;
}
