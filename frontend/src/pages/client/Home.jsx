import { useState } from 'react';
import { Link } from 'react-router-dom';
import OrderList from '../../components/OrderList.jsx';
import { Empty, Load, Pager } from '../../components/ui.jsx';
import { useQuery, useSocketEvent } from '../../lib/session.jsx';

export default function Home() {
  const [page, setPage] = useState(1);
  const active = useQuery('/orders?status=active&pageSize=50');
  const past = useQuery(`/orders?status=past&page=${page}&pageSize=20`);
  useSocketEvent('order:status', () => { active.reload(); past.reload(); });
  return (
    <div className="page">
      <div className="row between"><h1>My orders</h1><Link className="btn primary" to="/new">New order</Link></div>
      <Load q={active}>{(d) => (d.items.length
        ? <section className="stack"><h2>In progress</h2><OrderList orders={d.items} /></section>
        : <Empty><p>You have no laundry with us right now.</p><Link className="btn primary" to="/new">Book a pickup</Link></Empty>)}
      </Load>
      <Load q={past}>{(d) => d.total > 0 && <section className="stack"><h2>Past orders</h2><OrderList orders={d.items} /><Pager data={d} onPage={setPage} /></section>}</Load>
    </div>
  );
}
