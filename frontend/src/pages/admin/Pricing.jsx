import { useState } from 'react';
import { Badge, Empty, ErrorNote, Field, Load, Modal, Table, useAction } from '../../components/ui.jsx';
import { post, put } from '../../lib/api.js';
import { day, isoDay, money } from '../../lib/format.js';
import { useQuery, useSession } from '../../lib/session.jsx';

function ServiceForm({ service, onDone }) {
  const [form, setForm] = useState(service ?? { name: '', description: '', unit: 'kg', unitWeightKg: 1, price: '', active: true });
  const act = useAction();
  const bind = (n) => ({ value: form[n], onChange: (e) => setForm({ ...form, [n]: e.target.value }) });
  const submit = async (e) => {
    e.preventDefault();
    if (await act.run(() => put('/admin/pricing', { ...form, price: form.price === '' ? null : Number(form.price), unitWeightKg: Number(form.unitWeightKg) }))) onDone();
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      {!Object.keys(act.fields).length && <ErrorNote error={act.error} />}
      <Field label="Name" error={act.fields.name}><input {...bind('name')} /></Field>
      <Field label="Description" error={act.fields.description}><input {...bind('description')} /></Field>
      <div className="grid2">
        <Field label="Sold by"><select {...bind('unit')}><option value="kg">Kilogram</option><option value="piece">Piece</option></select></Field>
        <Field label="Price per unit" error={act.fields.price && 'Enter a price'} hint="Applies to new orders only"><input type="number" min="0" step="0.01" {...bind('price')} /></Field>
        <Field label="Weight per unit (kg)" error={act.fields.unitWeightKg} hint="Used to check rider capacity"><input type="number" min="0.01" step="0.01" {...bind('unitWeightKg')} /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Clients can order this</label>
      <div><button className="btn primary" disabled={act.busy}>Save service</button></div>
    </form>
  );
}

function PromoForm({ promo, onDone }) {
  const [form, setForm] = useState(() => (promo
    ? { ...promo, maxUses: promo.maxUses ?? '', expiresAt: promo.expiresAt ? isoDay(new Date(promo.expiresAt)) : '' }
    : { code: '', type: 'percent', value: '', minOrder: 0, maxUses: '', expiresAt: '', active: true }));
  const act = useAction();
  const bind = (n) => ({ value: form[n], onChange: (e) => setForm({ ...form, [n]: e.target.value }) });
  const submit = async (e) => {
    e.preventDefault();
    const body = {
      ...form, value: Number(form.value), minOrder: Number(form.minOrder), maxUses: form.maxUses === '' ? null : Number(form.maxUses),
      expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:59`).toISOString() : null,
    };
    if (await act.run(() => (promo ? put(`/admin/promo-codes/${promo.id}`, body) : post('/admin/promo-codes', body)))) onDone();
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      {!Object.keys(act.fields).length && <ErrorNote error={act.error} />}
      <div className="grid2">
        <Field label="Code" error={act.fields.code}><input autoCapitalize="characters" {...bind('code')} /></Field>
        <Field label="Type"><select {...bind('type')}><option value="percent">Percentage off</option><option value="flat">Fixed amount off</option></select></Field>
        <Field label={form.type === 'percent' ? 'Percent off' : 'Amount off'} error={act.fields.value}><input type="number" min="0" step="0.01" {...bind('value')} /></Field>
        <Field label="Smallest order" error={act.fields.minOrder}><input type="number" min="0" {...bind('minOrder')} /></Field>
        <Field label="Total uses (optional)" error={act.fields.maxUses}><input type="number" min="1" {...bind('maxUses')} /></Field>
        <Field label="Last day (optional)" error={act.fields.expiresAt}><input type="date" {...bind('expiresAt')} /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Code can be used</label>
      <div><button className="btn primary" disabled={act.busy}>Save promo code</button></div>
    </form>
  );
}

export default function Pricing() {
  const { config, toast } = useSession();
  const services = useQuery('/admin/pricing');
  const promos = useQuery('/admin/promo-codes');
  const [editing, setEditing] = useState(null); // { kind, item }
  const cash = (n) => money(n, config?.currency);
  const done = (q, text) => () => { setEditing(null); q.reload(); toast(text); };
  return (
    <div className="page">
      <div className="row between"><h1>Pricing</h1><button type="button" className="btn primary" onClick={() => setEditing({ kind: 'service' })}>Add service</button></div>
      <Load q={services}>{(list) => (list.length ? (
        <Table head={['Service', { label: 'Price' }, { label: 'Weight per unit' }, 'Status', '']}>
          {list.map((s) => (
            <tr key={s.id}><td><b>{s.name}</b><div className="small muted">{s.description}</div></td><td className="right num">{cash(s.price)} per {s.unit}</td><td className="right num">{s.unitWeightKg} kg</td>
              <td><Badge tone={s.active ? 'good' : ''}>{s.active ? 'On sale' : 'Hidden'}</Badge></td><td className="right"><button type="button" className="btn" aria-label={`Edit ${s.name}`} onClick={() => setEditing({ kind: 'service', item: s })}>Edit</button></td></tr>
          ))}
        </Table>
      ) : <Empty><p>Add your first service so clients can place orders.</p></Empty>)}
      </Load>
      <div className="row between"><h2>Promo codes</h2><button type="button" className="btn" onClick={() => setEditing({ kind: 'promo' })}>Add promo code</button></div>
      <Load q={promos}>{(list) => (list.length ? (
        <Table head={['Code', 'Discount', { label: 'Smallest order' }, { label: 'Used' }, 'Last day', 'Status', '']}>
          {list.map((p) => (
            <tr key={p.id}><td><b>{p.code}</b></td><td>{p.type === 'percent' ? `${p.value}%` : cash(p.value)} off</td><td className="right num">{cash(p.minOrder)}</td><td className="right num">{p.usedCount}{p.maxUses && ` of ${p.maxUses}`}</td>
              <td>{p.expiresAt ? day(p.expiresAt) : 'None'}</td><td><Badge tone={p.active ? 'good' : ''}>{p.active ? 'Active' : 'Off'}</Badge></td><td className="right"><button type="button" className="btn" aria-label={`Edit ${p.code}`} onClick={() => setEditing({ kind: 'promo', item: p })}>Edit</button></td></tr>
          ))}
        </Table>
      ) : <Empty><p>No promo codes yet.</p></Empty>)}
      </Load>
      {editing && (
        <Modal title={editing.kind === 'service' ? 'Service' : 'Promo code'} onClose={() => setEditing(null)}>
          {editing.kind === 'service' ? <ServiceForm service={editing.item} onDone={done(services, 'Service saved')} /> : <PromoForm promo={editing.item} onDone={done(promos, 'Promo code saved')} />}
        </Modal>
      )}
    </div>
  );
}
