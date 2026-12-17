import { Link } from 'react-router-dom';
import { db } from '../db';
import { useLive, useApi } from '../hooks';
import { hasRole, currentSession } from '../api';
import { tr } from '../i18n';
import { plotIssues } from '../local';
import { isDdsReady } from '@chacra/shared';

export function Home() {
  const stats = useLive(async () => {
    const plots = (await db.plots.toArray()).filter((p) => !p.deleted_at);
    return { farmers: await db.farmers.count(), plots: plots.length, notReady: plots.filter((p) => !isDdsReady(plotIssues(p))).length, tasks: (await db.tasks.toArray()).filter((t) => !t.done_at).length };
  }, [], { farmers: 0, plots: 0, notReady: 0, tasks: 0 });
  const coop = hasRole('coop_admin', 'technician', 'auditor', 'platform_admin');
  const summary = useApi<{ byStatus: { status: string; n: number }[]; queue: number }>(coop && navigator.onLine ? '/checks/summary' : null);
  const sess = currentSession()!;
  const synthetic = sess.memberships.some((m) => /SINT|SYNTH|Demo/i.test(m.orgName));
  return (
    <div>
      {synthetic && <p className="banner">⚠ {tr('synthetic')}: datos de demostración, no son personas reales.</p>}
      <div className="cards">
        <Link className="card" to="/farmers"><b>{stats.farmers}</b><span>{tr('farmers')}</span></Link>
        <Link className="card" to="/plots"><b>{stats.plots}</b><span>{tr('plots')}</span></Link>
        <Link className="card warn" to="/plots?filter=issues"><b>{stats.notReady}</b><span>{tr('issues')}</span></Link>
        <Link className="card" to="/farm"><b>{stats.tasks}</b><span>{tr('tasks')}</span></Link>
      </div>
      {summary.data && (
        <section>
          <h3>{tr('checks')}</h3>
          <div className="cards">
            {summary.data.byStatus.map((s) => <Link key={s.status} to="/checks" className={`card st-${s.status}`}><b>{s.n}</b><span>{tr('status.' + s.status)}</span></Link>)}
          </div>
        </section>
      )}
      {hasRole('technician', 'coop_admin', 'platform_admin') && (
        <div className="actions">
          <Link className="btn" to="/farmers?new=1">＋ {tr('new_farmer')}</Link>
          <Link className="btn" to="/plots/new">＋ {tr('new_plot')}</Link>
        </div>
      )}
    </div>
  );
}
