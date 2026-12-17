import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, hasRole } from '../../api';
import { useApi, useOnline } from '../../hooks';
import { tr } from '../../i18n';
import { Badge } from '../../components/Issues';

interface Lot { id: string; code: string; product: string; hs_code: string; weight_kg: number; plots: number; status: string; access: string; from_org?: string; dds_status?: string; created_at: string }
interface Unit { id: string; farmer?: string; product?: string; output_product?: string; kind?: string; received_at?: string; started_at?: string; available_kg: number; weight_kg?: number; receipt_no?: string }

export function Lots() {
  const online = useOnline();
  const lots = useApi<Lot[]>(online ? '/lots' : null);
  const [creating, setCreating] = useState(false);
  if (!online) return <p className="muted">{tr('online_only')}</p>;
  return (
    <div>
      {hasRole('coop_admin', 'technician', 'platform_admin') && <div className="row"><button onClick={() => setCreating(!creating)}>＋ {tr('new_lot')} / {tr('process')}</button></div>}
      {creating && <NewLot onDone={() => { setCreating(false); void lots.reload(); }} />}
      <table data-testid="lots"><thead><tr><th>Lote</th><th>Producto</th><th>kg</th><th>{tr('plots')}</th><th>DDS</th><th></th></tr></thead>
        <tbody>{lots.data?.map((l) => <tr key={l.id}><td><Link to={`/lots/${l.id}`}>{l.code}</Link></td><td>{l.product} ({l.hs_code})</td><td>{Number(l.weight_kg).toLocaleString()}</td><td>{l.plots}</td><td>{l.dds_status ? <Badge kind={l.dds_status === 'AVAILABLE' ? 'green' : 'yellow'}>{l.dds_status}</Badge> : '—'}</td><td>{l.access === 'shared' ? <small>{l.from_org}</small> : ''}</td></tr>)}</tbody></table>
    </div>
  );
}

/** Rückverfolgung: Annahme → Verarbeitung → Exportlos. Nur Mengen aus bekannten Parzellen, keine Massenbilanz. */
function NewLot({ onDone }: { onDone: () => void }) {
  const rec = useApi<Unit[]>('/receptions');
  const steps = useApi<Unit[]>('/process-steps');
  const [sel, setSel] = useState<Record<string, { kind: 'reception' | 'process'; kg: number }>>({});
  const [target, setTarget] = useState<'lot' | 'process'>('process');
  const [f, setF] = useState({ code: `LOT-${new Date().getFullYear()}-`, product: 'green_coffee', hsCode: '090111', description: 'Café verde arábica sin tostar, sin descafeinar', weightKg: '', kind: 'hulling', outputProduct: 'green_coffee' });
  const [err, setErr] = useState<string | null>(null);
  const nav = useNavigate();
  const units = [...(rec.data ?? []).map((u) => ({ ...u, k: 'reception' as const, label: `${u.receipt_no ?? ''} ${u.farmer} · ${u.product}` })), ...(steps.data ?? []).map((u) => ({ ...u, k: 'process' as const, label: `${u.kind} → ${u.output_product}` }))].filter((u) => Number(u.available_kg) > 0);
  const total = Object.values(sel).reduce((s, x) => s + x.kg, 0);
  const submit = async () => {
    setErr(null);
    const inputs = Object.entries(sel).map(([id, x]) => ({ id, kind: x.kind, kg: x.kg }));
    try {
      if (target === 'process') {
        const r = await api<{ id: string; warning: string | null }>('/process-steps', { method: 'POST', json: { kind: f.kind, inputs, outputKg: Number(f.weightKg), outputProduct: f.outputProduct } });
        if (r.warning) alert(r.warning);
        setSel({}); void steps.reload(); void rec.reload();
      } else {
        const r = await api<{ id: string }>('/lots', { method: 'POST', json: { code: f.code, product: f.product, hsCode: f.hsCode, description: f.description, inputs, weightKg: Number(f.weightKg) } });
        onDone(); nav(`/lots/${r.id}`);
      }
    } catch (e) { const b = (e as { body?: { error?: string; message?: string } }).body; setErr(`${b?.error ?? ''} ${b?.message ?? ''}`); }
  };
  return (
    <div className="box">
      <div className="tabs"><button className={target === 'process' ? 'active' : ''} onClick={() => setTarget('process')}>{tr('process')}</button><button className={target === 'lot' ? 'active' : ''} onClick={() => setTarget('lot')}>{tr('new_lot')}</button></div>
      <table><tbody>{units.map((u) => (
        <tr key={u.id}><td><input type="checkbox" checked={Boolean(sel[u.id])} onChange={(e) => { const n = { ...sel }; if (e.target.checked) n[u.id] = { kind: u.k, kg: Number(u.available_kg) }; else delete n[u.id]; setSel(n); }} /></td>
          <td>{u.label}</td><td>{Number(u.available_kg).toFixed(1)} kg</td>
          <td>{sel[u.id] && <input type="number" value={sel[u.id].kg} max={Number(u.available_kg)} onChange={(e) => setSel({ ...sel, [u.id]: { ...sel[u.id], kg: Number(e.target.value) } })} style={{ width: '6em' }} />}</td></tr>
      ))}</tbody></table>
      <p>Entrada: <b>{total.toFixed(1)} kg</b></p>
      {target === 'process' ? (
        <div className="row">
          <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{['fermentation', 'drying', 'beneficio', 'hulling', 'sorting', 'blending'].map((k) => <option key={k}>{k}</option>)}</select>
          <select value={f.outputProduct} onChange={(e) => setF({ ...f, outputProduct: e.target.value })}>{['parchment', 'green_coffee', 'cocoa_dry', 'cherry'].map((k) => <option key={k}>{k}</option>)}</select>
        </div>
      ) : (
        <div>
          <label>Código<input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
          <label>HS<select value={f.hsCode} onChange={(e) => setF({ ...f, hsCode: e.target.value, product: e.target.value.startsWith('1801') ? 'cocoa_beans' : 'green_coffee' })}><option value="090111">0901 11 café sin tostar</option><option value="090112">0901 12 café sin tostar descafeinado</option><option value="180100">1801 00 cacao en grano</option></select></label>
          <label>Descripción<input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        </div>
      )}
      <label>Salida (kg)<input type="number" value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} /></label>
      <button onClick={() => void submit()} disabled={!total || !f.weightKg}>{tr('save')}</button>
      {err && <p className="err">{err}</p>}
      <small className="muted">Solo se aceptan cantidades con origen conocido. Si falta origen o se excede lo disponible, el sistema rechaza el lote.</small>
    </div>
  );
}
