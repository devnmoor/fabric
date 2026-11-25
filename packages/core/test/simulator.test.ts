import { describe, expect, it } from 'vitest';
import {
  broadcast,
  buttonPressed,
  changeVar,
  forever,
  ledOff,
  ledOn,
  ProjectBuilder,
  random,
  repeat,
  setVar,
  showOnLeds,
  toggleLed,
  variable,
  wait,
  waitUntil,
  whenButton,
  whenFlag,
  whenReceive,
} from '../src/blocks/builder.js';
import * as build from '../src/blocks/builder.js';
import { compileProject } from '../src/compiler/index.js';
import type { FabricProject } from '../src/project.js';
import { Simulator } from '../src/sim/simulator.js';

function simulate(project: FabricProject): Simulator {
  const result = compileProject(project);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return new Simulator(result.program!);
}

describe('Simulator', () => {
  it('blinks with the right timing (1 tick = 1 ms)', () => {
    const sim = simulate(
      new ProjectBuilder()
        .script(whenFlag(), forever(ledOn(0), wait(0.5), ledOff(0), wait(0.5)))
        .build(),
    );
    const samples: number[] = [];
    for (let i = 0; i < 3000; i++) {
      sim.tick();
      samples.push(sim.ledBits & 1);
    }
    const changes = samples.filter((v, i) => i > 0 && v !== samples[i - 1]).length;
    expect(changes).toBe(6);
    // On for the 500-tick wait plus the one tick the "turn LED 0 off" block takes.
    const onRun = samples.indexOf(0, samples.indexOf(1)) - samples.indexOf(1);
    expect(onRun).toBe(501);
  });

  it('wraps variables at their bit width', () => {
    const p = new ProjectBuilder();
    const v = p.variable('v', 4);
    p.script(whenFlag(), setVar(v, 14), changeVar(v, 1), changeVar(v, 1), changeVar(v, 1));
    const sim = simulate(p.build());
    sim.run(10);
    expect(sim.variable('v')).toBe(1); // 14 → 15 → 0 → 1
  });

  it('computes multiply, divide and modulo correctly as multi-tick operations', () => {
    const p = new ProjectBuilder();
    const a = p.variable('a', 32);
    const b = p.variable('b', 32);
    const q = p.variable('q', 32);
    const r = p.variable('r', 32);
    const m = p.variable('m', 32);
    const z = p.variable('z', 32);
    p.script(
      whenFlag(),
      setVar(a, 4_000_000_000),
      setVar(b, 977),
      setVar(q, build.divide(variable(a), variable(b))),
      setVar(r, build.mod(variable(a), variable(b))),
      setVar(m, build.multiply(variable(b), variable(b))),
      setVar(z, build.divide(variable(a), build.subtract(variable(b), variable(b)))),
    );
    const result = compileProject(p.build());
    const states = result.program!.scripts[0]!.states;
    expect(states.filter((s) => s.kind === 'seq')).toHaveLength(4);
    const sim = new Simulator(result.program!);
    sim.run(200);
    expect(sim.variable('q')).toBe(Math.floor(4_000_000_000 / 977));
    expect(sim.variable('r')).toBe(4_000_000_000 % 977);
    expect(sim.variable('m')).toBe(977 * 977);
    expect(sim.variable('z')).toBe(0); // dividing by zero gives 0
  });

  it('keeps cheap math in one tick (constants and powers of two)', () => {
    const p = new ProjectBuilder();
    const a = p.variable('a', 16);
    p.script(
      whenFlag(),
      setVar(a, 1000),
      setVar(a, build.add(build.multiply(variable(a), 3), build.divide(variable(a), 8))),
      setVar(a, build.mod(variable(a), 256)),
      showOnLeds(random(1, 6)),
    );
    const result = compileProject(p.build());
    expect(result.program!.scripts[0]!.states.some((s) => s.kind === 'seq')).toBe(false);
    const sim = new Simulator(result.program!);
    sim.run(10);
    expect(sim.variable('a')).toBe((1000 * 3 + 125) % 256);
    expect(sim.ledBits).toBeGreaterThanOrEqual(1);
    expect(sim.ledBits).toBeLessThanOrEqual(6);
  });

  it('runs repeat the right number of times, including from an expression', () => {
    const p = new ProjectBuilder();
    const a = p.variable('a', 16);
    const b = p.variable('b', 16);
    p.script(
      whenFlag(),
      repeat(7, changeVar(a, 1)),
      setVar(b, 3),
      repeat(variable(b), changeVar(b, 10)),
      repeat(0, changeVar(a, 100)),
    );
    const sim = simulate(p.build());
    sim.run(200);
    expect(sim.variable('a')).toBe(7);
    // The count is loaded once on entry, so changing b inside the loop doesn't change how often it runs.
    expect(sim.variable('b')).toBe(33);
  });

  it('debounces buttons and ignores presses while a button script is running', () => {
    const p = new ProjectBuilder();
    const n = p.variable('n', 8);
    p.script(whenButton(0), changeVar(n, 1), wait(0.2));
    const sim = simulate(p.build());
    sim.setButton(0, true);
    sim.run(5);
    sim.setButton(0, false); // 5 ms glitch: ignored by the 10 ms debouncer
    sim.run(50);
    expect(sim.variable('n')).toBe(0);
    sim.setButton(0, true);
    sim.run(50);
    expect(sim.variable('n')).toBe(1);
    sim.setButton(0, false);
    sim.run(30);
    sim.setButton(0, true); // still waiting: press is ignored
    sim.run(30);
    sim.setButton(0, false);
    sim.run(300);
    expect(sim.variable('n')).toBe(1);
    sim.setButton(0, true);
    sim.run(30);
    expect(sim.variable('n')).toBe(2);
  });

  it('restarts "when I receive" scripts on every broadcast', () => {
    const p = new ProjectBuilder();
    const n = p.variable('n', 8);
    p.script(whenFlag(), forever(broadcast('go'), wait(0.01)));
    p.script(whenReceive('go'), setVar(n, 0), wait(0.05), setVar(n, 99));
    const sim = simulate(p.build());
    sim.run(500);
    expect(sim.variable('n')).toBe(0); // always restarted before it finishes waiting
  });

  it('lets later scripts win when two scripts write on the same tick', () => {
    const p = new ProjectBuilder();
    p.script(whenFlag(), ledOn(3));
    p.script(whenFlag(), ledOff(3));
    const result = compileProject(p.build());
    expect(result.diagnostics.some((d) => d.code === 'shared-write')).toBe(true);
    const sim = new Simulator(result.program!);
    sim.run(5);
    expect(sim.ledBits & 0b1000).toBe(0);
  });

  it('keeps random numbers inside the range, even when the ends are swapped', () => {
    const p = new ProjectBuilder();
    const r = p.variable('r', 16);
    p.script(whenFlag(), forever(setVar(r, random(9, 3))));
    const sim = simulate(p.build());
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      sim.tick();
      seen.add(sim.variable('r')!);
    }
    seen.delete(0); // before the first write
    expect([...seen].sort((x, y) => x - y)).toEqual([3, 4, 5, 6, 7, 8, 9]);
  });

  it('waits until a condition is true', () => {
    const p = new ProjectBuilder();
    p.script(whenFlag(), waitUntil(buttonPressed(2)), toggleLed(1));
    const sim = simulate(p.build());
    sim.run(100);
    expect(sim.ledBits).toBe(0);
    sim.setButton(2, true);
    sim.run(20);
    expect(sim.ledBits).toBe(0b10);
  });

  it('reports which block each script is running', () => {
    const p = new ProjectBuilder();
    p.script(whenFlag(), wait(1));
    const result = compileProject(p.build());
    const sim = new Simulator(result.program!);
    sim.tick();
    const waitBlock = result.ast.scripts[0]!.body[0]!.blockId;
    expect(sim.snapshot().activeBlocks).toEqual([waitBlock]);
    sim.run(1000);
    expect(sim.snapshot().activeBlocks).toEqual([null]);
  });

  it('resets to power-on state but keeps switch positions', () => {
    const p = new ProjectBuilder();
    const v = p.variable('v', 8);
    p.script(whenFlag(), showOnLeds(255), setVar(v, 9));
    const sim = simulate(p.build());
    sim.setSwitch(1, true);
    sim.run(10);
    expect(sim.ledBits).toBe(255);
    sim.reset();
    expect(sim.ledBits).toBe(0);
    expect(sim.variable('v')).toBe(0);
    expect(sim.ticks).toBe(0);
  });
});
