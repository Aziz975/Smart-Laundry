import { useState } from 'react';
import { Table } from './ui.jsx';

/** Rounds up to a clean axis maximum whose half is also clean. */
export function niceMax(n) {
  if (n <= 2) return 2;
  const p = 10 ** Math.floor(Math.log10(n));
  return [1, 2, 4, 6, 8, 10].map((k) => k * p).find((v) => v >= n);
}

/** Groups daily rows into weeks when there are too many days to read. */
export function bucket(rows, key, maxBars = 45) {
  if (rows.length <= maxBars) return rows.map((r) => ({ label: r.day, value: Number(r[key]) }));
  const out = [];
  for (let i = 0; i < rows.length; i += 7) {
    out.push({ label: `Week from ${rows[i].day}`, value: rows.slice(i, i + 7).reduce((s, r) => s + Number(r[key]), 0) });
  }
  return out;
}

/** One series over time: bars with a hover or focus tooltip, plus a table view. */
export function TimeBars({ title, rows, valueKey, format = String }) {
  const [active, setActive] = useState(null);
  const data = bucket(rows, valueKey);
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  return (
    <section className="card stack">
      <h2>{title}</h2>
      <div className="chart">
        <div className="plot">
          <div className="yaxis num" aria-hidden="true"><span>{format(max)}</span><span>{format(max / 2)}</span><span>{format(0)}</span></div>
          <div className="bars" onMouseLeave={() => setActive(null)} style={{ position: 'relative' }}>
            {data.map((d, i) => (
              <button type="button" key={d.label} aria-label={`${d.label}: ${format(d.value)}`}
                onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}>
                {d.value > 0 && <i style={{ height: `${(d.value / max) * 100}%` }} />}
              </button>
            ))}
            {active !== null && data[active] && (
              <div className="tip" style={{ left: `${Math.min(85, Math.max(15, ((active + 0.5) / data.length) * 100))}%` }}>
                {data[active].label}: <b>{format(data[active].value)}</b>
              </div>
            )}
          </div>
          <div className="xaxis"><span>{rows[0]?.day}</span>{rows.length > 1 && <span>{rows[rows.length - 1].day}</span>}</div>
        </div>
      </div>
      <details>
        <summary>Show as a table</summary>
        <Table bare head={['Date', { label: title }]}>
          {data.map((d) => <tr key={d.label}><td>{d.label}</td><td className="right num">{format(d.value)}</td></tr>)}
        </Table>
      </details>
    </section>
  );
}

/** Ranked horizontal bars with the value written beside each one. */
export function RankBars({ title, rows, format = String, empty }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="card stack">
      <h2>{title}</h2>
      {rows.length === 0 && <p className="muted">{empty}</p>}
      <div>
        {rows.map((r) => (
          <div className="hbar" key={r.label}><span>{r.label}</span><i style={{ width: `${(r.value / max) * 100}%` }} /><span className="num">{format(r.value)}</span></div>
        ))}
      </div>
    </section>
  );
}
