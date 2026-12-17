import { useApi, useOnline } from '../../hooks';
import { tr } from '../../i18n';
import { Badge } from '../../components/Issues';

type Pic = { green: number; yellow: number; red: number; grey: number; total: number; score: number };
interface Risk { plots: Pic; farmers: Pic; cooperative: { overall: string; items: { code: string; traffic: string }[] }; gaps: { code: string; n: number }[]; expiring: { id: string; requirement_code: string; expires_at: string }[]; deforestation: { status: string; n: number }[] }
interface Req { code: string; scope: string; category: string; required: boolean; legalBasis: string; authority: string }

function Bar({ p }: { p: Pic }) {
  const w = (n: number) => `${p.total ? (n / p.total) * 100 : 0}%`;
  return <div className="bar"><span className="green" style={{ width: w(p.green) }}>{p.green}</span><span className="yellow" style={{ width: w(p.yellow) }}>{p.yellow}</span><span className="red" style={{ width: w(p.red) }}>{p.red}</span></div>;
}

export function Legality() {
  const online = useOnline();
  const r = useApi<Risk>(online ? '/legal/risk' : null);
  const reqs = useApi<Req[]>(online ? '/legal/requirements' : null);
  if (!online) return <p className="muted">{tr('online_only')}</p>;
  if (!r.data) return <p>{tr('loading')}</p>;
  const label = (code: string) => tr('legal.' + code);
  return (
    <div>
      <h3>{tr('risk_picture')}</h3>
      <p>{tr('plots')} ({r.data.plots.total})</p><Bar p={r.data.plots} />
      <p>{tr('farmers')} ({r.data.farmers.total})</p><Bar p={r.data.farmers} />
      <p>Cooperativa: <Badge kind={r.data.cooperative.overall}>{tr('traffic.' + r.data.cooperative.overall)}</Badge></p>
      <ul className="list">{r.data.cooperative.items.map((i) => <li key={i.code}><Badge kind={i.traffic}>●</Badge> {label(i.code)}</li>)}</ul>
      <h3>Brechas principales</h3>
      <ul className="list">{r.data.gaps.map((g) => <li key={g.code}>{label(g.code)}: <b>{g.n}</b> {tr('plots')}</li>)}</ul>
      <h3>{tr('expires')} (60 días)</h3>
      <ul className="list">{r.data.expiring.map((d) => <li key={d.id}>{label(d.requirement_code)} · {new Date(d.expires_at).toLocaleDateString()}</li>)}</ul>
      <h3>Lista de verificación (Perú)</h3>
      <table><thead><tr><th>Código</th><th>Requisito</th><th>Ámbito</th><th>Base legal</th></tr></thead>
        <tbody>{reqs.data?.map((q) => <tr key={q.code}><td><code>{q.code}</code></td><td>{label(q.code)}{q.required ? '' : ' (opcional)'}</td><td>{q.scope}</td><td><small>{q.legalBasis} · {q.authority}</small></td></tr>)}</tbody></table>
    </div>
  );
}
