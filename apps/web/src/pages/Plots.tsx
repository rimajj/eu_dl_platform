import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { FeatureCollection } from 'geojson';
import { isDdsReady } from '@chacra/shared';
import { db } from '../db';
import { useLive } from '../hooks';
import { tr } from '../i18n';
import { plotIssues } from '../local';
import { MapView } from '../components/MapView';

export function Plots() {
  const [params] = useSearchParams();
  const [onlyIssues, setOnlyIssues] = useState(params.get('filter') === 'issues');
  const nav = useNavigate();
  const rows = useLive(async () => {
    const farmers = new Map((await db.farmers.toArray()).map((f) => [f.id, f]));
    return (await db.plots.orderBy('code').toArray()).filter((p) => !p.deleted_at).map((p) => {
      const issues = plotIssues(p);
      return { p, issues, ready: isDdsReady(issues), farmer: farmers.get(p.farmer_id as string) };
    });
  }, [], []);
  const shown = onlyIssues ? rows.filter((r) => !r.ready) : rows;
  const fc = useMemo<FeatureCollection>(() => ({
    type: 'FeatureCollection',
    features: shown.filter((r) => r.p.geometry).map((r) => ({ type: 'Feature', geometry: r.p.geometry as never, properties: { id: r.p.id, color: r.ready ? '#2e9e44' : '#d62828' } })),
  }), [shown]);
  return (
    <div>
      <MapView data={fc} onFeatureClick={(p) => nav(`/plots/${p.id}`)} height="40vh" />
      <label className="check"><input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> {tr('issues')} ({rows.filter((r) => !r.ready).length})</label>
      <ul className="list" data-testid="plot-list">
        {shown.map(({ p, issues, ready, farmer }) => (
          <li key={p.id}><Link to={`/plots/${p.id}`}>{ready ? '✅' : '⚠️'} <b>{String(p.code)}</b> · {farmer ? `${farmer.first_name} ${farmer.last_name}` : ''} {p.measured_area_ha != null && <small>{Number(p.measured_area_ha).toFixed(2)} ha</small>}
            {!ready && <small className="err"> {issues.filter((i) => i.severity === 'error').map((i) => i.code).join(', ')}</small>}</Link></li>
        ))}
      </ul>
    </div>
  );
}
