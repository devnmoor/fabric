import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  compileProject,
  Simulator,
  type CompileResult,
  type FabricProject,
  type SimSnapshot,
} from '@fabric/core';

export type Speed = 1 | 0.25 | 0.05;

export interface Simulation {
  compiled: CompileResult;
  snapshot: SimSnapshot;
  running: boolean;
  speed: Speed;
  setSpeed(speed: Speed): void;
  /** Green flag: reset and run. */
  start(): void;
  stop(): void;
  /** Advance one clock tick (pauses first). */
  step(): void;
  buttons: boolean[];
  switches: boolean[];
  setButton(index: number, pressed: boolean): void;
  setSwitch(index: number, on: boolean): void;
}

/** Most ticks simulated per animation frame (keeps the page responsive). */
const MAX_TICKS_PER_FRAME = 400;

const emptySnapshot = (sim: Simulator | null): SimSnapshot =>
  sim?.snapshot() ?? {
    tick: 0,
    leds: Array(8).fill(false),
    display: { on: false, value: 0 },
    variables: [],
    timerMs: 0,
    activeBlocks: [],
  };

/** Compiles a project and runs it in the cycle-accurate simulator (1 tick = 1 ms at 1× speed). */
export function useSimulation(project: FabricProject): Simulation {
  const compiled = useMemo(() => compileProject(project), [project]);
  const simRef = useRef<Simulator | null>(null);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<Speed>(1);
  const [snapshot, setSnapshot] = useState<SimSnapshot>(() => emptySnapshot(null));
  const [buttons, setButtons] = useState([false, false, false, false]);
  const [switches, setSwitches] = useState([false, false, false, false]);
  const inputs = useRef({ buttons, switches });
  inputs.current = { buttons, switches };
  const runningRef = useRef(running);
  runningRef.current = running;

  const makeSim = useCallback((): Simulator | null => {
    if (!compiled.program) return null;
    const sim = new Simulator(compiled.program);
    inputs.current.buttons.forEach((p, i) => sim.setButton(i, p));
    inputs.current.switches.forEach((on, i) => sim.setSwitch(i, on));
    return sim;
  }, [compiled]);

  // New program: like re-flashing the chip. Keep running if it was running.
  useEffect(() => {
    simRef.current = makeSim();
    if (!simRef.current) setRunning(false);
    setSnapshot(emptySnapshot(simRef.current));
  }, [makeSim]);

  // Animation loop.
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    let last = performance.now();
    let carry = 0;
    const loop = (now: number) => {
      const sim = simRef.current;
      if (!sim) return;
      carry += (now - last) * speed;
      last = now;
      const ticks = Math.min(MAX_TICKS_PER_FRAME, Math.floor(carry));
      carry -= ticks;
      if (carry > MAX_TICKS_PER_FRAME) carry = 0; // fell behind (tab in background): don't try to catch up
      if (ticks > 0) {
        sim.run(ticks);
        setSnapshot(sim.snapshot());
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [running, speed]);

  const start = useCallback(() => {
    const sim = makeSim();
    simRef.current = sim;
    if (!sim) return;
    setSnapshot(sim.snapshot());
    setRunning(true);
  }, [makeSim]);

  const stop = useCallback(() => setRunning(false), []);

  const step = useCallback(() => {
    setRunning(false);
    if (!simRef.current) simRef.current = makeSim();
    const sim = simRef.current;
    if (!sim) return;
    sim.tick();
    setSnapshot(sim.snapshot());
  }, [makeSim]);

  const setButton = useCallback((index: number, pressed: boolean) => {
    setButtons((b) => (b[index] === pressed ? b : b.map((v, i) => (i === index ? pressed : v))));
    simRef.current?.setButton(index, pressed);
  }, []);

  const setSwitch = useCallback((index: number, on: boolean) => {
    setSwitches((s) => s.map((v, i) => (i === index ? on : v)));
    simRef.current?.setSwitch(index, on);
  }, []);

  return {
    compiled,
    snapshot,
    running,
    speed,
    setSpeed,
    start,
    stop,
    step,
    buttons,
    switches,
    setButton,
    setSwitch,
  };
}
