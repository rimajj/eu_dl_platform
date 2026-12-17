// Öffentliche Käuferseite eines Loses (nur mit Freigabe der Kooperative, ohne Namen, Geometrie vergröbert)
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { FeatureCollection } from 'geojson';
import { MapView } from '../components/MapView';
import { tr } from '../i18n';
import { apiUrl } from '../api';

interface Pub { cooperative: string; region: string | null; lot: { code: string; description: string; weightKg: number; product: string }; ddsReference: string | null; risk: string; plots: { code: string; areaHa: number; deforestation: string; legality: string }[]; geojson: FeatureCollection }

export function PublicLot() {
  const { token } = useParams();
  const [d, setD] = useState<Pub | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { fetch(apiUrl(`/public/lots/${token}`)).then(async (r) => (r.ok ? setD(await r.json()) : setErr(String(r.status)))).catch((e) => setErr(String(e))); }, [token]);
  if (err) return <main><p>No disponible ({err}).</p></main>;
  if (!d) return <main><p>{tr('loading')}</p></main>;
  const ok = d.plots.filter((p) => p.deforestation === 'no_deforestation').length;
  return (
    <main className="public">
      <h1>{d.lot.code}</h1>
      <p>{d.lot.description} · {d.lot.weightKg.toLocaleString()} kg</p>
      <p><b>{d.cooperative}</b> {d.region ? `· ${d.region}` : ''} · Perú</p>
      <MapView data={d.geojson} height="45vh" />
      <ul>
        <li>{d.plots.length} parcelas · {d.plots.reduce((s, p) => s + p.areaHa, 0).toFixed(1)} ha</li>
        <li>{ok} / {d.plots.length} sin deforestación detectada después del 31/12/2020</li>
        <li>Evaluación de riesgo (Art. 10 EUDR): <b>{d.risk}</b></li>
        {d.ddsReference && <li>DDS: <code>{d.ddsReference}</code></li>}
      </ul>
      <small className="muted">Página publicada con autorización de la cooperativa. Sin nombres de productores; ubicaciones redondeadas (~10 m).</small>
    </main>
  );
}
