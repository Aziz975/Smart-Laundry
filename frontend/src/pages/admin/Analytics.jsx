import { useState } from 'react';
import { RankBars, TimeBars } from '../../components/Charts.jsx';
import { Field, Load, Table } from '../../components/ui.jsx';
import { isoDay, money, STATUS } from '../../lib/format.js';
import { useQuery, useSession } from '../../lib/session.jsx';

const ago = (n) => isoDay(new Date(Date.now() - n * 86400000));

/** Quotes every cell, and neutralises text a spreadsheet would run as a formula. */
export const toCsv = (rows) => rows.map((r) => r.map((c) => {
  const s = typeof c === 'string' && /^[=+\-@\t\r]/.test(c) ? `'${c}` : String(c ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}).join(',')).join('\r\n');
function download(name, rows) {
  const url = URL.createObjectURL(new Blob(['\ufeff', toCsv(rows)], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Analytics() {
  const { config } = useSession();
  const [range, setRange] = useState({ from: ago(29), to: isoDay() });
  const qs = `?from=${range.from}&to=${range.to}`;
  const orders = useQuery(`/reports/orders${qs}`);
  const revenue = useQuery(`/reports/revenue${qs}`);
  const riders = useQuery(`/reports/riders${qs}`);
  const cash = (n) => money(n, config?.currency);
  const set = (k) => (e) => e.target.value && setRange({ ...range, [k]: e.target.value });
  return (
    <div className="page">
      <h1>Analytics</h1>
      <div className="toolbar">
        <Field label="From"><input type="date" value={range.from} max={range.to} onChange={set('from')} /></Field>
        <Field label="To"><input type="date" value={range.to} min={range.from} onChange={set('to')} /></Field>
        {[[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']].map(([n, l]) => <button type="button" className="btn" key={n} onClick={() => setRange({ from: ago(n - 1), to: isoDay() })}>{l}</button>)}
      </div>
      <Load q={revenue}>{(r) => (
        <Load q={orders}>{(o) => (
          <>
            <div className="stats">
              <div><b className="num">{cash(r.total)}</b>Revenue received</div>
              <div><b className="num">{o.days.reduce((s, d) => s + d.orders, 0)}</b>Orders placed</div>
              <div><b className="num">{o.days.reduce((s, d) => s + d.delivered, 0)}</b>Of those, delivered</div>
              <div><b className="num">{o.days.reduce((s, d) => s + d.cancelled, 0)}</b>Of those, cancelled</div>
            </div>
            <div className="half">
              <TimeBars title="Revenue" rows={r.days} valueKey="revenue" format={cash} />
              <TimeBars title="Orders placed" rows={o.days} valueKey="orders" />
              <RankBars title="Sales by service, before fees and discounts" rows={r.byService.map((s) => ({ label: s.name, value: s.revenue }))} format={cash} empty="No payments in this period." />
              <RankBars title="Orders by current status" rows={o.byStatus.map((s) => ({ label: STATUS[s.status], value: s.orders })).sort((a, b) => b.value - a.value)} empty="No orders in this period." />
            </div>
          </>
        )}
        </Load>
      )}
      </Load>
      <div className="row between">
        <h2>Rider performance</h2>
        {riders.data && <button type="button" className="btn" onClick={() => download(`riders-${range.from}-to-${range.to}.csv`, [['Rider', 'Offers', 'Accepted', 'Completed', 'Average answer (s)', 'Rating', 'Earned'], ...riders.data.riders.map((r) => [r.name, r.offers, r.accepted, r.completed, r.avgResponseSec, r.rating, r.earned])])}>Download CSV</button>}
      </div>
      <Load q={riders}>{(d) => (
        <Table head={['Rider', { label: 'Offers' }, { label: 'Accepted' }, { label: 'Jobs completed' }, { label: 'Average answer' }, { label: 'Rating' }, { label: 'Earned' }]}>
          {d.riders.map((r) => (
            <tr key={r.id}><td><b>{r.name}</b></td><td className="right num">{r.offers}</td><td className="right num">{r.offers ? `${Math.round((r.accepted / r.offers) * 100)}%` : ''}</td><td className="right num">{r.completed}</td>
              <td className="right num">{r.avgResponseSec == null ? '' : `${r.avgResponseSec} s`}</td><td className="right num">{r.rating ?? ''}</td><td className="right num">{cash(r.earned)}</td></tr>
          ))}
        </Table>
      )}
      </Load>
    </div>
  );
}
