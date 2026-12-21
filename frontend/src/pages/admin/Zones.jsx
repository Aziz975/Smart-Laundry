import { useState } from 'react';
import Map from '../../components/Map.jsx';
import { Badge, Empty, ErrorNote, Field, Load, Modal, useAction } from '../../components/ui.jsx';
import { post, put } from '../../lib/api.js';
import { useQuery, useSession } from '../../lib/session.jsx';

function ZoneForm({ zone, onDone }) {
  const { config } = useSession();
  const [form, setForm] = useState(zone ?? { name: '', centerLat: config?.shopLat, centerLng: config?.shopLng, radiusKm: 5, active: true });
  const act = useAction();
  const submit = async (e) => {
    e.preventDefault();
    const body = { ...form, radiusKm: Number(form.radiusKm) };
    if (await act.run(() => (zone ? put(`/admin/zones/${zone.id}`, body) : post('/admin/zones', body)))) onDone();
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      {!Object.keys(act.fields).length && <ErrorNote error={act.error} />}
      <div className="grid2">
        <Field label="Name" error={act.fields.name}><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Radius (km)" error={act.fields.radiusKm}><input type="number" min="0.5" step="0.5" value={form.radiusKm} onChange={(e) => setForm({ ...form, radiusKm: e.target.value })} /></Field>
      </div>
      <p className="muted">Tap the map to move the centre of the zone.</p>
      <Map label="Zone area" onPick={({ lat, lng }) => setForm({ ...form, centerLat: lat, centerLng: lng })} circles={[{ id: 1, lat: form.centerLat, lng: form.centerLng, km: Number(form.radiusKm) || 0 }]} />
      <label className="check"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Riders serve this zone</label>
      <div><button className="btn primary" disabled={act.busy}>Save zone</button></div>
    </form>
  );
}

export default function Zones() {
  const { toast } = useSession();
  const q = useQuery('/admin/zones');
  const [editing, setEditing] = useState(null);
  return (
    <div className="page">
      <div className="row between"><h1>Zones</h1><button type="button" className="btn primary" onClick={() => setEditing('new')}>Add zone</button></div>
      <p className="muted">Automatic allocation only offers a job to riders whose zones cover the address. Give riders their zones on the Riders page.</p>
      <Load q={q}>{(zones) => (zones.length ? (
        <div className="cols">
          <Map tall label="All zones" circles={zones.filter((z) => z.active).map((z) => ({ id: z.id, lat: z.centerLat, lng: z.centerLng, km: z.radiusKm }))} />
          <div className="list">
            {zones.map((z) => (
              <div key={z.id}><div><b>{z.name}</b> {!z.active && <Badge>Off</Badge>}<div className="small muted">{z.radiusKm} km radius</div></div><button type="button" className="btn" aria-label={`Edit ${z.name}`} onClick={() => setEditing(z)}>Edit</button></div>
            ))}
          </div>
        </div>
      ) : <Empty><p>Add a zone so riders can receive automatic offers.</p></Empty>)}
      </Load>
      {editing && <Modal title={editing === 'new' ? 'Add zone' : `Edit ${editing.name}`} onClose={() => setEditing(null)}><ZoneForm zone={editing === 'new' ? null : editing} onDone={() => { setEditing(null); q.reload(); toast('Zone saved'); }} /></Modal>}
    </div>
  );
}
