import type { Diagnostic } from '@fabric/core';

const ICON: Record<Diagnostic['severity'], string> = { error: '⛔', warning: '⚠️', info: 'ℹ️' };

export function ProblemsPanel({
  diagnostics,
  onSelect,
  onOpenLine,
  analyzing = false,
  kind = 'blocks',
}: {
  diagnostics: Diagnostic[];
  onSelect(blockId: string): void;
  onOpenLine(file: string, line: number): void;
  analyzing?: boolean;
  kind?: 'blocks' | 'hdl';
}) {
  if (diagnostics.length === 0) {
    return (
      <p className="panel-empty">
        {analyzing
          ? 'Checking your HDL…'
          : kind === 'hdl'
            ? 'No problems. Your HDL is ready to simulate and build.'
            : 'No problems. Your blocks are ready to become hardware.'}
      </p>
    );
  }
  const order = { error: 0, warning: 1, info: 2 };
  const sorted = [...diagnostics].sort((a, b) => order[a.severity] - order[b.severity]);
  return (
    <ul className="problems">
      {analyzing && <li className="problem muted small">Checking your HDL…</li>}
      {sorted.map((d, i) => (
        <li key={i} className={`problem problem-${d.severity}`}>
          <span aria-hidden="true">{ICON[d.severity]}</span>
          <span className="problem-text">
            {d.file && (
              <span className="problem-where">
                {d.file}
                {d.line ? `:${d.line}` : ''}
              </span>
            )}
            {d.message}
          </span>
          {d.blockId && (
            <button className="btn btn-link btn-small" onClick={() => onSelect(d.blockId!)}>
              Show block
            </button>
          )}
          {d.file && (
            <button
              className="btn btn-link btn-small"
              onClick={() => onOpenLine(d.file!, d.line ?? 1)}
            >
              Show line
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
