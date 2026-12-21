import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { patch } from '../lib/api.js';
import { dateTime } from '../lib/format.js';
import { useQuery, useSession, useSocketEvent } from '../lib/session.jsx';

function Bell() {
  const { toast, user } = useSession();
  const q = useQuery('/notifications');
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const { pathname } = useLocation();
  const items = q.data ?? [];
  const unread = items.filter((n) => !n.readAt).length;

  useSocketEvent('notification:new', (n) => {
    // Riders get a full-screen offer dialog, so a toast on top would only cover it.
    if (!(user.role === 'rider' && / offer$/.test(n.title))) toast(n.body ? `${n.title}: ${n.body}` : n.title);
    q.reload();
  });
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (e.key === 'Escape' || (e.type === 'mousedown' && !ref.current.contains(e.target))) setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const read = (path) => patch(path).then(q.reload, () => {});
  return (
    <div ref={ref}>
      <button type="button" className="btn plain bell" aria-expanded={open} onClick={() => setOpen(!open)}
        aria-label={`Notifications, ${unread} unread`}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        {unread > 0 && <span className="count">{unread}</span>}
      </button>
      {open && (
        <div className="panel">
          <header>
            <h2>Notifications</h2>
            {unread > 0 && <button type="button" className="link" onClick={() => read('/notifications/read-all')}>Mark all read</button>}
          </header>
          {items.length === 0 && <p className="empty">Nothing yet. Updates about orders appear here.</p>}
          {items.map((n) => {
            const body = <><b>{n.title}</b><div className="small">{n.body}</div><div className="small muted">{dateTime(n.createdAt)}</div></>;
            const cls = n.readAt ? 'n' : 'n unread';
            return n.orderId
              ? <Link key={n.id} className={cls} to={`/orders/${n.orderId}`} onClick={() => { setOpen(false); if (!n.readAt) read(`/notifications/${n.id}/read`); }}>{body}</Link>
              : <div key={n.id} className={cls}>{body}</div>;
          })}
        </div>
      )}
    </div>
  );
}

export default function Layout({ nav, children }) {
  const { user, config, logout, online } = useSession();
  return (
    <div className="shell">
      <div className="side">
        <div className="brand"><img src="/icon.svg" alt="" />{config?.shopName ?? 'Smart Laundry'}</div>
        <nav aria-label="Main">
          {nav.map(([to, label]) => <NavLink key={to} to={to} end={to === '/'}>{label}</NavLink>)}
        </nav>
      </div>
      <div>
        <div className="top">
          <span className="who muted">{user.name}</span>
          <Bell />
          <button type="button" className="btn" onClick={logout}>Sign out</button>
        </div>
        {!online && <div className="offline" role="status">Live updates are paused. Reconnecting…</div>}
        <main>{children}</main>
      </div>
    </div>
  );
}
