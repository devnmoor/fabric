import { useEffect, useMemo, useRef, useState } from 'react';
import {
  emitVerilog,
  NetlistSimulator,
  type FabricProject,
  type YosysBit,
  type YosysModule,
  type YosysNetlist,
} from '@fabric/core';
import { api, errorMessage } from '../api/client';
import {
  buildDatapath,
  layoutDatapath,
  type DpGraph,
  type DpLayout,
  type DpNode,
} from '../diagrams/datapath';
import { DatapathDiagram } from '../diagrams/DatapathDiagram';
import { Spinner } from '../components/Layout';
import { HdlEngine } from '../sim/engine';
import type { Simulation } from './useSimulation';

/**
 * The datapath of the design, generated from its netlist: for HDL, from the user's code; for
 * blocks, from the Verilog Fabric generates. Values on the wires follow the simulation.
 */
export function DatapathPanel({
  sim,
  project,
  onOpenLine,
  onSelectBlock,
}: {
  sim: Simulation;
  project: FabricProject;
  onOpenLine(file: string, line: number): void;
  onSelectBlock(id: string): void;
}) {
  const [blocksModule, setBlocksModule] = useState<YosysModule | null>(null);
  const [error, setError] = useState<{ message: string; log?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const generated = useMemo(
    () =>
      sim.kind === 'blocks' && sim.compiled.program ? emitVerilog(sim.compiled.program) : null,
    [sim.kind, sim.compiled],
  );

  // Block programs: elaborate the generated Verilog on the server (debounced).
  useEffect(() => {
    if (!generated) {
      setBlocksModule(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await api.post<{
          ok: boolean;
          netlist?: YosysNetlist;
          error?: string;
          log?: string;
        }>(
          '/api/hdl/analyze',
          { files: [{ name: 'blocks.v', content: generated.code }], top: 'fabric_core' },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (res.ok && res.netlist) {
          setBlocksModule(res.netlist.modules.fabric_core ?? null);
          setError(null);
        } else setError({ message: res.error ?? 'Could not build the datapath.', log: res.log });
      } catch (e) {
        if (!controller.signal.aborted) setError({ message: errorMessage(e) });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 700);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [generated, attempt]);

  const module = sim.kind === 'hdl' ? sim.hdl.module : blocksModule;
  const graph: DpGraph | null = useMemo(
    () => (module ? buildDatapath(module, showAll ? 2000 : 250) : null),
    [module, showAll],
  );
  const [layout, setLayout] = useState<DpLayout | null>(null);
  useEffect(() => {
    let cancelled = false;
    setLayout(null);
    if (graph) void layoutDatapath(graph).then((l) => !cancelled && setLayout(l));
    return () => {
      cancelled = true;
    };
  }, [graph]);

  // Live values. HDL: straight from the running simulator. Blocks: a shadow netlist simulator
  // replays the recorded button/switch history up to the current tick.
  const shadow = useRef<{ sim: NetlistSimulator; tick: number } | null>(null);
  useEffect(() => {
    shadow.current = null;
    if (sim.kind === 'blocks' && blocksModule) {
      try {
        shadow.current = { sim: new NetlistSimulator(blocksModule), tick: 0 };
      } catch {
        shadow.current = null;
      }
    }
  }, [sim.kind, blocksModule]);

  let bitValue: ((bit: YosysBit) => number) | null = null;
  if (sim.engine instanceof HdlEngine) {
    const live = sim.engine.sim;
    bitValue = (b) => live.bitValue(b);
  } else if (shadow.current) {
    const s = shadow.current;
    const h = sim.debug.history;
    const target = sim.snapshot.tick;
    if (s.tick > target) {
      s.sim.reset();
      s.tick = 0;
    }
    if (h.start === 0 || s.tick >= h.start) {
      for (let t = s.tick + 1; t <= target; t++) {
        const packed = h.inputs[t - h.start] ?? 0;
        s.sim.setInput('btn', packed & 15);
        s.sim.setInput('sw', (packed >> 4) & 15);
        s.sim.tick();
      }
      s.tick = target;
      bitValue = (b) => s.sim.bitValue(b);
    }
  }

  const onNodeClick = (n: DpNode) => {
    if (!n.src) return;
    if (sim.kind === 'hdl') onOpenLine(n.src.file, n.src.line);
    else if (generated) {
      for (const [blockId, lines] of Object.entries(generated.blockLines))
        if (lines.includes(n.src.line)) return onSelectBlock(blockId);
    }
  };

  if (sim.kind === 'hdl' && !module)
    return (
      <p className="panel-empty">
        {sim.hdl.state === 'analyzing'
          ? 'Checking your HDL…'
          : 'Fix the problems first: the datapath is generated from your working design.'}
      </p>
    );
  if (sim.kind === 'blocks' && !generated)
    return <p className="panel-empty">Fix the problems in your blocks first.</p>;
  if (error)
    return (
      <div className="panel-empty">
        <p>The datapath couldn't be drawn: {error.message}</p>
        <button
          className="btn btn-ghost btn-small"
          onClick={() => {
            setError(null);
            setAttempt((a) => a + 1);
          }}
        >
          Try again
        </button>
        {error.log && (
          <details>
            <summary>Details</summary>
            <pre className="code-preview">{error.log}</pre>
          </details>
        )}
      </div>
    );
  if (!graph || !layout || loading) return <Spinner label="Drawing the datapath…" />;

  return (
    <div className="dp-panel">
      <p className="muted small">
        {sim.kind === 'blocks'
          ? 'The hardware Fabric builds from your blocks.'
          : `Module ${project.top.kind === 'hdl' ? project.top.module : ''}, flattened.`}{' '}
        Wires show live values; click a component to see where it comes from. Drag to pan, scroll to
        zoom.
      </p>
      {graph.truncated && (
        <p className="muted small">
          This design is big, so only part of it is shown.{' '}
          <button className="btn btn-link btn-small" onClick={() => setShowAll(true)}>
            Show everything
          </button>
        </p>
      )}
      <DatapathDiagram
        graph={graph}
        layout={layout}
        bitValue={bitValue}
        version={sim.snapshot.tick + sim.debug.version}
        onNodeClick={onNodeClick}
      />
    </div>
  );
}
