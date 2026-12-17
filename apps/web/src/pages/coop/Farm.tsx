import { useState } from 'react';
import { db, save, uuid } from '../../db';
import { api, hasRole } from '../../api';
import { useApi, useLive, useOnline } from '../../hooks';
import { tr } from '../../i18n';

export function Farm() {
  const [tab, setTab] = useState<'tasks' | 'fieldbook' | 'harvests' | 'surveys' | 'accounts'>('tasks');
  return (
    <div>
      <div className="tabs">{(['tasks', 'fieldbook', 'harvests', 'surveys', 'accounts'] as const).map((t) => <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>{tr(t)}</button>)}</div>
      {tab === 'tasks' && <Tasks />}
      {tab === 'fieldbook' && <Fieldbook />}
      {tab === 'harvests' && <Harvests />}
      {tab === 'surveys' && <Surveys />}
      {tab === 'accounts' && <Accounts />}
    </div>
  );
}

function Tasks() {
  const tasks = useLive(async () => (await db.tasks.toArray()).filter((t) => !t.deleted_at).sort((a, b) => String(a.due_at ?? '9').localeCompare(String(b.due_at ?? '9'))), [], []);
  const plots = useLive(async () => new Map((await db.plots.toArray()).map((p) => [p.id, p.code])), [], new Map());
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [showDone, setShowDone] = useState(false);
  const online = useOnline();
  return (
    <div>
      <div className="row"><input placeholder={tr('tasks')} value={title} onChange={(e) => setTitle(e.target.value)} /><input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        <button disabled={!title} onClick={async () => { await save('tasks', uuid(), { title, due_at: due || null, kind: 'other' }); setTitle(''); }}>{tr('add')}</button></div>
      {hasRole('coop_admin', 'technician', 'platform_admin') && online && <button className="link" onClick={async () => { const r = await api<{ created: number }>('/calendar/generate', { method: 'POST', json: { year: new Date().getFullYear() + (new Date().getMonth() > 9 ? 1 : 0) } }); alert(`${r.created}`); }}>{tr('calendar')}</button>}
      <label className="check"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> {tr('done')}</label>
      <ul className="list">{tasks.filter((t) => showDone || !t.done_at).slice(0, 300).map((t) => (
        <li key={t.id}><label className="check"><input type="checkbox" checked={Boolean(t.done_at)} onChange={(e) => void save('tasks', t.id, { done_at: e.target.checked ? new Date().toISOString() : null })} />
          {String(t.due_at ?? '').slice(0, 10)} · {String(t.title)} {t.plot_id ? <small>({String(plots.get(t.plot_id as string) ?? '')})</small> : null}</label></li>))}</ul>
    </div>
  );
}

function PlotSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const plots = useLive(() => db.plots.orderBy('code').toArray(), [], []);
  return <select value={value} onChange={(e) => onChange(e.target.value)}><option value="">{tr('plot')}…</option>{plots.map((p) => <option key={p.id} value={p.id}>{String(p.code)}</option>)}</select>;
}

function Fieldbook() {
  const entries = useLive(() => db.fieldbook_entries.orderBy('date').reverse().limit(300).toArray(), [], []);
  const [f, setF] = useState({ plot_id: '', date: new Date().toISOString().slice(0, 10), activity: 'fertilization', product: '', quantity: '', unit: 'kg', labour_days: '', notes: '' });
  return (
    <div>
      <div className="box">
        <PlotSelect value={f.plot_id} onChange={(v) => setF({ ...f, plot_id: v })} />
        <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <select value={f.activity} onChange={(e) => setF({ ...f, activity: e.target.value })}>{['fertilization', 'pruning', 'weeding', 'pest_control', 'shade_management', 'planting', 'harvest', 'other'].map((a) => <option key={a}>{a}</option>)}</select>
        <input placeholder="Producto" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} />
        <div className="row"><input type="number" placeholder="Cantidad" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /><input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} style={{ width: '5em' }} /><input type="number" placeholder="Jornales" value={f.labour_days} onChange={(e) => setF({ ...f, labour_days: e.target.value })} /></div>
        <input placeholder={tr('notes')} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <button disabled={!f.plot_id} onClick={async () => { await save('fieldbook_entries', uuid(), { ...f, quantity: f.quantity ? Number(f.quantity) : null, labour_days: f.labour_days ? Number(f.labour_days) : null }); setF({ ...f, product: '', quantity: '', notes: '' }); }}>{tr('save')}</button>
      </div>
      <ul className="list">{entries.map((e) => <li key={e.id}>{String(e.date)} · {String(e.activity)} · {String(e.product ?? '')} {e.quantity != null ? `${e.quantity} ${e.unit ?? ''}` : ''}</li>)}</ul>
    </div>
  );
}

function Harvests() {
  const h = useLive(async () => {
    const all = await db.harvests.toArray();
    const by = new Map<string, number>();
    for (const x of all) by.set(String(x.season), (by.get(String(x.season)) ?? 0) + Number(x.kg));
    return { all: all.slice(-200).reverse(), by: [...by.entries()].sort() };
  }, [], { all: [], by: [] as [string, number][] });
  const [f, setF] = useState({ plot_id: '', season: String(new Date().getFullYear()), kg: '', product: 'cherry' });
  return (
    <div>
      <div className="row"><PlotSelect value={f.plot_id} onChange={(v) => setF({ ...f, plot_id: v })} /><input value={f.season} onChange={(e) => setF({ ...f, season: e.target.value })} style={{ width: '6em' }} />
        <select value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })}>{['cherry', 'parchment', 'cocoa_wet', 'cocoa_dry'].map((p) => <option key={p}>{p}</option>)}</select>
        <input type="number" placeholder="kg" value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value })} />
        <button disabled={!f.plot_id || !f.kg} onClick={async () => { await save('harvests', uuid(), { ...f, kg: Number(f.kg), harvest_date: new Date().toISOString().slice(0, 10) }); setF({ ...f, kg: '' }); }}>{tr('add')}</button></div>
      <table><thead><tr><th>{tr('season')}</th><th>kg</th></tr></thead><tbody>{h.by.map(([s, kg]) => <tr key={s}><td>{s}</td><td>{kg.toLocaleString()}</td></tr>)}</tbody></table>
    </div>
  );
}

interface Survey { id: string; title: string; questions: { id: string; text: string; type: 'text' | 'number' | 'choice' | 'yesno'; options?: string[] }[]; status: string }
function Surveys() {
  const online = useOnline();
  const list = useApi<Survey[]>(online ? '/surveys' : null);
  const [cached, setCached] = useState<Survey[]>([]);
  const surveys = list.data ?? cached;
  if (list.data && list.data !== cached) { setCached(list.data); void db.meta.put({ key: 'surveys', value: list.data }); }
  if (!list.data && !cached.length) void db.meta.get('surveys').then((m) => m && setCached(m.value as Survey[]));
  const [open, setOpen] = useState<Survey | null>(null);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [farmer, setFarmer] = useState('');
  const farmers = useLive(() => db.farmers.orderBy('last_name').toArray(), [], []);
  return (
    <div>
      <ul className="list">{surveys.filter((s) => s.status === 'open').map((s) => <li key={s.id}><button className="link" onClick={() => { setOpen(s); setAnswers({}); }}>{s.title}</button></li>)}</ul>
      {open && (
        <div className="box">
          <h4>{open.title}</h4>
          <select value={farmer} onChange={(e) => setFarmer(e.target.value)}><option value="">{tr('farmer')}…</option>{farmers.map((f) => <option key={f.id} value={f.id}>{String(f.last_name)}, {String(f.first_name)}</option>)}</select>
          {open.questions.map((q) => (
            <label key={q.id}>{q.text}
              {q.type === 'choice' ? <select onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}><option value="">—</option>{q.options?.map((o) => <option key={o}>{o}</option>)}</select>
                : q.type === 'yesno' ? <select onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value === 'si' })}><option value="">—</option><option value="si">Sí</option><option value="no">No</option></select>
                  : <input type={q.type === 'number' ? 'number' : 'text'} onChange={(e) => setAnswers({ ...answers, [q.id]: q.type === 'number' ? Number(e.target.value) : e.target.value })} />}
            </label>))}
          <button onClick={async () => { await save('survey_responses', uuid(), { survey_id: open.id, farmer_id: farmer || null, answers, submitted_at: new Date().toISOString() }); setOpen(null); }}>{tr('save')}</button>
        </div>
      )}
    </div>
  );
}

function Accounts() {
  const online = useOnline();
  const acc = useApi<{ farmer_id: string; code: string; farmer: string; balance_pen: number }[]>(online && hasRole('coop_admin', 'technician', 'platform_admin', 'auditor', 'farmer') ? '/accounts' : null);
  const [sel, setSel] = useState<string | null>(null);
  const entries = useApi<{ id: string; date: string; kind: string; amount_pen: number; reference: string | null; running_balance: number }[]>(sel ? `/accounts/${sel}` : null, [sel]);
  if (!online) return <p className="muted">{tr('online_only')}</p>;
  return (
    <div>
      {hasRole('coop_admin', 'platform_admin') && <button className="link" onClick={async () => { const r = await api('/accounts/from-receptions', { method: 'POST', json: {} }); alert(JSON.stringify(r)); void acc.reload(); }}>Abonar acopios pendientes</button>}
      <table><thead><tr><th>{tr('farmer')}</th><th>{tr('balance')} (S/)</th></tr></thead>
        <tbody>{acc.data?.map((a) => <tr key={a.farmer_id} onClick={() => setSel(a.farmer_id)} className={sel === a.farmer_id ? 'sel' : ''}><td>{a.code} {a.farmer}</td><td>{a.balance_pen.toFixed(2)}</td></tr>)}</tbody></table>
      {entries.data && <table><thead><tr><th>{tr('date')}</th><th></th><th>{tr('amount')}</th><th>{tr('balance')}</th></tr></thead>
        <tbody>{entries.data.map((e) => <tr key={e.id}><td>{String(e.date).slice(0, 10)}</td><td>{e.kind} {e.reference}</td><td>{Number(e.amount_pen).toFixed(2)}</td><td>{Number(e.running_balance).toFixed(2)}</td></tr>)}</tbody></table>}
    </div>
  );
}
