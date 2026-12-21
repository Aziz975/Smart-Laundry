import { Empty, Load, Table } from '../../components/ui.jsx';
import { dateTime, money, sentence } from '../../lib/format.js';
import { useQuery, useSession } from '../../lib/session.jsx';

export default function Earnings() {
  const { config } = useSession();
  const q = useQuery('/rider/earnings');
  const cash = (n) => money(n, config?.currency);
  return (
    <div className="page narrow">
      <h1>Earnings</h1>
      <Load q={q}>{(e) => (
        <>
          <div className="stats">
            <div><b className="num">{cash(e.today)}</b>Today</div>
            <div><b className="num">{cash(e.month)}</b>This month</div>
            <div><b className="num">{cash(e.total)}</b>All time</div>
            <div><b className="num">{e.jobs}</b>Jobs completed</div>
          </div>
          {e.items.length ? (
            <Table head={['Order', 'Job', 'Completed', { label: 'Earned' }]}>
              {e.items.map((i) => <tr key={i.id}><td>{i.orderNo}</td><td>{sentence(i.leg)}</td><td>{dateTime(i.createdAt)}</td><td className="right num">{cash(i.amount)}</td></tr>)}
            </Table>
          ) : <Empty><p>You earn for each completed pickup and delivery. They will be listed here.</p></Empty>}
        </>
      )}
      </Load>
    </div>
  );
}
