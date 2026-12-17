import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { db, save, uuid } from '../db';
import { useLive } from '../hooks';
import { hasRole } from '../api';
import { addFile } from '../sync';
import { tr } from '../i18n';
import { plotIssues, farmerName } from '../local';
import { FarmerForm } from './Farmers';
import { SignaturePad } from '../components/SignaturePad';
import { isDdsReady } from '@chacra/shared';

export const CONSENT_PURPOSES = ['registry', 'eudr_dds', 'share_exporter', 'share_importer', 'satellite_monitoring', 'photos', 'sms_contact', 'share_public_buyer_page'] as const;
const PURPOSE_LABEL: Record<string, string> = {
  registry: 'Registro en el padrón de la cooperativa', eudr_dds: 'Uso de la ubicación de mis parcelas en la Declaración de Diligencia Debida (UE)',
  share_exporter: 'Compartir datos de mis parcelas con el exportador', share_importer: 'Compartir datos de mis parcelas con el importador en la UE',
  satellite_monitoring: 'Revisión satelital periódica de mis parcelas', photos: 'Tomar y guardar fotos de mis parcelas',
  sms_contact: 'Recibir mensajes SMS/WhatsApp (recordatorios)', share_public_buyer_page: 'Mostrar mi parcela (sin nombre) en la página pública del lote',
};
export const CONSENT_TEXT_VERSION = 'es-2026-12-v1';

export function FarmerDetail() {
  const { id } = useParams();
  const [edit, setEdit] = useState(false);
  const farmer = useLive(() => db.farmers.get(id!), [id], undefined);
  const plots = useLive(() => db.plots.where('farmer_id').equals(id!).toArray(), [id], []);
  const consents = useLive(() => db.consents.where('farmer_id').equals(id!).toArray(), [id], []);
  if (!farmer) return <p>{tr('loading')}</p>;
  const canWrite = hasRole('technician', 'coop_admin', 'platform_admin');
  return (
    <div>
      <h2>{farmerName(farmer)} <small>{String(farmer.code)}</small> {farmer.synthetic ? <span className="badge grey">{tr('synthetic')}</span> : null}</h2>
      {edit ? <FarmerForm initial={farmer} onDone={() => setEdit(false)} /> : (
        <dl className="kv">
          <dt>{tr('dni')}</dt><dd>{String(farmer.dni ?? '—')}</dd>
          <dt>{tr('phone')}</dt><dd>{String(farmer.phone ?? '—')}</dd>
          <dt>{tr('birth_year')}</dt><dd>{String(farmer.birth_year ?? '—')}</dd>
          {canWrite && <dd><button className="link" onClick={() => setEdit(true)}>✎</button></dd>}
        </dl>
      )}
      <h3>{tr('plots')}</h3>
      <ul className="list">
        {plots.filter((p) => !p.deleted_at).map((p) => {
          const ok = isDdsReady(plotIssues(p));
          return <li key={p.id}><Link to={`/plots/${p.id}`}>{ok ? '✅' : '⚠️'} <b>{String(p.code)}</b> {p.measured_area_ha != null ? `${Number(p.measured_area_ha).toFixed(2)} ha` : ''} <small>{String(p.crop ?? '')}</small></Link></li>;
        })}
      </ul>
      {canWrite && <Link className="btn" to={`/plots/new?farmer=${id}`}>＋ {tr('new_plot')}</Link>}
      <h3>{tr('consents')}</h3>
      <ConsentList farmerId={id!} consents={consents} canWrite={canWrite || hasRole('farmer')} />
    </div>
  );
}

function ConsentList({ farmerId, consents, canWrite }: { farmerId: string; consents: Record<string, unknown>[]; canWrite: boolean }) {
  const [adding, setAdding] = useState(false);
  const [purposes, setPurposes] = useState<string[]>(['registry', 'eudr_dds', 'satellite_monitoring']);
  const [sig, setSig] = useState<Blob | null>(null);
  const [witness, setWitness] = useState('');
  const active = consents.filter((c) => !c.revoked_at);
  const grant = async () => {
    if (!sig) return alert(tr('sign_here'));
    const fileId = await addFile(sig, 'signature');
    const now = new Date().toISOString();
    for (const p of purposes) {
      await save('consents', uuid(), { farmer_id: farmerId, purpose: p, text_version: CONSENT_TEXT_VERSION, method: 'signature', signature_file_id: fileId, witness_name: witness || null, granted_at: now });
    }
    setAdding(false); setSig(null);
  };
  const revoke = async (c: Record<string, unknown>) => {
    const reason = prompt(tr('revoke') + '?');
    if (reason === null) return;
    await save('consents', c.id as string, { revoked_at: new Date().toISOString(), revoked_reason: reason || 'solicitud del productor' });
  };
  return (
    <div>
      <ul className="list" data-testid="consents">
        {consents.map((c) => (
          <li key={c.id as string} className={c.revoked_at ? 'muted' : ''}>
            {c.revoked_at ? '✗' : '✓'} {PURPOSE_LABEL[c.purpose as string] ?? String(c.purpose)} <small>{new Date(c.granted_at as string).toLocaleDateString()} · {String(c.method)}</small>
            {c.revoked_at ? <small> · {tr('revoked')} {new Date(c.revoked_at as string).toLocaleDateString()}</small> : canWrite && <button className="link" onClick={() => void revoke(c)}>{tr('revoke')}</button>}
          </li>
        ))}
      </ul>
      {canWrite && !adding && <button onClick={() => setAdding(true)}>＋ {tr('grant')}</button>}
      {adding && (
        <div className="box" data-testid="consent-form">
          <p>{tr('consent_text')}</p>
          {CONSENT_PURPOSES.map((p) => (
            <label key={p} className="check"><input type="checkbox" checked={purposes.includes(p)} disabled={active.some((c) => c.purpose === p)}
              onChange={(e) => setPurposes(e.target.checked ? [...purposes, p] : purposes.filter((x) => x !== p))} /> {PURPOSE_LABEL[p]}</label>
          ))}
          <SignaturePad onChange={setSig} />
          <label>{tr('witness')}<input value={witness} onChange={(e) => setWitness(e.target.value)} /></label>
          <div className="row"><button onClick={() => void grant()} disabled={!purposes.length}>{tr('save')}</button><button className="link" onClick={() => setAdding(false)}>{tr('cancel')}</button></div>
          <small className="muted">Versión del texto: {CONSENT_TEXT_VERSION}. Se registra fecha, hora y finalidad.</small>
        </div>
      )}
    </div>
  );
}
