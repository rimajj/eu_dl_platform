import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { Feature, FeatureCollection } from 'geojson';
import { areaHa, averageFixes, parseCoordinate, roundGeometry, smoothTrack, validatePlot, type GpsFix, type Geometry } from '@chacra/shared';
import { db, save, uuid } from '../db';
import { useLive } from '../hooks';
import { tr } from '../i18n';
import { MapView } from '../components/MapView';
import { IssueList } from '../components/Issues';
import { keepAwake, watchGps } from '../gps';
import { nextPlotCode, farmerName } from '../local';

type Mode = 'walk' | 'point' | 'draw' | 'manual';
const SOURCE: Record<Mode, string> = { walk: 'gps_walk', point: 'gps_point', draw: 'map_draw', manual: 'map_draw' };

export function PlotCapture() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const existing = useLive(() => (id ? db.plots.get(id) : Promise.resolve(undefined)), [id], undefined);
  const farmers = useLive(() => db.farmers.orderBy('last_name').toArray(), [], []);
  const [form, setForm] = useState<Record<string, unknown>>({ crop: 'coffee', farmer_id: params.get('farmer') ?? '', agroforestry: true });
  const [mode, setMode] = useState<Mode>('walk');
  const [geom, setGeom] = useState<Geometry | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [fixes, setFixes] = useState<GpsFix[]>([]);
  const [last, setLast] = useState<GpsFix | null>(null);
  const [recording, setRecording] = useState(false);
  const [gpsErr, setGpsErr] = useState<string | null>(null);
  const [vertices, setVertices] = useState<[number, number][]>([]);
  const [manual, setManual] = useState({ lat: '', lon: '' });
  const [raw, setRaw] = useState<string | null>(null);
  const stopRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (existing) { setForm(existing); setGeom((existing.geometry as Geometry) ?? null); setAccuracy((existing.accuracy_m as number) ?? null); }
  }, [existing]);

  // GPS immer zur Anzeige der eigenen Position; Aufnahme nur bei "recording"
  useEffect(() => {
    const stop = watchGps((f) => { setLast(f); setGpsErr(null); if (recordingRef.current) setFixes((x) => [...x, f]); }, (e) => setGpsErr(e));
    return () => stop();
  }, []);
  const recordingRef = useRef(false);
  recordingRef.current = recording;

  const start = async () => { setFixes([]); setGeom(null); setRecording(true); stopRef.current = await keepAwake(); };
  const finish = () => {
    setRecording(false); stopRef.current();
    if (mode === 'walk') {
      const r = smoothTrack(fixes);
      if (r.ring.length >= 4) { setGeom(roundGeometry({ type: 'Polygon', coordinates: [r.ring] }, 7)); setAccuracy(Math.round(r.meanAccuracyM * 10) / 10); }
      else alert(`${tr('points')}: ${r.kept}. ${tr('gps_waiting')}`);
    } else if (mode === 'point') {
      const a = averageFixes(fixes);
      if (a) { setGeom(roundGeometry({ type: 'Point', coordinates: [a.lon, a.lat] }, 7)); setAccuracy(Math.round(a.accuracy * 10) / 10); }
      else alert(tr('gps_waiting'));
    }
  };
  const closeDraw = () => {
    if (vertices.length < 3) return;
    setGeom(roundGeometry({ type: 'Polygon', coordinates: [[...vertices, vertices[0]]] }, 7)); setAccuracy(null);
  };
  const applyManual = () => {
    const lat = parseCoordinate(manual.lat, 'lat'), lon = parseCoordinate(manual.lon, 'lon');
    if (lat == null || lon == null) return alert(tr('rule.COORD_OUT_OF_RANGE'));
    setGeom({ type: 'Point', coordinates: [lon, lat] }); setRaw(`${manual.lat} ${manual.lon}`); setAccuracy(null);
  };

  const issues = useMemo(() => validatePlot({
    crop: form.crop as 'coffee', declaredAreaHa: (form.declared_area_ha as number) ?? null, geometry: geom, rawCoordinates: raw,
    accuracyM: accuracy, expectedYieldKg: (form.expected_yield_kg as number) ?? null, plantingYear: (form.planting_year as number) ?? null,
  }), [form, geom, raw, accuracy]);

  const live: FeatureCollection = useMemo(() => {
    const fs: Feature[] = [];
    if (geom) fs.push({ type: 'Feature', geometry: geom as never, properties: { color: '#f5c542' } });
    if (recording && mode === 'walk' && fixes.length > 1) fs.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: fixes.map((f) => [f.lon, f.lat]) }, properties: { color: '#2b7bff' } });
    if (mode === 'draw' && !geom) {
      vertices.forEach((v) => fs.push({ type: 'Feature', geometry: { type: 'Point', coordinates: v }, properties: { color: '#2b7bff', radius: 5 } }));
      if (vertices.length > 1) fs.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: vertices }, properties: { color: '#2b7bff' } });
    }
    return { type: 'FeatureCollection', features: fs };
  }, [geom, fixes, recording, mode, vertices]);

  const set = (k: string, num = false) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : num ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value });

  const submit = async () => {
    if (!form.farmer_id) return alert(tr('farmer') + '?');
    const pid = id ?? uuid();
    const farmer = farmers.find((f) => f.id === form.farmer_id);
    const code = (form.code as string) || (await nextPlotCode(String(farmer?.code ?? 'P')));
    const data: Record<string, unknown> = {
      farmer_id: form.farmer_id, code, name: form.name ?? null, crop: form.crop, declared_area_ha: form.declared_area_ha ?? null,
      planting_year: form.planting_year ?? null, expected_yield_kg: form.expected_yield_kg ?? null, agroforestry: Boolean(form.agroforestry),
      shade_trees_per_ha: form.shade_trees_per_ha ?? null, variety: form.variety ?? null, irrigated: Boolean(form.irrigated), altitude_m: last?.altitude ? Math.round(last.altitude) : (form.altitude_m ?? null),
    };
    if (geom && geom !== existing?.geometry) { data.geometry = geom; data.geom_source = SOURCE[mode]; data.accuracy_m = accuracy; data.raw_coordinates = raw; }
    await save('plots', pid, data, 'upsert', { measured_area_ha: geom && geom.type !== 'Point' ? areaHa(geom) : null });
    nav(`/plots/${pid}`);
  };

  const area = geom && geom.type !== 'Point' ? areaHa(geom) : null;
  return (
    <div>
      <h2>{id ? String(form.code ?? '') : tr('new_plot')}</h2>
      <div className="tabs">
        {(['walk', 'point', 'draw', 'manual'] as Mode[]).map((m) => <button key={m} className={m === mode ? 'active' : ''} onClick={() => { setMode(m); setVertices([]); }} disabled={recording}>{m === 'manual' ? 'Lat/Lon' : tr('mode_' + m)}</button>)}
      </div>
      <MapView data={live} me={last ? { lon: last.lon, lat: last.lat, accuracy: last.accuracy } : null} fitData={!recording} height="45vh"
        center={last ? [last.lon, last.lat] : undefined} zoom={16} onClick={(ll) => { if (mode === 'draw' && !geom) setVertices([...vertices, ll]); }} />
      <p className="gps" data-testid="gps-status">
        {gpsErr === 'denied' ? tr('gps_denied') : last ? <>{tr('accuracy')}: <b className={last.accuracy <= 10 ? 'ok' : last.accuracy <= 20 ? 'warn' : 'err'}>±{Math.round(last.accuracy)} m</b></> : tr('gps_waiting')}
        {recording && <> · {fixes.length} {tr('points')}</>}
        {area != null && <> · {tr('area')}: <b data-testid="area">{area.toFixed(3)} ha</b></>}
      </p>
      {(mode === 'walk' || mode === 'point') && (
        <div className="row">
          {!recording ? <button onClick={() => void start()} data-testid="gps-start">▶ {tr('start')}</button> : <button onClick={finish} data-testid="gps-stop">■ {tr('stop')}</button>}
          {recording && mode === 'point' && <small>{tr('wait_fixes')}</small>}
        </div>
      )}
      {mode === 'draw' && !geom && <div className="row"><button onClick={closeDraw} disabled={vertices.length < 3} data-testid="draw-close">✓ {tr('stop')}</button><button className="link" onClick={() => setVertices(vertices.slice(0, -1))}>{tr('undo')}</button></div>}
      {mode === 'manual' && (
        <div className="row">
          <input placeholder="Lat (-10.123456)" value={manual.lat} onChange={(e) => setManual({ ...manual, lat: e.target.value })} data-testid="lat" />
          <input placeholder="Lon (-75.123456)" value={manual.lon} onChange={(e) => setManual({ ...manual, lon: e.target.value })} data-testid="lon" />
          <button onClick={applyManual}>OK</button>
        </div>
      )}
      {geom && <button className="link" onClick={() => { setGeom(null); setVertices([]); }}>{tr('clear')}</button>}

      <h3>{tr('issues')}</h3>
      <IssueList issues={issues} />

      <div className="box">
        <label>{tr('farmer')}<select value={(form.farmer_id as string) ?? ''} onChange={set('farmer_id')} data-testid="farmer-select"><option value="">—</option>{farmers.map((f) => <option key={f.id} value={f.id}>{farmerName(f)} ({String(f.code)})</option>)}</select></label>
        <label>{tr('crop')}<select value={form.crop as string} onChange={set('crop')}><option value="coffee">{tr('coffee')}</option><option value="cocoa">{tr('cocoa')}</option></select></label>
        <label>{tr('declared_area')}<input type="number" step="0.01" value={(form.declared_area_ha as number) ?? ''} onChange={set('declared_area_ha', true)} data-testid="declared-area" /></label>
        <label>{tr('planting_year')}<input type="number" value={(form.planting_year as number) ?? ''} onChange={set('planting_year', true)} /></label>
        <label>{tr('expected_yield')}<input type="number" value={(form.expected_yield_kg as number) ?? ''} onChange={set('expected_yield_kg', true)} /></label>
        <label>{tr('variety')}<input value={(form.variety as string) ?? ''} onChange={set('variety')} /></label>
        <label className="check"><input type="checkbox" checked={Boolean(form.agroforestry)} onChange={set('agroforestry')} /> {tr('agroforestry')}</label>
        <label className="check"><input type="checkbox" checked={Boolean(form.irrigated)} onChange={set('irrigated')} /> {tr('irrigated')}</label>
        {Boolean(form.agroforestry) && <label>{tr('shade_trees')}<input type="number" value={(form.shade_trees_per_ha as number) ?? ''} onChange={set('shade_trees_per_ha', true)} /></label>}
        <button onClick={() => void submit()} data-testid="plot-save">{tr('save')}</button>
        <small className="muted">{tr('saved_offline')}</small>
      </div>
    </div>
  );
}
