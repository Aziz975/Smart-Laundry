import { Link, useParams } from 'react-router-dom';
import { Load, StatusBadge, Table } from '../components/ui.jsx';
import { day, money, sentence } from '../lib/format.js';
import { useQuery } from '../lib/session.jsx';

export default function Invoice() {
  const { id } = useParams();
  const q = useQuery(`/orders/${id}/invoice`);
  return (
    <div className="page narrow">
      <div className="row between no-print">
        <Link to={`/orders/${id}`}>Back to order</Link>
        <button type="button" className="btn" onClick={() => window.print()}>Print or save as PDF</button>
      </div>
      <Load q={q}>{(v) => {
        const cash = (n) => money(n, v.currency);
        return (
          <article className="card stack">
            <div className="row between">
              <div><h1>{v.shopName}</h1><p className="muted">{v.shopAddress}</p></div>
              <div className="right"><b>Invoice {v.invoiceNo}</b><p className="muted">{day(v.issuedAt)}</p></div>
            </div>
            <div><b>{v.clientName}</b><p>{v.address}</p><p className="muted">{v.clientPhone}, {v.clientEmail}</p></div>
            <Table bare head={['Service', { label: 'Quantity' }, { label: 'Price' }, { label: 'Amount' }]}>
              {v.items.map((i) => <tr key={i.name}><td>{i.name}</td><td className="right num">{i.quantity} {i.unit}</td><td className="right num">{cash(i.unitPrice)}</td><td className="right num">{cash(i.lineTotal)}</td></tr>)}
            </Table>
            <dl className="sum">
              <dt>Subtotal</dt><dd>{cash(v.subtotal)}</dd>
              {v.expressFee > 0 && <><dt>Express</dt><dd>{cash(v.expressFee)}</dd></>}
              {v.discount > 0 && <><dt>Discount</dt><dd>−{cash(v.discount)}</dd></>}
              <dt className="total">Total</dt><dd className="total">{cash(v.totalAmount)}</dd>
            </dl>
            <div className="row"><StatusBadge status={v.paymentStatus} /><span>{v.method === 'upi' ? 'UPI' : sentence(v.method)}{v.reference && `, reference ${v.reference}`}</span></div>
            <p className="muted small">Order {v.orderNo}</p>
          </article>
        );
      }}
      </Load>
    </div>
  );
}
