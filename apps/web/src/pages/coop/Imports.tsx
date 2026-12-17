import { useState } from 'react';
import { api, download } from '../../api';
import { useOnline } from '../../hooks';
import { tr } from '../../i18n';
import { syncNow } from '../../sync';
import type { Issue } from '@chacra/shared';

interface Rec { row: number; farmer: Record<string, string | undefined>; plot: { code?: string; declared_area_ha?: number | null; geometry?: { type: string } | null; geom_source: string }; issues: Issue[]; warnings: string[] }

const toB64 = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });

export function Imports() {
  const online = useOnline();
  const [profile, setProfile] = useState('auto');
  const [prev, setPrev] = useState<{ count: number; withErrors: number; records: Rec[] } | null>(null);
  const [skip, setSkip] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  if (!online) return <p className="muted">{tr('online_only')}</p>;
  const onFile = async (f: File) => {
    setBusy(true); setResult(null);
    try { setPrev(await api('/imports/preview', { method: 'POST', json: { filename: f.name, contentBase64: await toB64(f), profile } })); }
    catch (e) { setResult(JSON.stringify((e as { body?: unknown }).body)); }
    setBusy(false);
  };
  const commit = async () => {
    setBusy(true);
    try { const r = await api('/imports/commit', { method: 'POST', json: { records: prev!.records, skipErrors: skip } }); setResult(JSON.stringify(r)); setPrev(null); void syncNow(); }
    catch (e) { setResult(JSON.stringify((e as { body?: unknown }).body)); }
    setBusy(false);
  };
  return (
    <div>
      <p>Formatos: Excel/CSV (plantilla), KoboToolbox/ODK (CSV/XLSX), GeoJSON, KML, Shapefile (.zip), exportación Dimitra (CSV/XLSX/GeoJSON), padrón PPA.</p>
      <button className="link" onClick={() => void download('/imports/template.csv', 'plantilla_parcelas.csv')}>⬇ {tr('template')}</button>
      <div className="row">
        <select value={profile} onChange={(e) => setProfile(e.target.value)}>{['auto', 'template', 'kobo', 'dimitra', 'ppa', 'geo'].map((p) => <option key={p}>{p}</option>)}</select>
        <input type="file" accept=".csv,.xlsx,.geojson,.json,.kml,.zip" onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} disabled={busy} data-testid="import-file" />
      </div>
      {prev && (
        <div>
          <p><b>{prev.count}</b> registros · <span className="err">{prev.withErrors} con errores</span></p>
          <table><thead><tr><th>#</th><th>{tr('farmer')}</th><th>{tr('plot')}</th><th>ha</th><th>Geo</th><th>{tr('issues')}</th></tr></thead>
            <tbody>{prev.records.map((r) => (
              <tr key={r.row} className={r.issues.some((i) => i.severity === 'error') ? 'bad' : ''}>
                <td>{r.row}</td><td>{r.farmer.code} {r.farmer.first_name} {r.farmer.last_name}</td><td>{r.plot.code}</td><td>{r.plot.declared_area_ha ?? ''}</td><td>{r.plot.geometry?.type ?? '—'}</td>
                <td>{r.issues.map((i, n) => <div key={n} className={i.severity}>{tr(i.messageKey, i.params)}</div>)}{r.warnings.map((w, n) => <div key={'w' + n} className="muted">{w}</div>)}</td>
              </tr>))}</tbody></table>
          <label className="check"><input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} /> Omitir registros con errores</label>
          <button onClick={() => void commit()} disabled={busy}>{tr('import')}</button>
        </div>
      )}
      {result && <pre className="box">{result}</pre>}
    </div>
  );
}
