import { useEffect, useMemo, useState } from 'react';
import { toVcd, Waveform, type Radix } from '../debug/Waveform';
import { downloadBlob } from '../lib/format';
import { formatValue } from '../sim/engine';
import type { Simulation, Watchpoint } from './useSimulation';

const OPS: Watchpoint['op'][] = ['changes', 'rises', 'falls', '==', '!=', '>', '<'];

/**
 * The debugger: run/step/rewind, breakpoints on blocks, watchpoints on signals, a waveform
 * view of everything that happened, and VCD export.
 */
export function DebugPanel({
  sim,
  onSelectBlock,
  selectedBlockId,
  onOpenLine,
}: {
  sim: Simulation;
  onSelectBlock(id: string): void;
  selectedBlockId: string | null;
  onOpenLine(file: string, line: number): void;
}) {
  const { debug, engine } = sim;
  const signals = useMemo(() => engine?.signals ?? [], [engine]);
  const signalKey = signals.map((s) => s.id).join('|');
  const [rows, setRows] = useState<number[]>([]);
  const [radix, setRadix] = useState<Radix>('dec');
  const [cursor, setCursor] = useState<number | null>(null);
  const [adding, setAdding] = useState('');
  const [wp, setWp] = useState<{ signal: string; op: Watchpoint['op']; value: string }>({
    signal: '',
    op: 'changes',
    value: '0',
  });

  // Default rows: board signals and registers (up to 10), recomputed for a new design.
  useEffect(() => {
    const preferred = signals
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.group !== 'Wires' && s.id !== 'timer' && s.id !== 'display')
      .slice(0, 10)
      .map(({ i }) => i);
    setRows(preferred);
    setCursor(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signalKey]);

  // Labels for blocks with breakpoints.
  const blockLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const script of sim.compiled.program?.scripts ?? [])
      for (const st of script.states) map.set(st.blockId, st.label);
    return map;
  }, [sim.compiled]);

  if (!engine) {
    return (
      <p className="panel-empty">
        {sim.kind === 'hdl' && sim.hdl.state === 'analyzing'
          ? 'Checking your HDL…'
          : 'Fix the problems first, then the debugger can run your design.'}
      </p>
    );
  }

  const groups = [...new Set(signals.map((s) => s.group))];
  const hdlInputs =
    sim.kind === 'hdl'
      ? signals.filter((s) => s.group === 'Inputs' && s.id !== 'btn' && s.id !== 'sw')
      : [];
  const latest = debug.history.at(cursor ?? debug.history.end);

  return (
    <div className="debug-panel">
      <div className="debug-controls">
        {sim.running ? (
          <button className="btn btn-small btn-ghost" onClick={sim.stop}>
            Pause
          </button>
        ) : (
          <button
            className="btn btn-small btn-primary"
            onClick={() => (sim.snapshot.tick === 0 ? sim.start() : sim.resume())}
          >
            {sim.snapshot.tick === 0 ? 'Start' : 'Continue'}
          </button>
        )}
        <button
          className="btn btn-small btn-ghost"
          onClick={() => debug.stepTicks(1)}
          title="One clock tick"
        >
          Step
        </button>
        <button className="btn btn-small btn-ghost" onClick={() => debug.stepTicks(10)}>
          +10
        </button>
        <button className="btn btn-small btn-ghost" onClick={() => debug.stepTicks(100)}>
          +100
        </button>
        <button
          className="btn btn-small btn-ghost"
          onClick={() => debug.seek(sim.snapshot.tick - 1)}
          disabled={sim.snapshot.tick <= debug.history.start}
          title="Go back one tick (time travel)"
        >
          ◀ Back
        </button>
        <span className="muted small">tick {sim.snapshot.tick}</span>
      </div>
      {debug.pausedReason && <p className="debug-reason">{debug.pausedReason}</p>}

      <section>
        <h3>Waveforms</h3>
        <div className="wave-options">
          <select
            className="select select-small"
            value={adding}
            onChange={(e) => {
              const i = Number(e.target.value);
              if (e.target.value !== '' && !rows.includes(i)) setRows([...rows, i]);
              setAdding('');
            }}
            aria-label="Add a signal"
          >
            <option value="">+ Add signal…</option>
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {signals.map((s, i) =>
                  s.group === g ? (
                    <option key={s.id} value={i} disabled={rows.includes(i)}>
                      {s.name} [{s.width}]
                    </option>
                  ) : null,
                )}
              </optgroup>
            ))}
          </select>
          <select
            className="select select-small"
            value={radix}
            onChange={(e) => setRadix(e.target.value as Radix)}
            aria-label="Number format"
          >
            <option value="dec">Decimal</option>
            <option value="hex">Hex</option>
            <option value="bin">Binary</option>
          </select>
          <button
            className="btn btn-ghost btn-small"
            onClick={() =>
              downloadBlob('fabric-waves.vcd', toVcd(signals, debug.history), 'text/plain')
            }
            title="For GTKWave or Surfer"
          >
            Export VCD
          </button>
          {cursor !== null && cursor < debug.history.end && (
            <button className="btn btn-small btn-ghost" onClick={() => debug.seek(cursor)}>
              Rewind to tick {cursor}
            </button>
          )}
        </div>
        <Waveform
          signals={signals}
          rows={rows}
          history={debug.history}
          version={debug.version}
          radix={radix}
          cursor={cursor}
          onCursor={setCursor}
          onRemove={(i) => setRows(rows.filter((_, j) => j !== i))}
        />
        <p className="muted small">
          Click the waves to put the cursor on a tick; Ctrl/⌘ + scroll zooms. The last{' '}
          {debug.history.capacity.toLocaleString()} ticks are kept.
        </p>
      </section>

      {hdlInputs.length > 0 && (
        <section>
          <h3>Inputs</h3>
          <p className="muted small">These inputs aren't buttons or switches. Set them here.</p>
          {hdlInputs.map((s) => (
            <label key={s.id} className="debug-input">
              <span>
                {s.name} [{s.width}]
              </span>
              <input
                className="input input-small"
                type="number"
                min={0}
                defaultValue={0}
                onChange={(e) => debug.setInput(s.id, Number(e.target.value) || 0)}
              />
            </label>
          ))}
        </section>
      )}

      <section>
        <h3>Breakpoints</h3>
        {sim.kind === 'blocks' && (
          <>
            <p className="muted small">
              Right-click a block and choose <em>Add breakpoint</em>: the simulator pauses when a
              script reaches it.
            </p>
            {selectedBlockId && blockLabels.has(selectedBlockId) && (
              <button
                className="btn btn-ghost btn-small"
                onClick={() => debug.toggleBlockBreakpoint(selectedBlockId)}
              >
                {debug.blockBreakpoints.has(selectedBlockId)
                  ? 'Remove breakpoint from'
                  : 'Add breakpoint to'}{' '}
                the selected block
              </button>
            )}
            <ul className="bp-list">
              {[...debug.blockBreakpoints].map((id) => (
                <li key={id}>
                  <button className="btn btn-link btn-small" onClick={() => onSelectBlock(id)}>
                    {blockLabels.get(id) ?? 'block'}
                  </button>
                  <button
                    className="btn btn-link btn-small"
                    onClick={() => debug.toggleBlockBreakpoint(id)}
                  >
                    remove
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <form
          className="wp-form"
          onSubmit={(e) => {
            e.preventDefault();
            const signal = wp.signal || signals[0]?.id;
            if (!signal) return;
            debug.addWatchpoint({ signal, op: wp.op, value: Number(wp.value) || 0 });
          }}
        >
          <span>Pause when</span>
          <select
            className="select select-small"
            value={wp.signal}
            onChange={(e) => setWp({ ...wp, signal: e.target.value })}
          >
            {signals.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            className="select select-small"
            value={wp.op}
            onChange={(e) => setWp({ ...wp, op: e.target.value as Watchpoint['op'] })}
          >
            {OPS.map((op) => (
              <option key={op} value={op}>
                {op === 'changes'
                  ? 'changes'
                  : op === 'rises'
                    ? 'becomes non-zero'
                    : op === 'falls'
                      ? 'becomes 0'
                      : `becomes ${op}`}
              </option>
            ))}
          </select>
          {!['changes', 'rises', 'falls'].includes(wp.op) && (
            <input
              className="input input-small"
              type="number"
              value={wp.value}
              onChange={(e) => setWp({ ...wp, value: e.target.value })}
              aria-label="Value"
            />
          )}
          <button className="btn btn-small btn-ghost" type="submit">
            Add
          </button>
        </form>
        <ul className="bp-list">
          {debug.watchpoints.map((w) => {
            const s = signals.find((x) => x.id === w.signal);
            return (
              <li key={w.id}>
                <span>
                  {s?.name ?? w.signal} {w.op}{' '}
                  {['changes', 'rises', 'falls'].includes(w.op) ? '' : w.value}
                </span>
                {s?.src && (
                  <button
                    className="btn btn-link btn-small"
                    onClick={() => onOpenLine(s.src!.file, s.src!.line)}
                  >
                    source
                  </button>
                )}
                <button
                  className="btn btn-link btn-small"
                  onClick={() => debug.removeWatchpoint(w.id)}
                >
                  remove
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section>
        <h3>All values {cursor !== null ? `at tick ${cursor}` : 'now'}</h3>
        <table className="watch-table">
          <tbody>
            {signals.map((s, i) => (
              <tr key={s.id}>
                <td>
                  {s.src ? (
                    <button
                      className="btn btn-link btn-small"
                      onClick={() => onOpenLine(s.src!.file, s.src!.line)}
                    >
                      {s.name}
                    </button>
                  ) : (
                    s.name
                  )}
                </td>
                <td className="muted small">{s.group}</td>
                <td className="mono">
                  {latest ? formatValue(latest[i] ?? null, s.width, radix, s.labels) : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
