import { useMemo, useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import type { FeatureCollection } from 'geojson';
import { api, download, hasRole } from '../../api';
import { useApi, useOnline } from '../../hooks';
import { getLocale, tr } from '../../i18n';
import { MapView, STATUS_COLOR } from '../../components/MapView';
import { Badge } from '../../components/Issues';

interface Bundle {
  lot: { id: string; code: string; product: string; hs_code: string; description: string; weight_kg: number; input_kg: number; synthetic?: boolean };
  plots: { id: string; plotCode: string; farmer: string; areaHa: number; deforestation: string; legality: string; ruleErrors: number }[];
  geojson: FeatureCollection; geojsonErrors: string[];
  risk: { conclusion: string; criteria: { code: string; title: string; finding: string; risk: string }[]; blockingPlots: string[]; mitigation: string[] };
  consentMissing: { farmerId: string; farmer: string }[];
  dds: { id: string; status: string; reference_number: string | null; verification_number: string | null }[];
  tree: { depth: number; source_kind: string; source_id: string; target_kind: string; kg_used: number }[];
  access: string;
}

export function LotDetail() {
  const { id } = useParams();
  const online = useOnline();
  const nav = useNavigate();
  const b = useApi<Bundle>(online ? `/lots/${id}` : null);
  const orgs = useApi<{ id: string; type: string; name: string }[]>(online && hasRole('coop_admin', 'exporter', 'platform_admin') ? '/organizations' : null);
  const shares = useApi<{ id: string; lot_id: string; to_org: string | null; scope: string; public_token: string | null; revoked_at: string | null; purpose: string }[]>(online ? '/shares' : null);
  const [share, setShare] = useState({ toOrgId: '', purpose: 'Diligencia debida EUDR del lote', includeProducerNames: false, public: false });
  const [msg, setMsg] = useState<string | null>(null);
  const fc = useMemo<FeatureCollection>(() => {
    if (!b.data) return { type: 'FeatureCollection', features: [] };
    return { ...b.data.geojson, features: b.data.geojson.features.map((f, i) => ({ ...f, properties: { ...f.properties, color: STATUS_COLOR[b.data!.plots[i]?.deforestation ?? 'pending'] } })) };
  }, [b.data]);
  if (!online) return <p className="muted">{tr('online_only')}</p>;
  if (!b.data) return <p>{b.error ?? tr('loading')}</p>;
  const d = b.data;
  const lang = getLocale() === 'qu' ? 'es' : getLocale();
  const doShare = async () => {
    setMsg(null);
    try {
      const r = await api<{ publicToken: string | null }>(`/lots/${id}/share`, { method: 'POST', json: { ...share, toOrgId: share.public ? undefined : share.toOrgId } });
      setMsg(r.publicToken ? `${location.origin}/p/${r.publicToken}` : 'OK'); void shares.reload();
    } catch (e) { const body = (e as { body?: { error?: string; message?: unknown } }).body; setMsg(`${body?.error}: ${JSON.stringify(body?.message ?? '')}`); }
  };
  const draft = async () => {
    try { const r = await api<{ id: string }>('/dds', { method: 'POST', json: { lotId: id, activityType: hasRole('exporter') ? 'EXPORT' : 'IMPORT' } }); nav(`/dds?id=${r.id}`); }
    catch (e) { setMsg((e as { body?: { error?: string } }).body?.error ?? 'error'); }
  };
  return (
    <div>
      <h2>{d.lot.code} {d.lot.synthetic ? <Badge kind="grey">{tr('synthetic')}</Badge> : null}</h2>
      <p>{d.lot.description} · HS {d.lot.hs_code} · {Number(d.lot.weight_kg).toLocaleString()} kg · {d.plots.length} {tr('plots')}</p>
      <MapView data={fc} height="35vh" />
      <div className="row">
        <button onClick={() => void download(`/lots/${id}/geojson`, `${d.lot.code}.geojson`)}>⬇ {tr('download_geojson')}</button>
        <button onClick={() => void download(`/lots/${id}/risk.pdf?lang=${lang}`, `${d.lot.code}-riesgo.pdf`)}>⬇ {tr('risk_pdf')}</button>
        <button onClick={() => void download(`/lots/${id}/risk`, `${d.lot.code}-riesgo.json`)}>⬇ JSON</button>
        {hasRole('importer', 'exporter', 'coop_admin', 'platform_admin') && <button onClick={() => void draft()}>{tr('dds_draft')}</button>}
      </div>
      {d.geojsonErrors.length > 0 && <ul className="issues">{d.geojsonErrors.map((e, i) => <li key={i} className="error">{e}</li>)}</ul>}
      <h3>Art. 10 / 11 · <Badge kind={d.risk.conclusion === 'negligible' ? 'green' : 'red'}>{d.risk.conclusion}</Badge></h3>
      <table><tbody>{d.risk.criteria.map((c) => <tr key={c.code}><td>{c.code}</td><td>{c.title}</td><td>{c.finding}</td><td><Badge kind={c.risk === 'negligible' || c.risk === 'low' ? 'green' : c.risk === 'medium' ? 'yellow' : 'red'}>{c.risk}</Badge></td></tr>)}</tbody></table>
      {d.risk.mitigation.length > 0 && <><h4>Art. 11</h4><ul>{d.risk.mitigation.map((m, i) => <li key={i}>{m}</li>)}</ul></>}
      {d.consentMissing.length > 0 && <p className="err">Falta consentimiento: {d.consentMissing.map((c) => c.farmer).join(', ')}</p>}
      <h3>{tr('plots')}</h3>
      <table><thead><tr><th>{tr('plot')}</th><th>{tr('farmer')}</th><th>ha</th><th>{tr('checks')}</th><th>{tr('legality')}</th></tr></thead>
        <tbody>{d.plots.map((p) => <tr key={p.id}><td>{d.access === 'owner' ? <Link to={`/plots/${p.id}`}>{p.plotCode}</Link> : p.plotCode}</td><td>{p.farmer}</td><td>{Number(p.areaHa).toFixed(2)}</td><td><Badge kind={p.deforestation}>{tr('status.' + p.deforestation)}</Badge></td><td><Badge kind={p.legality}>●</Badge></td></tr>)}</tbody></table>
      <h3>Trazabilidad</h3>
      <ul className="list">{d.tree.map((t, i) => <li key={i} style={{ paddingLeft: t.depth * 12 }}>{t.source_kind} → {t.target_kind} · {Number(t.kg_used).toFixed(1)} kg</li>)}</ul>
      <h3>DDS</h3>
      <ul className="list">{d.dds.map((x) => <li key={x.id}><Link to={`/dds?id=${x.id}`}>{x.status}</Link> {x.reference_number && <code>{x.reference_number} / {x.verification_number}</code>}</li>)}</ul>
      {d.access === 'owner' && hasRole('coop_admin', 'exporter', 'platform_admin') && (
        <div className="box">
          <h4>{tr('share')}</h4>
          <label className="check"><input type="checkbox" checked={share.public} onChange={(e) => setShare({ ...share, public: e.target.checked })} /> Página pública para compradores (anónima)</label>
          {!share.public && <label>Para<select value={share.toOrgId} onChange={(e) => setShare({ ...share, toOrgId: e.target.value })}><option value="">—</option>{orgs.data?.filter((o) => o.type !== 'cooperative').map((o) => <option key={o.id} value={o.id}>{o.name} ({o.type})</option>)}</select></label>}
          <label>Finalidad<input value={share.purpose} onChange={(e) => setShare({ ...share, purpose: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={share.includeProducerNames} onChange={(e) => setShare({ ...share, includeProducerNames: e.target.checked })} /> Incluir nombres de productores (requiere consentimiento "share_importer")</label>
          <button onClick={() => void doShare()} disabled={!share.public && !share.toOrgId}>{tr('share')}</button>
          {msg && <p data-testid="share-msg">{msg}</p>}
          <ul className="list">{shares.data?.filter((s) => s.lot_id === id).map((s) => <li key={s.id} className={s.revoked_at ? 'muted' : ''}>{s.to_org ?? 'público'} · {s.purpose} {s.public_token && <code>/p/{s.public_token}</code>}
            {!s.revoked_at && <button className="link" onClick={async () => { await api(`/shares/${s.id}/revoke`, { method: 'POST' }); void shares.reload(); }}>{tr('revoke')}</button>}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
