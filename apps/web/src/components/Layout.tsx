import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LOCALES, type Locale } from '@chacra/shared';
import { currentSession, hasRole, setSession } from '../api';
import { getLocale, setLocale, tr } from '../i18n';
import { state, subscribe, syncNow, type SyncState } from '../sync';
import { db } from '../db';
import { useLive } from '../hooks';

export function Layout({ onLogout }: { onLogout: () => void }) {
  const [s, setS] = useState<SyncState | null>(null);
  const nav = useNavigate();
  // Warteschlange reaktiv aus IndexedDB (sofort nach jeder lokalen Änderung)
  const pending = useLive(() => db.outbox.where('status').equals('pending').count(), [], 0);
  useEffect(() => { void state().then(setS); const u = subscribe(setS); const i = setInterval(() => void state().then(setS), 5000); return () => { u(); clearInterval(i); }; }, []);
  const sess = currentSession()!;
  const org = sess.memberships.find((m) => m.orgId === sess.orgId);
  const field = hasRole('technician', 'coop_admin', 'platform_admin', 'farmer');
  const coop = hasRole('technician', 'coop_admin', 'platform_admin', 'auditor');
  const trade = hasRole('exporter', 'importer', 'coop_admin', 'platform_admin', 'auditor', 'technician');
  const logout = async () => {
    const pending = await db.outbox.count();
    if (pending && !confirm(`${pending} ${tr('pending')}. ${tr('logout')}?`)) return;
    await setSession(null);
    await db.delete(); // Gerät leeren (Datenschutz bei geteilten Geräten)
    onLogout(); nav('/'); location.reload();
  };
  const orgs = [...new Map(sess.memberships.map((m) => [m.orgId, m])).values()];
  return (
    <div className="shell">
      <header>
        <b>🌱 {tr('app')}</b>
        {orgs.length > 1 ? (
          <select value={sess.orgId} onChange={async (e) => { await setSession({ ...sess, orgId: e.target.value }); location.reload(); }}>
            {orgs.map((o) => <option key={o.orgId} value={o.orgId}>{o.orgName}</option>)}
          </select>
        ) : <span className="org">{org?.orgName}</span>}
        <select aria-label={tr('language')} value={getLocale()} onChange={(e) => setLocale(e.target.value as Locale)}>
          {LOCALES.map((l) => <option key={l} value={l}>{l.toUpperCase()}</option>)}
        </select>
        <button className="link" onClick={logout}>{tr('logout')}</button>
      </header>
      <div className={`syncbar ${s?.online ? 'on' : 'off'}`} data-testid="syncbar">
        <span>{s?.online ? '● ' + tr('online') : '○ ' + tr('offline')}</span>
        <span data-testid="pending-count">{pending} {tr('pending')}</span>
        {s?.files ? <span>{s.files} {tr('files_pending')}</span> : null}
        <span>{tr('last_sync')}: {s?.lastSync ? new Date(s.lastSync).toLocaleTimeString() : tr('never')}</span>
        <button disabled={!s?.online || s?.running} onClick={() => void syncNow()}>{s?.running ? '…' : '⟳'} {tr('sync_now')}</button>
        {s?.lastError ? <span className="err" title={s.lastError}>⚠</span> : null}
      </div>
      <nav>
        <NavLink to="/" end>{tr('home')}</NavLink>
        {field && <NavLink to="/farmers">{tr('farmers')}</NavLink>}
        {field && <NavLink to="/plots">{tr('plots')}</NavLink>}
        {field && <NavLink to="/maps">{tr('maps')}</NavLink>}
        {coop && <NavLink to="/checks">{tr('checks')}</NavLink>}
        {coop && <NavLink to="/legality">{tr('legality')}</NavLink>}
        {trade && <NavLink to="/lots">{tr('lots')}</NavLink>}
        {hasRole('importer', 'exporter', 'coop_admin', 'platform_admin', 'auditor') && <NavLink to="/dds">DDS</NavLink>}
        {hasRole('technician', 'coop_admin', 'platform_admin') && <NavLink to="/imports">{tr('imports')}</NavLink>}
        {field && <NavLink to="/farm">{tr('farm')}</NavLink>}
        {hasRole('coop_admin', 'platform_admin', 'auditor') && <NavLink to="/admin">{tr('admin')}</NavLink>}
        <NavLink to="/sync">{tr('sync')}</NavLink>
      </nav>
      <main><Outlet /></main>
    </div>
  );
}
