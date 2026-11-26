/**
 * One interface over the two simulators, so the virtual board, the debugger and the diagrams
 * work the same for block programs and for HDL designs.
 */
import {
  NetlistSimulator,
  Simulator,
  type FsmProgram,
  type NetSignal,
  type YosysModule,
} from '@fabric/core';

export type Value = number | bigint | null;

export interface DebugSignal {
  id: string;
  name: string;
  width: number;
  group: string;
  /** Names for values (enum states, script states). */
  labels?: ReadonlyMap<number, string>;
  src?: { file: string; line: number } | null;
}

export interface BoardView {
  leds: boolean[];
  display: { on: boolean; value: number };
  variables: { name: string; value: number; bits: number }[];
}

export interface Engine {
  readonly kind: 'blocks' | 'hdl';
  readonly signals: DebugSignal[];
  readonly ticks: number;
  tick(): void;
  setButton(index: number, pressed: boolean): void;
  setSwitch(index: number, on: boolean): void;
  board(): BoardView;
  /** Current value of every signal, in the order of {@link signals}. */
  sample(): Value[];
  checkpoint(): unknown;
  restore(checkpoint: unknown): void;
  /** Block ids each script is running (blocks only). */
  activeBlocks(): (string | null)[];
  /** FSM state number of each script, 0 = idle (blocks only). */
  scriptStates(): number[];
}

const bitsToNumber = (bits: boolean[]) => bits.reduce((n, on, i) => n | (on ? 1 << i : 0), 0);

export class BlocksEngine implements Engine {
  readonly kind = 'blocks';
  readonly signals: DebugSignal[];
  private readonly sim: Simulator;
  private buttons = [false, false, false, false];
  private switches = [false, false, false, false];

  constructor(readonly program: FsmProgram) {
    this.sim = new Simulator(program);
    this.signals = [
      { id: 'led', name: 'LEDs', width: 8, group: 'Board' },
      { id: 'btn', name: 'buttons', width: 4, group: 'Board' },
      { id: 'sw', name: 'switches', width: 4, group: 'Board' },
      { id: 'display', name: 'display', width: 32, group: 'Board' },
      { id: 'timer', name: 'timer (ms)', width: 32, group: 'Board' },
      ...program.variables.map((v, i) => ({
        id: `var${i}`,
        name: v.name,
        width: v.bits,
        group: 'Variables',
      })),
      // List items (small lists only, to keep the debugger readable).
      ...program.lists.flatMap((l, li) =>
        l.length <= 32
          ? Array.from({ length: l.length }, (_, i) => ({
              id: `list${li}_${i + 1}`,
              name: `${l.name} item ${i + 1}`,
              width: l.bits,
              group: 'Lists',
            }))
          : [],
      ),
      ...program.scripts.map((s) => ({
        id: `script${s.number}`,
        name: `script ${s.number} state`,
        width: Math.max(1, s.stateBits),
        group: 'Scripts',
        labels: new Map<number, string>([
          [0, 'idle'],
          ...s.states.map((st) => [st.id, `${st.id}. ${st.label}`] as [number, string]),
        ]),
      })),
    ];
  }

  get ticks() {
    return this.sim.snapshot().tick;
  }
  tick() {
    this.sim.tick();
  }
  setButton(index: number, pressed: boolean) {
    this.buttons[index] = pressed;
    this.sim.setButton(index, pressed);
  }
  setSwitch(index: number, on: boolean) {
    this.switches[index] = on;
    this.sim.setSwitch(index, on);
  }
  board(): BoardView {
    const s = this.sim.snapshot();
    return { leds: s.leds, display: s.display, variables: s.variables };
  }
  sample(): Value[] {
    const s = this.sim.snapshot();
    return [
      bitsToNumber(s.leds),
      bitsToNumber(this.buttons),
      bitsToNumber(this.switches),
      s.display.on ? s.display.value : null,
      s.timerMs,
      ...s.variables.map((v) => v.value),
      ...this.sim
        .listContents()
        .flatMap((l, li) => (this.program.lists[li]!.length <= 32 ? l.items : [])),
      ...s.scriptStates,
    ];
  }
  checkpoint() {
    return {
      sim: this.sim.checkpoint(),
      buttons: this.buttons.slice(),
      switches: this.switches.slice(),
    };
  }
  restore(c: unknown) {
    const cp = c as ReturnType<BlocksEngine['checkpoint']>;
    this.sim.restore(cp.sim);
    cp.buttons.forEach((b, i) => this.setButton(i, b));
    cp.switches.forEach((b, i) => this.setSwitch(i, b));
  }
  activeBlocks() {
    return this.sim.snapshot().activeBlocks;
  }
  scriptStates() {
    return this.sim.snapshot().scriptStates;
  }
}

/** Runs an HDL design whose top module uses the board ports (any subset). */
export class HdlEngine implements Engine {
  readonly kind = 'hdl';
  readonly signals: DebugSignal[];
  readonly sim: NetlistSimulator;
  private readonly netSignals: NetSignal[];
  private buttons = 0;
  private switches = 0;

  constructor(module: YosysModule) {
    this.sim = new NetlistSimulator(module);
    this.netSignals = this.sim.signals.filter((s) => s.name !== 'clk');
    this.signals = this.netSignals.map((s) => ({
      id: s.name,
      name: s.name,
      width: s.width,
      group:
        s.kind === 'input'
          ? 'Inputs'
          : s.kind === 'output'
            ? 'Outputs'
            : s.kind === 'reg'
              ? 'Registers'
              : 'Wires',
      labels: s.enumLabels.size ? s.enumLabels : undefined,
      src: s.src,
    }));
  }

  get ticks() {
    return this.sim.ticks;
  }
  tick() {
    this.sim.tick();
  }
  private drive(name: string, value: number) {
    const s = this.sim.signal(name);
    if (s?.kind === 'input') this.sim.setInput(name, value & ((1 << s.width) - 1));
  }
  setButton(index: number, pressed: boolean) {
    this.buttons = pressed ? this.buttons | (1 << index) : this.buttons & ~(1 << index);
    this.drive('btn', this.buttons);
  }
  setSwitch(index: number, on: boolean) {
    this.switches = on ? this.switches | (1 << index) : this.switches & ~(1 << index);
    this.drive('sw', this.switches);
  }
  private out(name: string): number {
    const s = this.sim.signal(name);
    if (!s || s.kind !== 'output') return 0;
    return Number(this.sim.read(s) ?? 0n);
  }
  board(): BoardView {
    const led = this.out('led');
    const hasDisplay = this.sim.signal('display_value')?.kind === 'output';
    const displayOn =
      this.sim.signal('display_on')?.kind === 'output' ? this.out('display_on') === 1 : hasDisplay;
    return {
      leds: Array.from({ length: 8 }, (_, i) => ((led >> i) & 1) === 1),
      display: { on: hasDisplay && displayOn, value: this.out('display_value') },
      variables: [],
    };
  }
  sample(): Value[] {
    return this.netSignals.map((s) => {
      const v = this.sim.read(s);
      return v === null ? null : s.width <= 52 ? Number(v) : v;
    });
  }
  checkpoint() {
    return { snap: this.sim.snapshot(), buttons: this.buttons, switches: this.switches };
  }
  restore(c: unknown) {
    const cp = c as ReturnType<HdlEngine['checkpoint']>;
    this.sim.restore(cp.snap);
    this.buttons = cp.buttons;
    this.switches = cp.switches;
  }
  activeBlocks() {
    return [];
  }
  scriptStates() {
    return [];
  }
}

/** Formats a value for display ("x" when unknown). */
export function formatValue(
  value: Value,
  width: number,
  radix: 'dec' | 'hex' | 'bin' = 'dec',
  labels?: ReadonlyMap<number, string>,
): string {
  if (value === null) return 'x';
  if (labels && typeof value === 'number' && labels.has(value)) return labels.get(value)!;
  const big = BigInt(value);
  if (radix === 'hex') return `0x${big.toString(16)}`;
  if (radix === 'bin') return big.toString(2).padStart(width, '0');
  return big.toString();
}
