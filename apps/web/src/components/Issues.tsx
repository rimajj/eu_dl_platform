import type { Issue } from '@chacra/shared';
import { tr } from '../i18n';

export function IssueList({ issues }: { issues: Issue[] }) {
  if (!issues.length) return <p className="ok">✓ {tr('no_issues')}</p>;
  return (
    <ul className="issues" data-testid="issues">
      {issues.map((i, n) => (
        <li key={n} className={i.severity}><b>{i.severity === 'error' ? '⛔' : i.severity === 'warning' ? '⚠️' : 'ℹ️'}</b> {tr(i.messageKey, i.params)} <code>{i.code}</code></li>
      ))}
    </ul>
  );
}

export function Badge({ kind, children }: { kind: string; children: React.ReactNode }) {
  return <span className={`badge ${kind}`}>{children}</span>;
}
