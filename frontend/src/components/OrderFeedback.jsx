import { useState } from 'react';
import { post } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';
import { ErrorNote, Field, Modal, StatusBadge, useAction } from './ui.jsx';

function ReviewForm({ orderId, onDone }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const act = useAction();
  const submit = async (e) => {
    e.preventDefault();
    if (await act.run(() => post(`/orders/${orderId}/review`, { rating, comment }))) onDone();
  };
  return (
    <form className="stack" onSubmit={submit}>
      <fieldset className="stars" aria-label="Rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button type="button" key={n} className={n <= rating ? 'on' : ''} aria-pressed={n === rating} aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => setRating(n)}>★</button>
        ))}
      </fieldset>
      <Field label="Comment (optional)"><textarea rows="2" maxLength="500" value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
      <ErrorNote error={act.error} />
      <div><button className="btn primary" disabled={!rating || act.busy}>Send review</button></div>
    </form>
  );
}

function ComplaintForm({ orderId, onDone }) {
  const [form, setForm] = useState({ subject: '', body: '' });
  const act = useAction();
  const submit = async (e) => {
    e.preventDefault();
    if (await act.run(() => post(`/orders/${orderId}/complaints`, form))) onDone();
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <Field label="Subject" error={act.fields.subject}><input maxLength="120" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field>
      <Field label="What went wrong?" error={act.fields.body}><textarea rows="4" maxLength="1000" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></Field>
      {!Object.keys(act.fields).length && <ErrorNote error={act.error} />}
      <div><button className="btn primary" disabled={act.busy}>Send complaint</button></div>
    </form>
  );
}

/** Review and complaints on an order (FR-042). */
export default function OrderFeedback({ order, reload }) {
  const { user, toast } = useSession();
  const [open, setOpen] = useState(false);
  const isClient = user.role === 'client';
  const canReview = isClient && order.status === 'delivered' && !order.review;
  if (!isClient && !order.review && !order.complaints.length) return null;
  return (
    <section className="card stack">
      <h2>{canReview ? 'How did we do?' : 'Feedback'}</h2>
      {canReview && <ReviewForm orderId={order.id} onDone={() => { toast('Thank you for your review'); reload(); }} />}
      {order.review && <div><b role="img" aria-label={`${order.review.rating} out of 5 stars`}>{'★'.repeat(order.review.rating)}{'☆'.repeat(5 - order.review.rating)}</b><p>{order.review.comment}</p></div>}
      {order.complaints.map((c) => (
        <div key={c.id} className="stack">
          <div className="row"><b>{c.subject}</b><StatusBadge status={c.status} /></div>
          <p>{c.body}</p>
          {c.resolution && <p className="note"><b>Reply:</b> {c.resolution}</p>}
        </div>
      ))}
      {isClient && <div><button type="button" className="link" onClick={() => setOpen(true)}>Report a problem</button></div>}
      {open && <Modal title="Report a problem" onClose={() => setOpen(false)}><ComplaintForm orderId={order.id} onDone={() => { setOpen(false); toast('Complaint sent. We will reply here.'); reload(); }} /></Modal>}
    </section>
  );
}
