import { useState } from 'react';
import { login, otpRequest, otpVerify } from '../api';
import { tr } from '../i18n';
import { isNative } from '../gps';
import { API_BASE } from '../api';

export function Login({ onLogin }: { onLogin: () => void }) {
  const [mode, setMode] = useState<'pw' | 'otp'>('pw');
  const [user, setUser] = useState('');
  const [pw, setPw] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e) { setErr(navigator.onLine ? ((e as { body?: { error?: string } }).body?.error ?? (e as Error).message) : tr('online_only')); } finally { setBusy(false); }
  };
  return (
    <div className="login">
      <h1>🌱 {tr('app')}</h1>
      <p className="muted">EUDR · Perú · café y cacao</p>
      {mode === 'pw' ? (
        <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await login(user, pw); onLogin(); }); }}>
          <label>{tr('email_or_phone')}<input name="login" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" required /></label>
          <label>{tr('password')}<input name="password" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" required /></label>
          <button type="submit" disabled={busy}>{tr('login')}</button>
        </form>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void run(async () => { if (!sent) { await otpRequest(user); setSent(true); } else { await otpVerify(user, code); onLogin(); } }); }}>
          <label>{tr('phone')}<input value={user} onChange={(e) => setUser(e.target.value)} inputMode="tel" placeholder="9xx xxx xxx" required /></label>
          {sent && <label>{tr('code')}<input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" required /></label>}
          <button type="submit" disabled={busy}>{sent ? tr('login') : tr('send_code')}</button>
        </form>
      )}
      <button className="link" onClick={() => { setMode(mode === 'pw' ? 'otp' : 'pw'); setSent(false); }}>{mode === 'pw' ? tr('otp_login') : tr('password')}</button>
      {err && <p className="err">{err}</p>}
      {(isNative() || !API_BASE && location.protocol === 'capacitor:') && (
        <label>Servidor de la cooperativa
          <input defaultValue={API_BASE} placeholder="https://eudr.ejemplo.org" onBlur={(e) => { localStorage.setItem('server', e.target.value.trim()); location.reload(); }} />
        </label>
      )}
    </div>
  );
}
