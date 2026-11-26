import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  checkTopPorts,
  compileProject,
  NetlistError,
  projectHdlFiles,
  type CompileResult,
  type Diagnostic,
  type FabricProject,
  type YosysModule,
  type YosysNetlist,
} from '@fabric/core';
import { api, errorMessage } from '../api/client';
import { BlocksEngine, HdlEngine, type BoardView, type Engine, type Value } from '../sim/engine';

export type Speed = 10 | 1 | 0.25 | 0.05;

export interface HdlMessage {
  severity: 'error' | 'warning';
  message: string;
  file?: string;
  line?: number;
}

export interface HdlStatus {
  state: 'off' | 'analyzing' | 'ready' | 'error';
  /** Elaborated top module (ready). */
  module: YosysModule | null;
  messages: HdlMessage[];
  error: string | null;
}

export interface Watchpoint {
  id: string;
  signal: string;
  op: 'changes' | 'rises' | 'falls' | '==' | '!=' | '>' | '<';
  value: number;
}

/** Recorded simulation history: one sample per tick, plus checkpoints for time travel. */
export class History {
  start = 0;
  samples: Value[][] = [];
  inputs: number[] = [];
  checkpoints = new Map<number, unknown>();
  constructor(readonly capacity = 5000) {}
  get end() {
    return this.start + this.samples.length - 1;
  }
  at(tick: number): Value[] | undefined {
    return this.samples[tick - this.start];
  }
  clear(start: number) {
    this.start = start;
    this.samples = [];
    this.inputs = [];
    this.checkpoints.clear();
  }
  push(tick: number, sample: Value[], inputs: number, checkpoint: () => unknown) {
    if (this.samples.length === 0) this.start = tick;
    this.samples.push(sample);
    this.inputs.push(inputs);
    if (tick % CHECKPOINT_EVERY === 0) this.checkpoints.set(tick, checkpoint());
    if (this.samples.length > this.capacity + CHECKPOINT_EVERY * 20) {
      // Drop the oldest ticks, keeping a checkpoint at the new start.
      const keepFrom =
        [...this.checkpoints.keys()]
          .filter((t) => t >= this.end - this.capacity)
          .sort((a, b) => a - b)[0] ?? this.end;
      const drop = keepFrom - this.start;
      this.samples.splice(0, drop);
      this.inputs.splice(0, drop);
      this.start = keepFrom;
      for (const t of this.checkpoints.keys()) if (t < keepFrom) this.checkpoints.delete(t);
    }
  }
  truncateAfter(tick: number) {
    const keep = tick - this.start + 1;
    this.samples.length = Math.max(0, keep);
    this.inputs.length = Math.max(0, keep);
    for (const t of this.checkpoints.keys()) if (t > tick) this.checkpoints.delete(t);
  }
}

const CHECKPOINT_EVERY = 32;
/** Most ticks simulated per animation frame at normal speeds (keeps the page responsive). */
const MAX_TICKS_PER_FRAME = 400;

export interface Debugger {
  history: History;
  /** Increases whenever the history changes (for re-rendering). */
  version: number;
  blockBreakpoints: ReadonlySet<string>;
  toggleBlockBreakpoint(blockId: string): void;
  watchpoints: Watchpoint[];
  addWatchpoint(w: Omit<Watchpoint, 'id'>): void;
  removeWatchpoint(id: string): void;
  pausedReason: string | null;
  /** Rewinds or fast-forwards (within the recorded history) to `tick`. */
  seek(tick: number): void;
  stepTicks(n: number): void;
  /** Drives an HDL input that isn't a button or switch. */
  setInput(name: string, value: number): void;
}

export interface Simulation {
  kind: 'blocks' | 'hdl';
  compiled: CompileResult;
  /** Problems with the current program (blocks or HDL). */
  diagnostics: Diagnostic[];
  hdl: HdlStatus;
  canRun: boolean;
  engine: Engine | null;
  snapshot: BoardView & { tick: number; activeBlocks: (string | null)[]; scriptStates: number[] };
  running: boolean;
  speed: Speed;
  setSpeed(speed: Speed): void;
  /** Green flag: reset and run. */
  start(): void;
  /** Continue running from where it paused. */
  resume(): void;
  stop(): void;
  /** Advance one clock tick (pauses first). */
  step(): void;
  buttons: boolean[];
  switches: boolean[];
  setButton(index: number, pressed: boolean): void;
  setSwitch(index: number, on: boolean): void;
  debug: Debugger;
}

const EMPTY_VIEW = {
  tick: 0,
  leds: Array(8).fill(false) as boolean[],
  display: { on: false, value: 0 },
  variables: [],
  activeBlocks: [],
  scriptStates: [],
};

const NO_HDL: HdlStatus = { state: 'off', module: null, messages: [], error: null };

/** Elaborates the project's HDL on the server whenever it changes (debounced). */
function useHdlAnalysis(project: FabricProject): HdlStatus {
  const top = project.top.kind === 'hdl' ? project.top.module : null;
  const files = useMemo(() => projectHdlFiles(project), [project]);
  const key = top ? JSON.stringify({ top, files }) : null;
  const [status, setStatus] = useState<HdlStatus>(NO_HDL);
  useEffect(() => {
    if (!key || !top) {
      setStatus(NO_HDL);
      return;
    }
    if (files.length === 0) {
      setStatus({ state: 'error', module: null, messages: [], error: 'Add an HDL file first.' });
      return;
    }
    const controller = new AbortController();
    setStatus((s) => ({ ...s, state: 'analyzing' }));
    const timer = setTimeout(async () => {
      try {
        const res = await api.post<{
          ok: boolean;
          netlist?: YosysNetlist;
          messages: HdlMessage[];
          error?: string;
        }>('/api/hdl/analyze', { files, top }, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!res.ok || !res.netlist)
          setStatus({
            state: 'error',
            module: null,
            messages: res.messages,
            error: res.error ?? 'Analysis failed',
          });
        else
          setStatus({
            state: 'ready',
            module: res.netlist.modules[top] ?? Object.values(res.netlist.modules)[0] ?? null,
            messages: res.messages,
            error: null,
          });
      } catch (e) {
        if (controller.signal.aborted) return;
        setStatus({ state: 'error', module: null, messages: [], error: errorMessage(e) });
      }
    }, 600);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return status;
}

/**
 * Compiles a project (blocks, or HDL through the server) and runs it on the virtual board,
 * with a debugger: history for waveforms and time travel, breakpoints and watchpoints.
 */
export function useSimulation(project: FabricProject): Simulation {
  const kind = project.top.kind;
  const compiled = useMemo(() => compileProject(project), [project]);
  const hdl = useHdlAnalysis(project);

  const { factory, diagnostics } = useMemo(() => {
    if (kind === 'blocks') {
      const program = compiled.program;
      return {
        factory: program ? () => new BlocksEngine(program) : null,
        diagnostics: compiled.diagnostics,
      };
    }
    const diags: Diagnostic[] = hdl.messages.map((m) => ({
      severity: m.severity,
      code: 'hdl',
      message: m.message,
      file: m.file,
      line: m.line,
    }));
    if (hdl.state === 'error' && !diags.some((d) => d.severity === 'error'))
      diags.push({ severity: 'error', code: 'hdl', message: hdl.error ?? 'Analysis failed' });
    const module = hdl.module;
    if (!module) return { factory: null, diagnostics: diags };
    for (const d of checkTopPorts(module).diagnostics)
      diags.push({
        ...d,
        severity: 'warning',
        message: `${d.message} In the simulator, set it from the Debug tab.`,
      });
    try {
      // Build once here to report simulator errors (latches, extra clocks...) as problems.
      new HdlEngine(module);
      return { factory: () => new HdlEngine(module), diagnostics: diags };
    } catch (e) {
      const err = e as NetlistError;
      diags.push({
        severity: 'error',
        code: 'hdl-sim',
        message: err.message,
        file: err.src?.file,
        line: err.src?.line,
      });
      return { factory: null, diagnostics: diags };
    }
  }, [kind, compiled, hdl]);

  const engineRef = useRef<Engine | null>(null);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<Speed>(1);
  const [view, setView] = useState<Simulation['snapshot']>(EMPTY_VIEW);
  const [buttons, setButtons] = useState([false, false, false, false]);
  const [switches, setSwitches] = useState([false, false, false, false]);
  const inputs = useRef({ buttons, switches });
  inputs.current = { buttons, switches };
  const history = useRef(new History()).current;
  const [version, setVersion] = useState(0);
  const [blockBreakpoints, setBlockBreakpoints] = useState<ReadonlySet<string>>(new Set());
  const [watchpoints, setWatchpoints] = useState<Watchpoint[]>([]);
  const [pausedReason, setPausedReason] = useState<string | null>(null);
  const debugRef = useRef({ blockBreakpoints, watchpoints });
  debugRef.current = { blockBreakpoints, watchpoints };
  const forcedInputs = useRef(new Map<string, number>());

  const packInputs = () =>
    inputs.current.buttons.reduce((n, b, i) => n | (b ? 1 << i : 0), 0) |
    inputs.current.switches.reduce((n, b, i) => n | (b ? 1 << (i + 4) : 0), 0);

  const record = useCallback((engine: Engine) => {
    history.push(engine.ticks, engine.sample(), packInputs(), () => engine.checkpoint());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshView = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return setView(EMPTY_VIEW);
    setView({
      ...engine.board(),
      tick: engine.ticks,
      activeBlocks: engine.activeBlocks(),
      scriptStates: engine.scriptStates(),
    });
    setVersion((v) => v + 1);
  }, []);

  const makeEngine = useCallback((): Engine | null => {
    if (!factory) return null;
    const engine = factory();
    inputs.current.buttons.forEach((p, i) => engine.setButton(i, p));
    inputs.current.switches.forEach((on, i) => engine.setSwitch(i, on));
    if (engine instanceof HdlEngine)
      for (const [name, value] of forcedInputs.current) {
        const s = engine.sim.signal(name);
        if (s?.kind === 'input') engine.sim.setInput(name, value);
      }
    history.clear(0);
    record(engine);
    return engine;
  }, [factory, history, record]);

  // New program: like re-flashing the chip. Keep running if it was running.
  useEffect(() => {
    engineRef.current = makeEngine();
    if (!engineRef.current) setRunning(false);
    setPausedReason(null);
    refreshView();
  }, [makeEngine, refreshView]);

  /** Runs one tick and checks breakpoints. Returns a reason to pause, or null. */
  const tickOnce = useCallback(
    (engine: Engine): string | null => {
      const before = engine.activeBlocks();
      const prev = history.at(engine.ticks);
      engine.tick();
      record(engine);
      const { blockBreakpoints, watchpoints } = debugRef.current;
      if (blockBreakpoints.size) {
        const after = engine.activeBlocks();
        for (let i = 0; i < after.length; i++) {
          const id = after[i];
          if (id && id !== before[i] && blockBreakpoints.has(id))
            return `Paused at a breakpoint (script ${i + 1}).`;
        }
      }
      if (watchpoints.length && prev) {
        const cur = history.at(engine.ticks)!;
        for (const w of watchpoints) {
          const index = engine.signals.findIndex((s) => s.id === w.signal);
          if (index < 0) continue;
          const a = prev[index];
          const b = cur[index];
          const num = (v: Value | undefined) => (v === null || v === undefined ? NaN : Number(v));
          const hit =
            w.op === 'changes'
              ? a !== b
              : w.op === 'rises'
                ? num(a) === 0 && num(b) !== 0 && !Number.isNaN(num(b))
                : w.op === 'falls'
                  ? num(a) !== 0 && num(b) === 0
                  : w.op === '=='
                    ? num(b) === w.value && num(a) !== w.value
                    : w.op === '!='
                      ? num(b) !== w.value && num(a) === w.value
                      : w.op === '>'
                        ? num(b) > w.value && !(num(a) > w.value)
                        : num(b) < w.value && !(num(a) < w.value);
          if (hit) {
            const name = engine.signals[index]!.name;
            return `Paused: ${name} ${w.op === 'changes' || w.op === 'rises' || w.op === 'falls' ? w.op : `${w.op} ${w.value}`}.`;
          }
        }
      }
      return null;
    },
    [history, record],
  );

  // Animation loop.
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    let last = performance.now();
    let carry = 0;
    const perFrame = speed >= 10 ? 4000 : MAX_TICKS_PER_FRAME;
    const loop = (now: number) => {
      const engine = engineRef.current;
      if (!engine) return;
      carry += (now - last) * speed;
      last = now;
      const ticks = Math.min(perFrame, Math.floor(carry));
      carry -= ticks;
      if (carry > perFrame) carry = 0; // fell behind (tab in background): don't catch up
      let reason: string | null = null;
      for (let i = 0; i < ticks && !reason; i++) reason = tickOnce(engine);
      if (ticks > 0) refreshView();
      if (reason) {
        setPausedReason(reason);
        setRunning(false);
        return;
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [running, speed, tickOnce, refreshView]);

  const start = useCallback(() => {
    const engine = makeEngine();
    engineRef.current = engine;
    setPausedReason(null);
    refreshView();
    if (engine) setRunning(true);
  }, [makeEngine, refreshView]);

  const stop = useCallback(() => setRunning(false), []);
  const resume = useCallback(() => {
    if (!engineRef.current) engineRef.current = makeEngine();
    if (engineRef.current) {
      setPausedReason(null);
      setRunning(true);
    }
  }, [makeEngine]);

  const stepTicks = useCallback(
    (n: number) => {
      setRunning(false);
      if (!engineRef.current) engineRef.current = makeEngine();
      const engine = engineRef.current;
      if (!engine) return;
      let reason: string | null = null;
      for (let i = 0; i < n && !reason; i++) reason = tickOnce(engine);
      setPausedReason(reason);
      refreshView();
    },
    [makeEngine, tickOnce, refreshView],
  );
  const step = useCallback(() => stepTicks(1), [stepTicks]);

  const seek = useCallback(
    (tick: number) => {
      const engine = engineRef.current;
      if (!engine || history.samples.length === 0) return;
      setRunning(false);
      const target = Math.max(history.start, Math.min(history.end, Math.round(tick)));
      const base = [...history.checkpoints.keys()]
        .filter((t) => t <= target)
        .sort((a, b) => b - a)[0];
      if (base === undefined) return;
      engine.restore(history.checkpoints.get(base));
      for (let t = base + 1; t <= target; t++) {
        const packed = history.inputs[t - history.start] ?? 0;
        for (let i = 0; i < 4; i++) {
          engine.setButton(i, ((packed >> i) & 1) === 1);
          engine.setSwitch(i, ((packed >> (i + 4)) & 1) === 1);
        }
        engine.tick();
      }
      // Continuing from here starts a new timeline.
      history.truncateAfter(target);
      const packed = history.inputs[target - history.start] ?? 0;
      const b = [0, 1, 2, 3].map((i) => ((packed >> i) & 1) === 1);
      const s = [0, 1, 2, 3].map((i) => ((packed >> (i + 4)) & 1) === 1);
      b.forEach((p, i) => engine.setButton(i, p));
      s.forEach((p, i) => engine.setSwitch(i, p));
      setButtons(b);
      setSwitches(s);
      setPausedReason(`Went back to tick ${target}. Running continues from here.`);
      refreshView();
    },
    [history, refreshView],
  );

  const setButton = useCallback((index: number, pressed: boolean) => {
    setButtons((b) => (b[index] === pressed ? b : b.map((v, i) => (i === index ? pressed : v))));
    engineRef.current?.setButton(index, pressed);
  }, []);

  const setSwitch = useCallback((index: number, on: boolean) => {
    setSwitches((s) => s.map((v, i) => (i === index ? on : v)));
    engineRef.current?.setSwitch(index, on);
  }, []);

  const debug: Debugger = {
    history,
    version,
    blockBreakpoints,
    toggleBlockBreakpoint: (id) =>
      setBlockBreakpoints((s) => {
        const next = new Set(s);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    watchpoints,
    addWatchpoint: (w) =>
      setWatchpoints((list) => [...list, { ...w, id: `w${Date.now()}${list.length}` }]),
    removeWatchpoint: (id) => setWatchpoints((list) => list.filter((w) => w.id !== id)),
    pausedReason,
    seek,
    stepTicks,
    setInput: (name, value) => {
      forcedInputs.current.set(name, value);
      const engine = engineRef.current;
      if (engine instanceof HdlEngine) {
        engine.sim.setInput(name, value);
        refreshView();
      }
    },
  };

  return {
    kind,
    compiled,
    diagnostics,
    hdl,
    canRun: factory !== null,
    engine: engineRef.current,
    snapshot: view,
    running,
    speed,
    setSpeed,
    start,
    resume,
    stop,
    step,
    buttons,
    switches,
    setButton,
    setSwitch,
    debug,
  };
}
