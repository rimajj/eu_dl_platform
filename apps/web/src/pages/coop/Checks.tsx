import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, hasRole } from '../../api';
import { save, uuid } from '../../db';
import { addFile } from '../../sync';
import { useApi, useOnline } from '../../hooks';
import { tr } from '../../i18n';
import { Badge } from '../../components/Issues';

interface Case { id: string; plot_id: string; plot_code: string; farmer: string; state: string; check_status: string; reasons: string[]; events: number; opened_at: string }
interface CaseDetail extends Omit<Case, 'events'> { planting_year: number | null; agroforestry: boolean; evidence: Record<string, unknown>; datasets: Record<string, string>; events: Ev[]; decision_note: string | null }
interface Ev { id: string; kind: string; data: Record<string, unknown>; created_at: string }

export function Checks() {
  const online = useOnline();
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState('open');
  const summary = useApi<{ byStatus: { status: string; n: number }[]; queue: number; lastRun: { provider: string; method_version: string; created_at: string; datasets: Record<string, string> } | null }>(online ? '/checks/summary' : null);
  const cases = useApi<Case[]>(online ? `/reviews?state=${state}` : null, [state]);
  const alerts = useApi<{ id: string; plot_code: string; kind: string; message: string; created_at: string }[]>(online ? '/alerts' : null);
  if (!online) return <p className="muted">{tr('online_only')}</p>;
  const caseId = params.get('case');
  return (
    <div>
      <div className="cards">{summary.data?.byStatus.map((s) => <div key={s.status} className={`card st-${s.status}`}><b>{s.n}</b><span>{tr('status.' + s.status)}</span></div>)}</div>
      {summary.data?.lastRun && <small className="muted">{summary.data.lastRun.provider} {summary.data.lastRun.method_version} · {new Date(summary.data.lastRun.created_at).toLocaleString()} · {Object.entries(summary.data.lastRun.datasets ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')} · cola: {summary.data.queue}</small>}
      {hasRole('coop_admin', 'platform_admin') && <p><button onClick={async () => { const r = await api<{ queued: number }>('/checks/run', { method: 'POST', json: { all: true } }); alert(`${r.queued} en cola`); void summary.reload(); }}>{tr('run_checks')}</button></p>}
      {alerts.data?.length ? <><h3>{tr('alerts')}</h3><ul className="list">{alerts.data.map((a) => <li key={a.id}>⚠ {a.plot_code} · {a.message} <button className="link" onClick={async () => { await api(`/alerts/${a.id}/ack`, { method: 'POST' }); void alerts.reload(); }}>OK</button></li>)}</ul></> : null}
      <h3>{tr('reviews')}</h3>
      <div className="tabs">{['open', 'in_progress', 'approved', 'rejected'].map((s) => <button key={s} className={s === state ? 'active' : ''} onClick={() => setState(s)}>{s}</button>)}</div>
      <ul className="list" data-testid="cases">
        {cases.data?.map((c) => <li key={c.id}><button className="link" onClick={() => setParams({ case: c.id })}><Badge kind={c.check_status}>{tr('status.' + c.check_status)}</Badge> <b>{c.plot_code}</b> · {c.farmer} · {c.events} ev.</button></li>)}
      </ul>
      {caseId && <CaseView id={caseId} onChange={() => void cases.reload()} />}
    </div>
  );
}

function CaseView({ id, onChange }: { id: string; onChange: () => void }) {
  const c = useApi<CaseDetail>(`/reviews/${id}`, [id]);
  const [note, setNote] = useState('');
  const [kind, setKind] = useState('coop_statement');
  const [err, setErr] = useState<string | null>(null);
  if (!c.data) return <p>{tr('loading')}</p>;
  const d = c.data;
  const open = d.state === 'open' || d.state === 'in_progress';
  const addEvent = async (file?: File) => {
    const fileId = file ? await addFile(file, 'photo') : null;
    // Belege laufen über die Offline-Warteschlange; online gleich senden
    await save('review_events', uuid(), { case_id: id, kind: file ? 'photo' : kind, data: { note }, file_id: fileId });
    const { syncNow } = await import('../../sync'); await syncNow();
    setNote(''); void c.reload(); onChange();
  };
  const decide = async (decision: 'approved' | 'rejected') => {
    setErr(null);
    try { await api(`/reviews/${id}/decide`, { method: 'POST', json: { decision, note } }); void c.reload(); onChange(); }
    catch (e) { setErr((e as { body?: { error?: string } }).body?.error ?? 'error'); }
  };
  return (
    <div className="box" data-testid="case">
      <h4><Link to={`/plots/${d.plot_id}`}>{d.plot_code}</Link> · <Badge kind={d.check_status}>{tr('status.' + d.check_status)}</Badge> · {d.state}</h4>
      <ul>{(d.reasons ?? []).map((r, i) => <li key={i}>{r}</li>)}</ul>
      <small className="muted">{tr('planting_year')}: {d.planting_year ?? '—'} · {tr('agroforestry')}: {d.agroforestry ? '✓' : '✗'}</small>
      <h5>{tr('evidence')}</h5>
      <ul className="list">{d.events.map((e) => <li key={e.id}>{new Date(e.created_at).toLocaleString()} · <b>{e.kind}</b> {String((e.data as { note?: string })?.note ?? '')}</li>)}</ul>
      {open && hasRole('technician', 'coop_admin', 'platform_admin') && (
        <>
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="coop_statement">{tr('coop_statement')}</option><option value="field_visit">Visita de campo</option>
            <option value="planting_year">{tr('planting_year')}</option><option value="comment">Comentario</option>
          </select>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="≥ 10 caracteres" />
          <div className="row">
            <button onClick={() => void addEvent()} disabled={note.length < 3}>{tr('add')}</button>
            <label className="btn">📷<input type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.target.files?.[0] && void addEvent(e.target.files[0])} /></label>
            {hasRole('coop_admin', 'platform_admin') && <><button onClick={() => void decide('approved')} disabled={note.length < 10}>{tr('approve')}</button><button onClick={() => void decide('rejected')} disabled={note.length < 10}>{tr('reject')}</button></>}
          </div>
          {err && <p className="err">{err}</p>}
          <small className="muted">Para aprobar: al menos una evidencia (foto, visita o año de siembra) y una declaración de la cooperativa. "Posible deforestación" requiere visita de campo.</small>
        </>
      )}
      {d.decision_note && <p>📝 {d.decision_note}</p>}
    </div>
  );
}
