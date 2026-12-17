import { useState } from 'react';
import { api, download, hasRole } from '../../api';
import { useApi, useOnline } from '../../hooks';
import { tr } from '../../i18n';

export function Admin() {
  const online = useOnline();
  const audit = useApi<{ id: number; ts: string; table_name: string; row_id: string; op: string; actor: string | null; hash: string }[]>(online ? '/audit?limit=100' : null);
  const users = useApi<{ id: string; display_name: string; email: string | null; phone: string | null; roles: string[]; disabled: boolean }[]>(online && hasRole('coop_admin', 'platform_admin') ? '/users' : null);
  const [verify, setVerify] = useState<string | null>(null);
  const [nu, setNu] = useState({ displayName: '', email: '', phone: '', role: 'technician', password: '' });
  if (!online) return <p className="muted">{tr('online_only')}</p>;
  return (
    <div>
      <div className="row">
        <button onClick={async () => { const r = await api<{ entries: number; intact: boolean; firstBrokenId: number | null }>('/audit/verify'); setVerify(r.intact ? `✓ ${r.entries} entradas íntegras` : `⛔ cadena rota en ${r.firstBrokenId}`); }}>{tr('verify_chain')}</button>
        <button onClick={() => void download('/export/full', `export-${new Date().toISOString().slice(0, 10)}.ndjson`)}>⬇ {tr('export_all')}</button>
      </div>
      {verify && <p data-testid="verify">{verify}</p>}
      {users.data && (
        <>
          <h3>Usuarios</h3>
          <table><tbody>{users.data.map((u) => <tr key={u.id} className={u.disabled ? 'muted' : ''}><td>{u.display_name}</td><td>{u.email ?? u.phone}</td><td>{u.roles?.join(', ')}</td>
            <td>{!u.disabled && <button className="link" onClick={async () => { if (confirm('Desactivar?')) { await api(`/users/${u.id}/disable`, { method: 'POST' }); void users.reload(); } }}>Desactivar</button>}</td></tr>)}</tbody></table>
          <div className="box row">
            <input placeholder="Nombre" value={nu.displayName} onChange={(e) => setNu({ ...nu, displayName: e.target.value })} />
            <input placeholder="Correo" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} />
            <input placeholder={tr('phone')} value={nu.phone} onChange={(e) => setNu({ ...nu, phone: e.target.value })} />
            <select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}>{['technician', 'coop_admin', 'auditor', 'farmer'].map((r) => <option key={r}>{r}</option>)}</select>
            <input type="password" placeholder={tr('password')} value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} />
            <button onClick={async () => { try { await api('/users', { method: 'POST', json: { displayName: nu.displayName, email: nu.email || undefined, phone: nu.phone || undefined, role: nu.role, password: nu.password || undefined } }); void users.reload(); } catch (e) { alert(JSON.stringify((e as { body?: unknown }).body)); } }}>{tr('add')}</button>
          </div>
        </>
      )}
      <h3>{tr('audit')}</h3>
      <table><tbody>{audit.data?.map((a) => <tr key={a.id}><td>{new Date(a.ts).toLocaleString()}</td><td>{a.table_name}</td><td>{a.op}</td><td>{a.actor ?? 'sistema'}</td><td><code>{a.hash.slice(0, 10)}</code></td></tr>)}</tbody></table>
    </div>
  );
}
