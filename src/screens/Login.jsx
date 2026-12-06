import { useState } from 'react';
import { api, ownKhata, setAuth } from '../lib/api.js';

// A thekedar's own khata needs his phone number and a 4 to 6 digit PIN.
export default function Login({ t, toast, onDone }) {
  const [isNew, setIsNew] = useState(false);
  const [f, setF] = useState({ name: '', phone: '', pin: '' });
  const [busy, setBusy] = useState(false);
  const digits = (v, n) => v.replace(/\D/g, '').slice(0, n);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = isNew ? { ...f, claimBook: ownKhata() } : { phone: f.phone, pin: f.pin };
      const r = await api('POST', isNew ? '/api/auth/signup' : '/api/auth/login', body);
      setAuth(r.token);
      onDone(r.account);
    } catch (er) { toast(t.login.errors[er.message] || er.message); }
    setBusy(false);
  };
  return (
    <form className="screen login" onSubmit={submit}>
      <h2>{isNew ? t.login.newTitle : t.login.title}</h2>
      <div className="card add-card">
        {isNew && <label>{t.login.name}<input required autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>}
        <label>{t.login.phone}<input required inputMode="numeric" autoComplete="tel" placeholder="98765 43210" value={f.phone} onChange={(e) => setF({ ...f, phone: digits(e.target.value, 10) })} /></label>
        <label>{t.login.pin}<input required type="password" inputMode="numeric" autoComplete={isNew ? 'new-password' : 'current-password'} placeholder="••••" value={f.pin} onChange={(e) => setF({ ...f, pin: digits(e.target.value, 6) })} /></label>
        <button className="btn primary big" disabled={busy || f.phone.length !== 10 || f.pin.length < 4}>{isNew ? t.login.create : t.login.enter}</button>
      </div>
      <button type="button" className="link" onClick={() => setIsNew(!isNew)}>{isNew ? t.login.haveOne : t.login.makeOne}</button>
      <p className="muted-text">{t.login.note}</p>
    </form>
  );
}
