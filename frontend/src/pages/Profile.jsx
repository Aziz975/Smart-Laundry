import { useState } from 'react';
import { ErrorNote, Field, useAction } from '../components/ui.jsx';
import { changePassword, put } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';

export default function Profile() {
  const { user, setUser, toast } = useSession();
  const [form, setForm] = useState({ name: user.name, phone: user.phone });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const save = useAction();
  const change = useAction();
  const saveProfile = async (e) => {
    e.preventDefault();
    const saved = await save.run(() => put('/client/profile', form));
    if (saved) { setUser(saved); toast('Profile saved'); }
  };
  const savePassword = async (e) => {
    e.preventDefault();
    if (await change.run(() => changePassword(pw))) {
      setPw({ currentPassword: '', newPassword: '' });
      toast('Password changed. Other devices are signed out.');
    }
  };
  return (
    <div className="page narrow">
      <h1>Profile</h1>
      <form className="card stack" onSubmit={saveProfile} noValidate>
        <h2>Your details</h2>
        <ErrorNote error={save.error && !Object.keys(save.fields).length ? save.error : null} />
        <Field label="Email" hint="Contact the laundry to change your email"><input value={user.email} disabled /></Field>
        <Field label="Full name" error={save.fields.name}><input autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Phone" error={save.fields.phone}><input type="tel" autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
        <div><button className="btn primary" disabled={save.busy}>Save details</button></div>
      </form>
      <form className="card stack" onSubmit={savePassword} noValidate>
        <h2>Change password</h2>
        <ErrorNote error={change.error && !Object.keys(change.fields).length ? change.error : null} />
        <Field label="Current password" error={change.fields.currentPassword}><input type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} /></Field>
        <Field label="New password" error={change.fields.newPassword} hint="At least 8 characters"><input type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></Field>
        <div><button className="btn primary" disabled={change.busy}>Change password</button></div>
      </form>
    </div>
  );
}
