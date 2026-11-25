import type { Diagnostic } from '@fabric/core';

const ICON: Record<Diagnostic['severity'], string> = { error: '⛔', warning: '⚠️', info: 'ℹ️' };

export function ProblemsPanel({
  diagnostics,
  onSelect,
}: {
  diagnostics: Diagnostic[];
  onSelect(blockId: string): void;
}) {
  if (diagnostics.length === 0) {
    return <p className="panel-empty">No problems. Your blocks are ready to become hardware.</p>;
  }
  const order = { error: 0, warning: 1, info: 2 };
  const sorted = [...diagnostics].sort((a, b) => order[a.severity] - order[b.severity]);
  return (
    <ul className="problems">
      {sorted.map((d, i) => (
        <li key={i} className={`problem problem-${d.severity}`}>
          <span aria-hidden="true">{ICON[d.severity]}</span>
          <span className="problem-text">{d.message}</span>
          {d.blockId && (
            <button className="btn btn-link btn-small" onClick={() => onSelect(d.blockId!)}>
              Show block
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
