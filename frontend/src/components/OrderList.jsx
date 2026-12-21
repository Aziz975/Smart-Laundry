import { Link } from 'react-router-dom';
import { money, slot } from '../lib/format.js';
import { useSession } from '../lib/session.jsx';
import { Badge, StatusBadge } from './ui.jsx';

export default function OrderList({ orders }) {
  const { config } = useSession();
  return (
    <div className="list">
      {orders.map((o) => (
        <Link key={o.id} to={`/orders/${o.id}`}>
          <div>
            <div className="row"><b>{o.orderNo}</b><StatusBadge status={o.status} />{o.urgency === 'express' && <Badge tone="warn">Express</Badge>}</div>
            <div className="small muted">Pickup {slot(o.slotStart, o.slotEnd)}{o.riderName && ` · Rider: ${o.riderName}`}</div>
          </div>
          <span className="num"><b>{money(o.totalAmount, config?.currency)}</b></span>
        </Link>
      ))}
    </div>
  );
}
