import { useMemo, useState } from 'react';
import {
  extractFsm,
  fsmCandidates,
  observedFsmGraph,
  programFsmGraphs,
  type FsmGraph,
  type FsmGraphState,
} from '@fabric/core';
import { FsmDiagram, type Positions } from '../diagrams/FsmDiagram';
import { HdlEngine } from '../sim/engine';
import type { Simulation } from './useSimulation';

/**
 * State diagrams generated from the design: one per block script, the state machines found in
 * HDL registers, and "observed" diagrams built from what any signal actually did.
 */
export function FsmPanel({
  sim,
  layouts,
  onLayoutChange,
  onSelectBlock,
  onOpenLine,
}: {
  sim: Simulation;
  layouts: Record<string, Positions>;
  onLayoutChange(id: string, positions: Positions): void;
  onSelectBlock(id: string): void;
  onOpenLine(file: string, line: number): void;
}) {
  const engine = sim.engine;
  const [choice, setChoice] = useState('');
  const [observedSignal, setObservedSignal] = useState<string>('');
  const [observedVersion, setObservedVersion] = useState(0);

  const blockGraphs = useMemo(
    () =>
      sim.kind === 'blocks' && sim.compiled.program ? programFsmGraphs(sim.compiled.program) : [],
    [sim.kind, sim.compiled],
  );
  const hdlSim = engine instanceof HdlEngine ? engine.sim : null;
  const candidates = useMemo(() => (hdlSim ? fsmCandidates(hdlSim) : []), [hdlSim]);
  const otherRegs = useMemo(
    () =>
      hdlSim
        ? hdlSim.signals.filter((s) => s.kind === 'reg' && s.width <= 10 && !candidates.includes(s))
        : [],
    [hdlSim, candidates],
  );

  const options: { id: string; label: string }[] = [
    ...blockGraphs.map((g) => ({ id: g.id, label: g.title })),
    ...candidates.map((s) => ({ id: `hdl:${s.name}`, label: `${s.name} (state machine)` })),
    ...otherRegs.map((s) => ({ id: `hdl:${s.name}`, label: `${s.name} (register)` })),
    { id: 'observed', label: 'Observed: what a signal did in the simulation…' },
  ];
  const selected = options.find((o) => o.id === choice)?.id ?? options[0]?.id ?? 'observed';

  const graph: FsmGraph | null = useMemo(() => {
    if (selected === 'observed') {
      if (!engine) return null;
      const index = engine.signals.findIndex((s) => s.id === observedSignal);
      if (index < 0) return null;
      const h = sim.debug.history;
      const values: (number | null)[] = [];
      for (let t = h.start; t <= h.end; t++) {
        const v = h.at(t)?.[index];
        values.push(v === null || v === undefined ? null : Number(v));
      }
      return observedFsmGraph(engine.signals[index]!.name, values, engine.signals[index]!.labels);
    }
    if (selected.startsWith('hdl:') && hdlSim) {
      try {
        return extractFsm(hdlSim, selected.slice(4));
      } catch (e) {
        return {
          id: selected,
          title: selected,
          states: [],
          transitions: [],
          initial: null,
          notes: [String(e)],
        };
      }
    }
    return blockGraphs.find((g) => g.id === selected) ?? null;
    // observedVersion forces a refresh of observed graphs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, blockGraphs, hdlSim, observedSignal, observedVersion, engine]);

  // Which state is active right now.
  let active: string | null = null;
  if (graph && engine) {
    if (selected.startsWith('script-')) {
      const index = blockGraphs.findIndex((g) => g.id === selected);
      const state = sim.snapshot.scriptStates[index];
      if (state !== undefined) active = `s${state}`;
    } else if (selected.startsWith('hdl:') && hdlSim) {
      const v = hdlSim.get(selected.slice(4));
      active = v === null ? null : `v${v}`;
    } else if (selected === 'observed') {
      const index = engine.signals.findIndex((s) => s.id === observedSignal);
      const v = sim.debug.history.at(sim.debug.history.end)?.[index];
      active = v === null || v === undefined ? null : `v${Number(v)}`;
    }
  }

  const onStateClick = (s: FsmGraphState) => {
    if (s.blockId) onSelectBlock(s.blockId);
    else if (s.src) onOpenLine(s.src.file, s.src.line);
  };

  if (!engine && blockGraphs.length === 0)
    return (
      <p className="panel-empty">
        {sim.kind === 'hdl' && sim.hdl.state === 'analyzing'
          ? 'Checking your HDL…'
          : 'Fix the problems first: the diagrams are generated from your working design.'}
      </p>
    );

  return (
    <div className="fsm-panel">
      <div className="fsm-toolbar">
        <select
          className="select select-small"
          value={selected}
          onChange={(e) => setChoice(e.target.value)}
          aria-label="Which state machine"
        >
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        {selected === 'observed' && engine && (
          <>
            <select
              className="select select-small"
              value={observedSignal}
              onChange={(e) => setObservedSignal(e.target.value)}
              aria-label="Signal to observe"
            >
              <option value="">Pick a signal…</option>
              {engine.signals
                .filter((s) => s.width <= 16)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
            <button
              className="btn btn-ghost btn-small"
              onClick={() => setObservedVersion((v) => v + 1)}
            >
              Refresh
            </button>
          </>
        )}
      </div>
      {graph && graph.states.length > 0 ? (
        <FsmDiagram
          graph={graph}
          active={active}
          positions={layouts[graph.id]}
          onPositionsChange={(p) => onLayoutChange(graph.id, p)}
          onStateClick={onStateClick}
        />
      ) : (
        <p className="panel-empty">
          {selected === 'observed'
            ? 'Pick a signal, run the simulation, then Refresh to see which values followed which.'
            : 'Nothing to show yet.'}
        </p>
      )}
      {graph && (
        <ul className="fsm-notes">
          {graph.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
          <li className="muted">
            Highlighted: the current state. Drag states to rearrange (saved with the project);
            scroll to zoom; click a state to see its {sim.kind === 'blocks' ? 'block' : 'code'}.
          </li>
        </ul>
      )}
    </div>
  );
}
