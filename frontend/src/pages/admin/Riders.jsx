import { useState } from 'react';
import { Badge, Empty, ErrorNote, Field, Load, Modal, Pager, Search, StatusBadge, Table, useAction } from '../../components/ui.jsx';
import { post, put } from '../../lib/api.js';
import { money, sentence } from '../../lib/format.js';
import { useQuery, useSession, useSocketEvent } from '../../lib/session.jsx';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const BLANK = { name: '', email: '', phone: '', password: '', vehicleType: 'motorbike', vehicleNo: '', capacityKg: 40, maxJobs: 4, zoneIds: [], shifts: [], status: 'active', available: false };

function RiderForm({ rider, zones, onDone }) {
  const [form, setForm] = useState(() => ({ ...BLANK, ...rider, vehicleNo: rider?.vehicleNo ?? '' }));
  const act = useAction();
  const bind = (n) => ({ value: form[n], onChange: (e) => setForm({ ...form, [n]: e.target.value }) });
  const setShift = (day, change) => {
    const others = form.shifts.filter((s) => s.weekday !== day);
    setForm({ ...form, shifts: change ? [...others, { weekday: day, start: '09:00', end: '18:00', ...form.shifts.find((s) => s.weekday === day), ...change }] : others });
  };
  const submit = async (e) => {
    e.preventDefault();
    const body = { ...form, capacityKg: Number(form.capacityKg), maxJobs: Number(form.maxJobs) };
    if (form.available === rider?.available) delete body.available; // do not undo a change the rider just made
    if (await act.run(() => (rider ? put(`/admin/riders/${rider.id}`, body) : post('/admin/riders', body)))) onDone();
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <ErrorNote error={act.error} />
      <div className="grid2">
        <Field label="Full name" error={act.fields.name}><input {...bind('name')} /></Field>
        <Field label="Phone" error={act.fields.phone}><input type="tel" {...bind('phone')} /></Field>
        <Field label="Email" error={act.fields.email}><input type="email" disabled={Boolean(rider)} {...bind('email')} /></Field>
        {!rider && <Field label="Temporary password" error={act.fields.password}><input autoComplete="off" {...bind('password')} /></Field>}
        <Field label="Vehicle"><select {...bind('vehicleType')}>{['bicycle', 'motorbike', 'car', 'van'].map((v) => <option key={v} value={v}>{sentence(v)}</option>)}</select></Field>
        <Field label="Vehicle number"><input maxLength="20" {...bind('vehicleNo')} /></Field>
        <Field label="Carries up to (kg)" error={act.fields.capacityKg}><input type="number" min="1" {...bind('capacityKg')} /></Field>
        <Field label="Jobs at one time" error={act.fields.maxJobs}><input type="number" min="1" max="50" {...bind('maxJobs')} /></Field>
      </div>
      <h3>Zones</h3>
      {zones.length ? (
        <div className="row">
          {zones.map((z) => <label className="check" key={z.id}><input type="checkbox" checked={form.zoneIds.includes(z.id)} onChange={(e) => setForm({ ...form, zoneIds: e.target.checked ? [...form.zoneIds, z.id] : form.zoneIds.filter((i) => i !== z.id) })} />{z.name}</label>)}
        </div>
      ) : <p className="muted">Add a zone on the Zones page first.</p>}
      {!form.zoneIds.length && <p className="note warn">A rider without a zone gets no automatic offers.</p>}
      <h3>Shifts</h3>
      <p className="muted small">With no days ticked, the rider can work whenever they are available.</p>
      {DAYS.map((d, i) => {
        const s = form.shifts.find((x) => x.weekday === i);
        return (
          <div className="row field" key={d}>
            <label className="check" style={{ width: 130 }}><input type="checkbox" checked={Boolean(s)} onChange={(e) => setShift(i, e.target.checked ? {} : null)} />{d}</label>
            {s && <><input style={{ width: 130 }} type="time" aria-label={`${d} start`} value={s.start} onChange={(e) => setShift(i, { start: e.target.value })} /> to <input style={{ width: 130 }} type="time" aria-label={`${d} end`} value={s.end} onChange={(e) => setShift(i, { end: e.target.value })} /></>}
          </div>
        );
      })}
      {rider && (
        <>
          <label className="check"><input type="checkbox" checked={form.available} onChange={(e) => setForm({ ...form, available: e.target.checked })} />Available for jobs</label>
          <Field label="Account" hint="Suspended riders are signed out and get no jobs"><select {...bind('status')}><option value="active">Active</option><option value="suspended">Suspended</option></select></Field>
        </>
      )}
      <div><button className="btn primary" disabled={act.busy}>{rider ? 'Save rider' : 'Add rider'}</button></div>
    </form>
  );
}

export default function Riders() {
  const { config, toast } = useSession();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(null);
  const list = useQuery(`/admin/riders?page=${page}&q=${encodeURIComponent(q)}`);
  const zones = useQuery('/admin/zones');
  useSocketEvent(['rider:status', 'order:status'], list.reload);
  return (
    <div className="page">
      <div className="row between"><h1>Riders</h1><button type="button" className="btn primary" onClick={() => setEditing('new')}>Add rider</button></div>
      <Search label="Search name, email or phone" value={q} onChange={(v) => { setQ(v); setPage(1); }} />
      <Load q={list}>{(d) => (d.items.length ? (
        <>
          <Table head={['Name', 'Contact', 'Vehicle', 'Duty', { label: 'Active jobs' }, { label: 'Earned' }, 'Account', '']}>
            {d.items.map((r) => (
              <tr key={r.id}><td><b>{r.name}</b></td><td>{r.phone}<div className="small muted">{r.email}</div></td><td>{sentence(r.vehicleType)}<div className="small muted">{r.vehicleNo}</div></td>
                <td><Badge tone={r.available ? 'good' : ''}>{r.available ? 'Available' : 'Off duty'}</Badge></td><td className="right num">{r.activeJobs} of {r.maxJobs}</td><td className="right num">{money(r.earned, config?.currency)}</td><td><StatusBadge status={r.status} /></td>
                <td className="right"><button type="button" className="btn" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}>Edit</button></td></tr>
            ))}
          </Table>
          <Pager data={d} onPage={setPage} />
        </>
      ) : <Empty><p>{q ? 'No riders match your search.' : 'No riders yet.'}</p></Empty>)}
      </Load>
      {editing && zones.data && (
        <Modal title={editing === 'new' ? 'Add rider' : `Edit ${editing.name}`} onClose={() => setEditing(null)}>
          <RiderForm rider={editing === 'new' ? null : editing} zones={zones.data} onDone={() => { setEditing(null); list.reload(); toast('Rider saved'); }} />
        </Modal>
      )}
    </div>
  );
}
