import { useState } from 'react';
import AddressForm from '../../components/AddressForm.jsx';
import { Empty, ErrorNote, Load, Modal, useAction } from '../../components/ui.jsx';
import { del } from '../../lib/api.js';
import { useQuery, useSession } from '../../lib/session.jsx';

export default function Addresses() {
  const { toast } = useSession();
  const q = useQuery('/client/addresses');
  const [editing, setEditing] = useState(null); // null, 'new' or an address
  const [removing, setRemoving] = useState(null);
  const act = useAction();
  const remove = async () => {
    if (await act.run(() => del(`/client/addresses/${removing.id}`))) { setRemoving(null); q.reload(); toast('Address deleted'); }
  };
  return (
    <div className="page narrow">
      <div className="row between"><h1>Addresses</h1><button type="button" className="btn primary" onClick={() => setEditing('new')}>Add address</button></div>
      <Load q={q}>{(list) => (list.length ? (
        <div className="list">
          {list.map((a) => (
            <div key={a.id}>
              <div><b>{a.label}</b><div className="muted">{a.line1}, {a.area}, {a.city} {a.postcode}</div></div>
              <div className="row">
                <button type="button" className="btn" onClick={() => setEditing(a)}>Edit</button>
                <button type="button" className="btn danger" onClick={() => setRemoving(a)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      ) : <Empty><p>Save an address to book your first pickup.</p></Empty>)}
      </Load>
      {editing && (
        <Modal title={editing === 'new' ? 'Add address' : 'Edit address'} onClose={() => setEditing(null)}>
          <AddressForm address={editing === 'new' ? null : editing} onSaved={() => { setEditing(null); q.reload(); toast('Address saved'); }} />
        </Modal>
      )}
      {removing && (
        <Modal title={`Delete ${removing.label}?`} onClose={() => setRemoving(null)}>
          <p>Orders already placed keep this address.</p>
          <ErrorNote error={act.error} />
          <div className="row"><button type="button" className="btn danger" disabled={act.busy} onClick={remove}>Delete address</button></div>
        </Modal>
      )}
    </div>
  );
}
