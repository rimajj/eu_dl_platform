import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, hasRole } from '../../api';
import { useApi, useOnline } from '../../hooks';
import { tr } from '../../i18n';
import { Badge } from '../../components/Issues';

interface D { id: string; lot_id: string; lot_code: string; activity_type: string; status: string; environment: string; reference_number: string | null; verification_number: string | null; submitted_at: string | null; error: string | null; risk: string }
interface Ref { id: string; direction: string; reference_number: string; verification_number: string | null; counterparty_name: string | null; created_at: string }

export function Dds() {
  const online = useOnline();
  const [params, setParams] = useSearchParams();
  const list = useApi<D[]>(online ? '/dds' : null);
  const refs = useApi<Ref[]>(online ? '/dds-references' : null);
  const echo = useApi<{ mode: string }>(online ? '/traces/echo' : null);
  const [msg, setMsg] = useState<string | null>(null);
  const [fwd, setFwd] = useState('');
  const [rec, setRec] = useState({ referenceNumber: '', verificationNumber: '', counterpartyName: '' });
  if (!online) return <p className="muted">{tr('online_only')}</p>;
  const act = async (path: string, body: unknown = {}) => {
    setMsg(null);
    try { const r = await api(path, { method: 'POST', json: body }); setMsg(JSON.stringify(r)); void list.reload(); void refs.reload(); }
    catch (e) { const b = (e as { body?: { error?: string; message?: unknown } }).body; setMsg(`${b?.error}: ${JSON.stringify(b?.message ?? '')}`); }
  };
  const sel = params.get('id');
  return (
    <div>
      <p className="muted">TRACES: <b>{echo.data?.mode ?? '…'}</b> {echo.data?.mode === 'mock' && '(simulación: los números no son oficiales)'}</p>
      <table data-testid="dds"><thead><tr><th>Lote</th><th>Tipo</th><th>Riesgo</th><th>{tr('status')}</th><th>{tr('reference')}</th><th>{tr('verification')}</th><th></th></tr></thead>
        <tbody>{list.data?.map((d) => (
          <tr key={d.id} className={sel === d.id ? 'sel' : ''} onClick={() => setParams({ id: d.id })}>
            <td><Link to={`/lots/${d.lot_id}`}>{d.lot_code}</Link></td><td>{d.activity_type}</td><td><Badge kind={d.risk === 'negligible' ? 'green' : 'red'}>{d.risk}</Badge></td>
            <td><Badge kind={d.status === 'AVAILABLE' ? 'green' : d.status === 'error' || d.status === 'REJECTED' ? 'red' : 'yellow'}>{d.status}</Badge></td>
            <td><code data-testid="ref">{d.reference_number ?? ''}</code></td><td><code>{d.verification_number ?? ''}</code></td>
            <td>
              {d.status === 'draft' || d.status === 'error' ? hasRole('importer', 'coop_admin', 'platform_admin') && <button onClick={() => void act(`/dds/${d.id}/submit`)}>{tr('submit')}</button> : null}
              {['SUBMITTED', 'AVAILABLE'].includes(d.status) && <button onClick={() => void act(`/dds/${d.id}/refresh`)}>⟳</button>}
              {d.status === 'AVAILABLE' && hasRole('importer', 'coop_admin', 'platform_admin') && <button className="link" onClick={() => confirm('Retirar DDS?') && void act(`/dds/${d.id}/withdraw`)}>Retirar</button>}
            </td>
          </tr>
        ))}</tbody></table>
      {msg && <pre className="box">{msg}</pre>}
      {sel && list.data?.find((d) => d.id === sel)?.reference_number && (
        <div className="box"><h4>Transmitir referencia al comprador</h4>
          <input placeholder="Nombre del comprador" value={fwd} onChange={(e) => setFwd(e.target.value)} />
          <button onClick={() => void act(`/dds/${sel}/forward`, { counterpartyName: fwd })} disabled={!fwd}>OK</button></div>
      )}
      <h3>Referencias (recibidas / transmitidas)</h3>
      <ul className="list">{refs.data?.map((r) => <li key={r.id}>{r.direction} · <code>{r.reference_number}</code> / <code>{r.verification_number}</code> · {r.counterparty_name} · {new Date(r.created_at).toLocaleDateString()}</li>)}</ul>
      <div className="box"><h4>Registrar referencia recibida de un proveedor</h4>
        <div className="row"><input placeholder={tr('reference')} value={rec.referenceNumber} onChange={(e) => setRec({ ...rec, referenceNumber: e.target.value })} />
          <input placeholder={tr('verification')} value={rec.verificationNumber} onChange={(e) => setRec({ ...rec, verificationNumber: e.target.value })} />
          <input placeholder="Proveedor" value={rec.counterpartyName} onChange={(e) => setRec({ ...rec, counterpartyName: e.target.value })} />
          <button onClick={() => void act('/dds-references', rec)} disabled={!rec.referenceNumber || !rec.counterpartyName}>{tr('add')}</button></div></div>
    </div>
  );
}
