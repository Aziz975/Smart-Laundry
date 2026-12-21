import { useState } from 'react';
import { Empty, Load, Pager, Search, Table } from '../../components/ui.jsx';
import { dateTime, sentence } from '../../lib/format.js';
import { useQuery } from '../../lib/session.jsx';

export default function Audit() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const list = useQuery(`/admin/audit-logs?pageSize=50&page=${page}&q=${encodeURIComponent(q)}`);
  return (
    <div className="page">
      <h1>Audit log</h1>
      <Search label="Search action or person" value={q} onChange={(v) => { setQ(v); setPage(1); }} />
      <Load q={list}>{(d) => (d.items.length ? (
        <>
          <Table head={['When', 'Who', 'Action', 'Record', 'Details']}>
            {d.items.map((a) => (
              <tr key={a.id}><td style={{ whiteSpace: 'nowrap' }}>{dateTime(a.createdAt)}</td><td>{a.actor}</td><td>{sentence(a.action.replace('.', ': '))}</td><td>{sentence(a.entity)}{a.entityId && ` ${a.entityId}`}</td>
                <td className="small muted" style={{ overflowWrap: 'anywhere' }}>{a.details && Object.entries(a.details).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ')}</td></tr>
            ))}
          </Table>
          <Pager data={d} onPage={setPage} />
        </>
      ) : <Empty><p>No entries match.</p></Empty>)}
      </Load>
    </div>
  );
}
