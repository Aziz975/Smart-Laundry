import { useState } from 'react';
import { devicePosition } from '../lib/gps.js';
import { post, put } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';
import Map from './Map.jsx';
import { ErrorNote, Field, useAction } from './ui.jsx';

const BLANK = { label: 'Home', line1: '', area: '', city: '', postcode: '', lat: null, lng: null };

export default function AddressForm({ address, onSaved }) {
  const { config } = useSession();
  const [form, setForm] = useState(address ?? BLANK);
  const act = useAction();
  const locate = useAction();
  const bind = (name) => ({ value: form[name], onChange: (e) => setForm((f) => ({ ...f, [name]: e.target.value })) });
  const pin = ({ lat, lng }) => setForm((f) => ({ ...f, lat, lng }));
  const submit = async (e) => {
    e.preventDefault();
    const saved = await act.run(() => (address ? put(`/client/addresses/${address.id}`, form) : post('/client/addresses', form)));
    if (saved) onSaved(saved);
  };
  const placed = form.lat != null;
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <ErrorNote error={act.error && !Object.keys(act.fields).length ? act.error : null} />
      <div className="grid2">
        <Field label="Label" error={act.fields.label}><input {...bind('label')} /></Field>
        <Field label="Street address" error={act.fields.line1}><input autoComplete="address-line1" {...bind('line1')} /></Field>
        <Field label="Area" error={act.fields.area} hint="Riders see this before accepting"><input {...bind('area')} /></Field>
        <Field label="City" error={act.fields.city}><input autoComplete="address-level2" {...bind('city')} /></Field>
        <Field label="Postcode" error={act.fields.postcode}><input autoComplete="postal-code" {...bind('postcode')} /></Field>
      </div>
      <div className="stack">
        <div className="row between">
          <span>{placed ? 'Tap the map to move the pin.' : 'Tap the map to place a pin at your door.'}</span>
          <button type="button" className="btn" disabled={locate.busy} onClick={() => locate.run(async () => pin(await devicePosition()))}>
            {locate.busy ? 'Finding you…' : 'Use my location'}
          </button>
        </div>
        <ErrorNote error={locate.error} />
        {act.fields.lat && <p className="note bad" role="alert">Place a pin on the map so the rider can find you.</p>}
        <Map label="Choose your location" onPick={pin} center={config && { lat: config.shopLat, lng: config.shopLng }}
          markers={placed ? [{ id: 1, kind: 'place', lat: form.lat, lng: form.lng, label: 'Your address' }] : []} />
      </div>
      <div><button className="btn primary" disabled={act.busy}>Save address</button></div>
    </form>
  );
}
