import { db } from '../db';
import { useApi, useLive, useOnline } from '../hooks';
import { api, hasRole } from '../api';
import { syncNow } from '../sync';
import { tr } from '../i18n';

interface Conflict { id: string; entity: string; entity_id: string; fields: string[]; resolution: string; client_data: Record<string, unknown>; server_data: Record<string, unknown>; created_at: string; resolved_at: string | null }

export function SyncPage() {
  const online = useOnline();
  const outbox = useLive(() => db.outbox.toArray(), [], []);
  const files = useLive(() => db.files.toArray(), [], []);
  const notices = useLive(() => db.notices.orderBy('id').reverse().limit(50).toArray(), [], []);
  const conflicts = useApi<Conflict[]>(online && hasRole('technician', 'coop_admin', 'platform_admin') ? '/sync/conflicts' : null);
  const retry = async () => { await db.outbox.where('status').equals('rejected').modify({ status: 'pending', error: undefined }); void syncNow(); };
  const resolve = async (c: Conflict, keep: 'client' | 'server') => {
    await api(`/sync/conflicts/${c.id}/resolve`, { method: 'POST', json: { keep } }); void conflicts.reload(); void syncNow();
  };
  return (
    <div>
      <button onClick={() => void syncNow()} disabled={!online}>⟳ {tr('sync_now')}</button>
      <h3>{tr('outbox')} ({outbox.length})</h3>
      <ul className="list" data-testid="outbox">{outbox.map((o) => <li key={o.seq} className={o.status}>{o.entity} · {o.op} · {new Date(o.clientTs).toLocaleString()} {o.error && <small className="err">{o.error}</small>}</li>)}</ul>
      {outbox.some((o) => o.status === 'rejected') && <button onClick={() => void retry()}>{tr('retry')}</button>}
      <h3>{tr('photos')} / archivos</h3>
      <ul className="list">{files.filter((f) => f.status !== 'done').map((f) => <li key={f.id}>{f.kind} · {Math.round((f.offset / f.blob.size) * 100)}% · {f.status} {f.error && <small className="err">{f.error}</small>}</li>)}</ul>
      <h3>{tr('conflicts')}</h3>
      {conflicts.data?.filter((c) => !c.resolved_at).map((c) => (
        <div key={c.id} className="box">
          <b>{c.entity}</b> {c.fields.join(', ')} · {c.resolution}
          <div className="row"><button onClick={() => void resolve(c, 'client')}>Usar dato del campo</button><button onClick={() => void resolve(c, 'server')}>Mantener servidor</button></div>
        </div>
      ))}
      <h3>Avisos</h3>
      <ul className="list">{notices.map((n) => <li key={n.id}>{new Date(n.ts).toLocaleString()} · {n.kind}: {n.text}</li>)}</ul>
    </div>
  );
}
