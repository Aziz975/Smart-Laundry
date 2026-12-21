import { cloneElement, useEffect, useId, useRef, useState } from 'react';
import { useSession } from '../lib/session.jsx';
import { DISPATCH, STATUS } from '../lib/format.js';

/** Runs an async action, tracks progress and collects its error and field messages. */
export function useAction() {
  const [state, setState] = useState({ busy: false, error: null });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const run = async (fn) => {
    setState({ busy: true, error: null });
    try {
      const result = await fn();
      if (mounted.current) setState({ busy: false, error: null });
      return result ?? true;
    } catch (error) {
      if (mounted.current) setState({ busy: false, error });
      return null;
    }
  };
  return { ...state, fields: state.error?.fields ?? {}, run };
}

/** Labelled input with its error. The child is a single input, select or textarea. */
export function Field({ label, error, hint, children }) {
  const id = useId();
  return (
    <label className={`field${error ? ' invalid' : ''}`}>
      <span>{label}</span>
      {cloneElement(children, { 'aria-invalid': Boolean(error), 'aria-describedby': error || hint ? id : undefined })}
      {(error || hint) && <small id={id} className={error ? 'err' : 'muted'}>{error || hint}</small>}
    </label>
  );
}

export function ErrorNote({ error }) {
  if (!error) return null;
  const extra = Object.values(error.fields ?? {});
  return <p className="note bad" role="alert">{error.message}{extra.length > 0 && `: ${extra.join('. ')}`}</p>;
}

/** Shows loading, error or content for a useQuery result. */
export function Load({ q, children }) {
  if (q.data) return <>{q.error && <ErrorNote error={q.error} />}{children(q.data)}</>;
  if (q.error) {
    return (
      <div className="empty">
        <p>{q.error.message}</p>
        <button type="button" className="btn" onClick={q.reload}>Try again</button>
      </div>
    );
  }
  return <p className="empty" role="status">Loading…</p>;
}

export const Empty = ({ children }) => <div className="empty card">{children}</div>;

const TONES = { delivered: 'good', cancelled: 'bad', placed: '', active: 'good', suspended: 'bad', paid: 'good', pending: 'warn', open: 'bad', in_progress: 'warn', resolved: 'good' };
export const Badge = ({ tone = '', children }) => <span className={`badge ${tone}`}>{children}</span>;
export const StatusBadge = ({ status }) => <Badge tone={TONES[status] ?? 'teal'}>{STATUS[status] ?? status[0].toUpperCase() + status.slice(1).replace('_', ' ')}</Badge>;
export function DispatchBadge({ state }) {
  if (!['queued', 'offered', 'escalated'].includes(state)) return null;
  return <Badge tone={state === 'escalated' ? 'bad' : 'warn'}>{DISPATCH[state]}</Badge>;
}

export function Modal({ title, onClose, children, dismissable = true }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); if (dismissable) onClose(); }}>
      <div className="stack">
        <div className="row between">
          <h2 id={titleId}>{title}</h2>
          {dismissable && <button type="button" className="btn plain" onClick={onClose}>Close</button>}
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Pager({ data, onPage }) {
  const pages = Math.ceil(data.total / data.pageSize);
  if (pages < 2) return null;
  return (
    <div className="row between">
      <span className="muted small">Page {data.page} of {pages}, {data.total} in total</span>
      <div className="row">
        <button type="button" className="btn" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>Previous</button>
        <button type="button" className="btn" disabled={data.page >= pages} onClick={() => onPage(data.page + 1)}>Next</button>
      </div>
    </div>
  );
}

/** Search box that waits for a pause in typing. */
export function Search({ value, onChange, label }) {
  const [text, setText] = useState(value);
  const cb = useRef(onChange);
  useEffect(() => { cb.current = onChange; });
  useEffect(() => {
    if (text === value) return undefined;
    const t = setTimeout(() => cb.current(text), 300);
    return () => clearTimeout(t);
  }, [text, value]);
  return <input type="search" className="search" aria-label={label} placeholder={label} value={text} onChange={(e) => setText(e.target.value)} />;
}

export function Toasts() {
  const { toasts } = useSession();
  return <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={t.tone}>{t.text}</div>)}</div>;
}

export function Table({ head, children, bare }) {
  return (
    <div className={`table${bare ? ' bare' : ''}`}>
      <table>
        <thead><tr>{head.map((h, i) => (typeof h === 'string' ? <th key={h || i}>{h}</th> : <th key={h.label} className="right">{h.label}</th>))}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
