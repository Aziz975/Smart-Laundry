import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty, ErrorNote, Field, Load, Modal, StatusBadge, Table, useAction } from '../../components/ui.jsx';
import { put } from '../../lib/api.js';
import { dateTime } from '../../lib/format.js';
import { useQuery, useSession, useSocketEvent } from '../../lib/session.jsx';

function Reply({ complaint, onDone }) {
  const [form, setForm] = useState({ status: complaint.status, resolution: complaint.resolution ?? '' });
  const act = useAction();
  const submit = async (e) => {
    e.preventDefault();
    if (await act.run(() => put(`/admin/complaints/${complaint.id}`, form))) onDone();
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <p>{complaint.body}</p>
      <Field label="Status"><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select></Field>
      <Field label="Reply to the client" error={act.fields.resolution}><textarea rows="4" maxLength="1000" value={form.resolution} onChange={(e) => setForm({ ...form, resolution: e.target.value })} /></Field>
      {!Object.keys(act.fields).length && <ErrorNote error={act.error} />}
      <div><button className="btn primary" disabled={act.busy}>Save and notify client</button></div>
    </form>
  );
}

export default function Feedback() {
  const { toast } = useSession();
  const complaints = useQuery('/admin/complaints');
  const reviews = useQuery('/admin/reviews');
  const [open, setOpen] = useState(null);
  useSocketEvent('notification:new', complaints.reload);
  return (
    <div className="page">
      <h1>Feedback</h1>
      <h2>Complaints</h2>
      <Load q={complaints}>{(list) => (list.length ? (
        <Table head={['Subject', 'Client', 'Order', 'Received', 'Status', '']}>
          {list.map((c) => <tr key={c.id}><td><b>{c.subject}</b></td><td>{c.clientName}</td><td><Link to={`/orders/${c.orderId}`}>{c.orderNo}</Link></td><td>{dateTime(c.createdAt)}</td><td><StatusBadge status={c.status} /></td><td className="right"><button type="button" className="btn" onClick={() => setOpen(c)}>Reply</button></td></tr>)}
        </Table>
      ) : <Empty><p>No complaints.</p></Empty>)}
      </Load>
      <h2>Reviews</h2>
      <Load q={reviews}>{(list) => (list.length ? (
        <Table head={['Rating', 'Comment', 'Client', 'Rider', 'Order', 'Date']}>
          {list.map((r) => <tr key={r.id}><td className="num" style={{ whiteSpace: 'nowrap' }}>{r.rating} of 5</td><td>{r.comment}</td><td>{r.clientName}</td><td>{r.riderName}</td><td><Link to={`/orders/${r.orderId}`}>{r.orderNo}</Link></td><td>{dateTime(r.createdAt)}</td></tr>)}
        </Table>
      ) : <Empty><p>Reviews appear here after orders are delivered.</p></Empty>)}
      </Load>
      {open && <Modal title={open.subject} onClose={() => setOpen(null)}><Reply complaint={open} onDone={() => { setOpen(null); complaints.reload(); toast('Complaint updated'); }} /></Modal>}
    </div>
  );
}
