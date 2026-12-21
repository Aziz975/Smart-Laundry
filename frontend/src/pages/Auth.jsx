import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorNote, Field, useAction } from '../components/ui.jsx';
import { useSession } from '../lib/session.jsx';

function Frame({ children }) {
  return (
    <div className="auth">
      <aside>
        <div className="brand"><img src="/icon.svg" alt="" />Smart Laundry</div>
        <div>
          <h1>Laundry collected, cleaned and brought back.</h1>
          <p>Book a pickup, watch your rider on the map, and see every step until your clothes are home.</p>
        </div>
      </aside>
      <main>{children}</main>
    </div>
  );
}

function useForm(initial) {
  const [form, setForm] = useState(initial);
  return [form, (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) })];
}

export function Login() {
  const { login } = useSession();
  const navigate = useNavigate();
  const [form, bind] = useForm({ email: '', password: '' });
  const act = useAction();
  const submit = async (e) => {
    e.preventDefault();
    await act.run(async () => { await login(form); navigate('/', { replace: true }); });
  };
  return (
    <Frame>
      <form className="stack" onSubmit={submit} noValidate>
        <h1>Sign in</h1>
        {act.error && !Object.keys(act.fields).length && <ErrorNote error={act.error} />}
        <Field label="Email" error={act.fields.email}><input type="email" autoComplete="username" {...bind('email')} /></Field>
        <Field label="Password" error={act.fields.password}><input type="password" autoComplete="current-password" {...bind('password')} /></Field>
        <button className="btn primary wide" disabled={act.busy}>{act.busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="muted">New customer? <Link to="/register">Create an account</Link></p>
      </form>
    </Frame>
  );
}

export function Register() {
  const { register } = useSession();
  const navigate = useNavigate();
  const [form, bind] = useForm({ name: '', email: '', phone: '', password: '' });
  const act = useAction();
  const submit = async (e) => {
    e.preventDefault();
    await act.run(async () => { await register(form); navigate('/new', { replace: true }); });
  };
  return (
    <Frame>
      <form className="stack" onSubmit={submit} noValidate>
        <h1>Create your account</h1>
        {act.error && !Object.keys(act.fields).length && <ErrorNote error={act.error} />}
        <Field label="Full name" error={act.fields.name}><input autoComplete="name" {...bind('name')} /></Field>
        <Field label="Email" error={act.fields.email}><input type="email" autoComplete="email" {...bind('email')} /></Field>
        <Field label="Phone" error={act.fields.phone} hint="Your rider calls this number if needed"><input type="tel" autoComplete="tel" {...bind('phone')} /></Field>
        <Field label="Password" error={act.fields.password} hint="At least 8 characters"><input type="password" autoComplete="new-password" {...bind('password')} /></Field>
        <button className="btn primary wide" disabled={act.busy}>{act.busy ? 'Creating account…' : 'Create account'}</button>
        <p className="muted">Already have an account? <Link to="/login">Sign in</Link></p>
      </form>
    </Frame>
  );
}
