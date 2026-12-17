import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { db, save, uuid } from '../db';
import { useLive } from '../hooks';
import { hasRole } from '../api';
import { tr } from '../i18n';
import { villages, type Village } from '../local';

export function Farmers() {
  const [q, setQ] = useState('');
  const [params] = useSearchParams();
  const [showNew, setShowNew] = useState(params.get('new') === '1');
  const list = useLive(async () => {
    const all = (await db.farmers.orderBy('last_name').toArray()).filter((f) => !f.deleted_at);
    const s = q.toLowerCase();
    return s ? all.filter((f) => `${f.code} ${f.first_name} ${f.last_name} ${f.dni ?? ''}`.toLowerCase().includes(s)) : all;
  }, [q], []);
  return (
    <div>
      <div className="row"><input placeholder={tr('search')} value={q} onChange={(e) => setQ(e.target.value)} />{hasRole('technician', 'coop_admin', 'platform_admin') && <button onClick={() => setShowNew(true)}>＋ {tr('new_farmer')}</button>}</div>
      {showNew && <FarmerForm onDone={() => setShowNew(false)} />}
      <ul className="list" data-testid="farmer-list">
        {list.map((f) => (
          <li key={f.id}><Link to={`/farmers/${f.id}`}><b>{String(f.last_name)}, {String(f.first_name)}</b> <small>{String(f.code)}</small>{f.synthetic ? <span className="badge grey">{tr('synthetic')}</span> : null}{f._local ? <span className="badge yellow">⏳</span> : null}</Link></li>
        ))}
      </ul>
    </div>
  );
}

export function FarmerForm({ onDone, initial }: { onDone: () => void; initial?: Record<string, unknown> }) {
  const [vs, setVs] = useState<Village[]>([]);
  const [f, setF] = useState<Record<string, unknown>>(initial ?? { gender: '', status: 'active' });
  const nav = useNavigate();
  useEffect(() => { void villages().then(setVs); }, []);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.type === 'number' ? (e.target.value ? Number(e.target.value) : null) : e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = (initial?.id as string) ?? uuid();
    let code = f.code as string | undefined;
    if (!code) code = `F-${new Date().getFullYear()}-${id.slice(0, 6).toUpperCase()}`;
    const data: Record<string, unknown> = { code, first_name: f.first_name, last_name: f.last_name, gender: f.gender || null, birth_year: f.birth_year ?? null, village_id: f.village_id || null, status: f.status ?? 'active', hires_workers: Boolean(f.hires_workers) };
    if (f.dni && !String(f.dni).includes('*')) data.dni = f.dni;
    if (f.phone && !String(f.phone).includes('*')) data.phone = f.phone;
    await save('farmers', id, data);
    onDone();
    if (!initial) nav(`/farmers/${id}`);
  };
  return (
    <form className="box" onSubmit={submit} data-testid="farmer-form">
      <label>{tr('first_name')}<input name="first_name" value={(f.first_name as string) ?? ''} onChange={set('first_name')} required /></label>
      <label>{tr('last_name')}<input name="last_name" value={(f.last_name as string) ?? ''} onChange={set('last_name')} required /></label>
      <label>{tr('dni')}<input name="dni" value={(f.dni as string) ?? ''} onChange={set('dni')} inputMode="numeric" pattern="[0-9A-Z*]{8,12}" /></label>
      <label>{tr('phone')}<input name="phone" value={(f.phone as string) ?? ''} onChange={set('phone')} inputMode="tel" /></label>
      <label>{tr('village')}<select value={(f.village_id as string) ?? ''} onChange={set('village_id')}><option value="">—</option>{vs.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
      <label>{tr('gender')}<select value={(f.gender as string) ?? ''} onChange={set('gender')}><option value="">—</option><option value="F">F</option><option value="M">M</option><option value="X">X</option></select></label>
      <label>{tr('birth_year')}<input type="number" value={(f.birth_year as number) ?? ''} onChange={set('birth_year')} min={1920} max={2015} /></label>
      <label className="check"><input type="checkbox" checked={Boolean(f.hires_workers)} onChange={(e) => setF({ ...f, hires_workers: e.target.checked })} /> {tr('hires_workers')}</label>
      <div className="row"><button type="submit">{tr('save')}</button><button type="button" className="link" onClick={onDone}>{tr('cancel')}</button></div>
      <small className="muted">{tr('saved_offline')}</small>
    </form>
  );
}
