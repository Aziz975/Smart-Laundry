import { useState } from 'react';
import { ErrorNote, Empty, Field, Load, Modal, Pager, Search, StatusBadge, Table, useAction } from '../../components/ui.jsx';
import { post, put } from '../../lib/api.js';
import { useQuery, useSession } from '../../lib/session.jsx';

function ClientForm({ client, priorities, onDone }) {
  const [form, setForm] = useState(client ?? { name: '', email: '', phone: '', password: '', status: 'active', priorityId: 1 });
  const act = useAction();
  const bind = (n) => ({ value: form[n], onChange: (e) => setForm({ ...form, [n]: e.target.value }) });
  const submit = async (e) => {
    e.preventDefault();
    const priorityId = Number(form.priorityId);
    const ok = await act.run(async () => {
      const { id } = client ? await put(`/admin/clients/${client.id}`, form) : await post('/admin/clients', form);
      if (priorityId !== (client?.priorityId ?? 1)) await put(`/admin/clients/${id}/priority`, { priorityId });
    });
    if (ok) onDone();
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      {!Object.keys(act.fields).length && <ErrorNote error={act.error} />}
      <Field label="Full name" error={act.fields.name}><input {...bind('name')} /></Field>
      <Field label="Email" error={act.fields.email}><input type="email" disabled={Boolean(client)} {...bind('email')} /></Field>
      <Field label="Phone" error={act.fields.phone}><input type="tel" {...bind('phone')} /></Field>
      {!client && <Field label="Temporary password" error={act.fields.password} hint="Ask them to change it after signing in"><input autoComplete="off" {...bind('password')} /></Field>}
      <Field label="Priority" hint="Higher levels are given a rider first"><select {...bind('priorityId')}>{priorities.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      {client && <Field label="Account" hint="Suspended clients cannot sign in"><select {...bind('status')}><option value="active">Active</option><option value="suspended">Suspended</option></select></Field>}
      <div><button className="btn primary" disabled={act.busy}>{client ? 'Save client' : 'Add client'}</button></div>
    </form>
  );
}

export default function Clients() {
  const { toast } = useSession();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(null);
  const list = useQuery(`/admin/clients?page=${page}&q=${encodeURIComponent(q)}`);
  const priorities = useQuery('/admin/priorities');
  return (
    <div className="page">
      <div className="row between"><h1>Clients</h1><button type="button" className="btn primary" onClick={() => setEditing('new')}>Add client</button></div>
      <Search label="Search name, email or phone" value={q} onChange={(v) => { setQ(v); setPage(1); }} />
      <Load q={list}>{(d) => (d.items.length ? (
        <>
          <Table head={['Name', 'Contact', 'Priority', { label: 'Orders' }, 'Account', '']}>
            {d.items.map((c) => (
              <tr key={c.id}><td><b>{c.name}</b></td><td>{c.phone}<div className="small muted">{c.email}</div></td><td>{c.priority}</td><td className="right num">{c.orders}</td><td><StatusBadge status={c.status} /></td>
                <td className="right"><button type="button" className="btn" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}>Edit</button></td></tr>
            ))}
          </Table>
          <Pager data={d} onPage={setPage} />
        </>
      ) : <Empty><p>{q ? 'No clients match your search.' : 'No clients yet.'}</p></Empty>)}
      </Load>
      {editing && priorities.data && (
        <Modal title={editing === 'new' ? 'Add client' : `Edit ${editing.name}`} onClose={() => setEditing(null)}>
          <ClientForm client={editing === 'new' ? null : editing} priorities={priorities.data} onDone={() => { setEditing(null); list.reload(); toast('Client saved'); }} />
        </Modal>
      )}
    </div>
  );
}
