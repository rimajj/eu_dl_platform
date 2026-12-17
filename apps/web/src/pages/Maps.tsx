import { useEffect, useRef, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import { MapView } from '../components/MapView';
import { downloadArea, storageEstimate, tileList, type Area, type BBox } from '../offlineTiles';
import { getMeta, setMeta, uuid } from '../db';
import { tr } from '../i18n';
import { useOnline } from '../hooks';

export function Maps() {
  const [bbox, setBbox] = useState<BBox | null>(null);
  const [zoom, setZoom] = useState(12);
  const [maxZ, setMaxZ] = useState(17);
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [areas, setAreas] = useState<Area[]>([]);
  const [est, setEst] = useState({ usedMb: 0, quotaMb: 0 });
  const abort = useRef<AbortController | null>(null);
  const online = useOnline();
  useEffect(() => { void getMeta<Area[]>('tileAreas', []).then(setAreas); void storageEstimate().then(setEst); }, []);
  const onMove = (m: MlMap) => { const b = m.getBounds(); setBbox({ west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() }); setZoom(m.getZoom()); };
  const minZ = Math.max(8, Math.floor(zoom) - 2);
  const count = bbox ? tileList(bbox, minZ, maxZ).length : 0;
  const start = async () => {
    if (!bbox) return;
    abort.current = new AbortController();
    try {
      const r = await downloadArea(bbox, minZ, maxZ, (done, total, failed) => setProgress({ done, total, failed }), abort.current.signal);
      const a: Area = { id: uuid(), name: prompt('Nombre de la zona') || new Date().toLocaleDateString(), bbox, minZ, maxZ, count: r.total - r.failed, savedAt: new Date().toISOString() };
      const next = [...areas, a]; setAreas(next); await setMeta('tileAreas', next); setEst(await storageEstimate());
    } catch (e) { alert((e as Error).message); }
    setProgress(null);
  };
  return (
    <div>
      <p className="muted">{tr('zoom_hint')}</p>
      <MapView onMove={onMove} height="50vh" />
      <div className="row">
        <label>Zoom máx. <select value={maxZ} onChange={(e) => setMaxZ(Number(e.target.value))}>{[14, 15, 16, 17].map((z) => <option key={z}>{z}</option>)}</select></label>
        <span>{count} {tr('tiles')} (~{Math.round(count * 0.025)} MB)</span>
        <button disabled={!online || !!progress || count > 15000} onClick={() => void start()}>⬇ {tr('download_area')}</button>
        {progress && <button className="link" onClick={() => abort.current?.abort()}>{tr('cancel')}</button>}
      </div>
      {progress && <progress value={progress.done} max={progress.total} style={{ width: '100%' }} />}
      <h3>{tr('stored')} ({est.usedMb} / {est.quotaMb} MB)</h3>
      <ul className="list">{areas.map((a) => <li key={a.id}>{a.name} · z{a.minZ}–{a.maxZ} · {a.count} {tr('tiles')} · {new Date(a.savedAt).toLocaleDateString()}
        <button className="link" onClick={async () => { const n = areas.filter((x) => x.id !== a.id); setAreas(n); await setMeta('tileAreas', n); }}>{tr('delete')}</button></li>)}</ul>
      <small className="muted">Las imágenes quedan en el equipo hasta borrar los datos del navegador. Borrar una zona solo la quita de esta lista; para liberar espacio use “Borrar todos los mapas”.</small>
      <button className="link" onClick={async () => { await caches.delete('tiles'); await setMeta('tileAreas', []); setAreas([]); setEst(await storageEstimate()); }}>Borrar todos los mapas</button>
    </div>
  );
}
