import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { FeatureCollection } from 'geojson';
import { db, save, uuid } from '../db';
import { useApi, useLive, useOnline } from '../hooks';
import { download, hasRole } from '../api';
import { addFile } from '../sync';
import { getLocale, tr } from '../i18n';
import { plotIssues, farmerName } from '../local';
import { MapView, STATUS_COLOR } from '../components/MapView';
import { IssueList, Badge } from '../components/Issues';

interface ServerPlot { checks: { id: string; status: string; confidence: string; reasons: string[]; provider: string; method_version: string; created_at: string; datasets: Record<string, string> }[]; history: { version: number; created_at: string; source: string }[]; photos: { id: string; caption: string | null; lat: number | null; lon: number | null }[]; reviewCases: { id: string; state: string }[]; referenceAreas: { kind: string; name: string; overlap_m2: number }[] }
interface LegalItem { code: string; traffic: string; required: boolean }
interface PlotLegal { traffic: string; plot?: { plot: LegalItem[]; farmerTraffic: string }; farmer?: { traffic: string; items: { items?: LegalItem[] } | LegalItem[] }; documents: { id: string; requirement_code: string; expires_at: string | null; status: string }[] }

export function PlotDetail() {
  const { id } = useParams();
  const online = useOnline();
  const plot = useLive(() => db.plots.get(id!), [id], undefined);
  const farmer = useLive(async () => (plot ? db.farmers.get(plot.farmer_id as string) : undefined), [plot?.farmer_id], undefined);
  const localPhotos = useLive(async () => (await db.files.toArray()).filter((f) => f.link?.plotId === id && f.status !== 'done'), [id], []);
  const server = useApi<ServerPlot>(online && plot && !plot._local ? `/plots/${id}` : null, [plot?.version]);
  const legal = useApi<PlotLegal>(online && plot && !plot._local ? `/legal/plots/${id}` : null);
  const [harvest, setHarvest] = useState({ kg: '', season: String(new Date().getFullYear()) });
  const fc = useMemo<FeatureCollection>(() => ({ type: 'FeatureCollection', features: plot?.geometry ? [{ type: 'Feature', geometry: plot.geometry as never, properties: { color: STATUS_COLOR[server.data?.checks[0]?.status ?? 'pending'] } }] : [] }), [plot, server.data]);
  if (!plot) return <p>{tr('loading')}</p>;
  const issues = plotIssues(plot);
  const canWrite = hasRole('technician', 'coop_admin', 'platform_admin');

  const takePhoto = async (file: File) => {
    const pos = await new Promise<GeolocationPosition | null>((res) => navigator.geolocation.getCurrentPosition(res, () => res(null), { enableHighAccuracy: true, timeout: 15000 }));
    await addFile(file, 'photo', { lat: pos?.coords.latitude, lon: pos?.coords.longitude, accuracyM: pos?.coords.accuracy, link: { kind: 'plot_photo', plotId: id!, caption: null as unknown as string } });
  };
  const addHarvest = async () => {
    if (!harvest.kg) return;
    await save('harvests', uuid(), { plot_id: id, season: harvest.season, harvest_date: new Date().toISOString().slice(0, 10), product: plot.crop === 'cocoa' ? 'cocoa_wet' : 'cherry', kg: Number(harvest.kg) });
    setHarvest({ ...harvest, kg: '' });
  };
  const last = server.data?.checks[0];
  return (
    <div>
      <h2>{String(plot.code)} {plot.synthetic ? <Badge kind="grey">{tr('synthetic')}</Badge> : null} {plot._local ? <Badge kind="yellow">⏳</Badge> : null}</h2>
      <p><Link to={`/farmers/${plot.farmer_id}`}>{farmerName(farmer)}</Link> · {tr(String(plot.crop))} · {plot.measured_area_ha != null ? `${Number(plot.measured_area_ha).toFixed(2)} ha` : `${plot.declared_area_ha ?? '?'} ha (${tr('declared_area')})`}</p>
      <MapView data={fc} height="35vh" />
      {canWrite && <Link className="btn" to={`/plots/${id}/edit`}>✎ {tr('capture')}</Link>}
      {online && !plot._local && <button onClick={() => void download(`/plots/${id}/sheet.pdf?lang=${getLocale() === 'qu' ? 'es' : getLocale()}`, `${plot.code}.pdf`)}>PDF</button>}

      <h3>{tr('issues')}</h3>
      <IssueList issues={issues} />

      <h3>{tr('checks')}</h3>
      {!online ? <p className="muted">{tr('online_only')}</p> : last ? (
        <div className="box">
          <Badge kind={last.status}>{tr('status.' + last.status)}</Badge> <small>{new Date(last.created_at).toLocaleDateString()} · {last.provider} {last.method_version}</small>
          <ul>{(last.reasons ?? []).map((r, i) => <li key={i}>{r}</li>)}</ul>
          <small className="muted">{Object.entries(last.datasets ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ')}</small>
          {server.data!.reviewCases.filter((c) => c.state === 'open' || c.state === 'in_progress').map((c) => <p key={c.id}><Link to={`/checks?case=${c.id}`}>→ {tr('reviews')}</Link></p>)}
        </div>
      ) : <p className="muted">{tr('status.pending')}</p>}

      <h3>{tr('legality')}</h3>
      {legal.data ? (
        <div><p><Badge kind={legal.data.traffic}>{tr('traffic.' + legal.data.traffic)}</Badge> {tr('farmer')}: <Badge kind={legal.data.plot?.farmerTraffic ?? 'grey'}>●</Badge></p>
          <ul className="list">{(legal.data.plot?.plot ?? []).map((i) => <li key={i.code}><Badge kind={i.traffic}>●</Badge> {tr('legal.' + i.code)} {i.required ? '' : <small>(opcional)</small>}</li>)}</ul>
          {server.data?.referenceAreas.map((r, n) => <p key={n} className="err">⚠ {r.kind}: {r.name} ({r.overlap_m2} m²)</p>)}</div>
      ) : <p className="muted">{online ? tr('loading') : tr('online_only')}</p>}

      <h3>{tr('photos')}</h3>
      <div className="photos">
        {server.data?.photos.map((p) => <img key={p.id} src={`/api/files/${p.id}`} alt={p.caption ?? ''} loading="lazy" />)}
        {localPhotos.map((f) => <img key={f.id} src={URL.createObjectURL(f.blob)} alt="" className="pending" />)}
      </div>
      {canWrite && <label className="btn">📷 {tr('take_photo')}<input type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.target.files?.[0] && void takePhoto(e.target.files[0])} /></label>}

      <h3>{tr('harvests')}</h3>
      <div className="row">
        <input type="number" placeholder={tr('kg')} value={harvest.kg} onChange={(e) => setHarvest({ ...harvest, kg: e.target.value })} />
        <input value={harvest.season} onChange={(e) => setHarvest({ ...harvest, season: e.target.value })} style={{ width: '6em' }} />
        <button onClick={() => void addHarvest()}>{tr('add')}</button>
      </div>

      {server.data && <><h3>Versiones</h3><ul className="list">{server.data.history.map((h) => <li key={h.version}>v{h.version} · {new Date(h.created_at).toLocaleString()} · {h.source}</li>)}</ul></>}
    </div>
  );
}
