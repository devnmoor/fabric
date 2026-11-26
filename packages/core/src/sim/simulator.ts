import type { BoolExpr, NumExpr } from '../compiler/ast.js';
import {
  LFSR_SEED,
  SEQ_TICKS,
  type FsmProgram,
  type FsmScript,
  type StateOf,
  type Write,
} from '../compiler/fsm.js';

const u32 = (n: number) => n >>> 0;
const maskBits = (n: number, bits: number) => (bits >= 32 ? n >>> 0 : (n >>> 0) & (2 ** bits - 1));

interface InputConditioner {
  raw: number;
  s1: number;
  s2: number;
  db: number;
  prev: number;
  cnt: number;
}

interface ScriptState {
  state: number;
  timer: number;
  counters: number[];
  temps: number[];
  /** Math unit for multi-tick operations. */
  ma: number;
  mb: number;
  mq: number;
  mr: number;
  mlo: number;
  mcnt: number;
}

/** Everything that is stored in flip-flops. Copied each tick to compute the next state. */
interface Registers {
  vars: number[];
  lists: number[][];
  leds: number[];
  display: number;
  displayOn: number;
  timerPre: number;
  timerMs: number;
  messages: number[];
  lfsr: number;
  buttons: InputConditioner[];
  switches: InputConditioner[];
  scripts: ScriptState[];
}

export interface SimSnapshot {
  tick: number;
  leds: boolean[];
  display: { on: boolean; value: number };
  variables: { name: string; value: number; bits: number }[];
  timerMs: number;
  /** For each script: the id of the block it is running, or `null` when idle. */
  activeBlocks: (string | null)[];
  /** For each script: its FSM state number (0 = idle), as in the FSM diagram. */
  scriptStates: number[];
}

function conditioner(): InputConditioner {
  return { raw: 0, s1: 0, s2: 0, db: 0, prev: 0, cnt: 0 };
}

function cloneRegs(r: Registers): Registers {
  return {
    vars: r.vars.slice(),
    lists: r.lists.map((l) => l.slice()),
    leds: r.leds.slice(),
    display: r.display,
    displayOn: r.displayOn,
    timerPre: r.timerPre,
    timerMs: r.timerMs,
    messages: r.messages.slice(),
    lfsr: r.lfsr,
    buttons: r.buttons.map((b) => ({ ...b })),
    switches: r.switches.map((s) => ({ ...s })),
    scripts: r.scripts.map((s) => ({ ...s, counters: s.counters.slice(), temps: s.temps.slice() })),
  };
}

/**
 * Cycle-accurate simulator for an {@link FsmProgram}.
 *
 * Each call to {@link tick} is one rising clock edge: every register's next value is
 * computed from the current values, then all registers update together, exactly like
 * the generated Verilog's nonblocking assignments.
 */
export class Simulator {
  private regs: Registers;
  private tickCount = 0;

  constructor(readonly program: FsmProgram) {
    this.regs = this.initialRegisters();
  }

  /** A copy of the complete simulator state (for the debugger's history). */
  checkpoint(): { regs: unknown; tick: number } {
    return { regs: cloneRegs(this.regs), tick: this.tickCount };
  }

  /** Goes back to a state saved by {@link checkpoint}. */
  restore(checkpoint: { regs: unknown; tick: number }): void {
    this.regs = cloneRegs(checkpoint.regs as Registers);
    this.tickCount = checkpoint.tick;
  }

  /** Raw values for the debugger: script state numbers, repeat counters and wait timers. */
  scriptRegisters(): { state: number; timer: number }[] {
    return this.regs.scripts.map((s) => ({ state: s.state, timer: s.timer }));
  }

  private initialRegisters(): Registers {
    const p = this.program;
    return {
      vars: p.variables.map(() => 0),
      lists: (p.lists ?? []).map((l) => new Array<number>(l.length).fill(0)),
      leds: [0, 0, 0, 0, 0, 0, 0, 0],
      display: 0,
      displayOn: 0,
      timerPre: 0,
      timerMs: 0,
      messages: p.messages.map(() => 0),
      lfsr: LFSR_SEED,
      buttons: [0, 1, 2, 3].map(conditioner),
      switches: [0, 1, 2, 3].map(conditioner),
      scripts: p.scripts.map((s) => ({
        state: s.hat.kind === 'flag' ? s.entry : 0,
        timer: 0,
        counters: s.counterBits.map(() => 0),
        temps: Array.from({ length: s.temps }, () => 0),
        ma: 0,
        mb: 0,
        mq: 0,
        mr: 0,
        mlo: 0,
        mcnt: 0,
      })),
    };
  }

  /** Back to power-on state (like pressing the green flag). Input switches keep their positions. */
  reset(): void {
    const buttons = this.regs.buttons.map((b) => b.raw);
    const switches = this.regs.switches.map((s) => s.raw);
    this.regs = this.initialRegisters();
    buttons.forEach((raw, i) => (this.regs.buttons[i]!.raw = raw));
    switches.forEach((raw, i) => (this.regs.switches[i]!.raw = raw));
    this.tickCount = 0;
  }

  setButton(index: number, pressed: boolean): void {
    const b = this.regs.buttons[index];
    if (b) b.raw = pressed ? 1 : 0;
  }

  setSwitch(index: number, on: boolean): void {
    const s = this.regs.switches[index];
    if (s) s.raw = on ? 1 : 0;
  }

  get ticks(): number {
    return this.tickCount;
  }

  // ------------------------------------------------------------------ evaluation

  private num(e: NumExpr, r: Registers, script = 0): number {
    switch (e.k) {
      case 'temp':
        return r.scripts[script]!.temps[e.index] ?? 0;
      case 'randConst':
        return u32(e.lo + Math.floor((r.lfsr * e.span) / 65536));
      case 'num':
        return u32(e.value);
      case 'var':
        return r.vars[e.varIndex] ?? 0;
      case 'timer':
        return r.timerMs;
      case 'item': {
        const list = r.lists[e.listIndex];
        const i = this.num(e.index, r, script) - 1;
        return list && i >= 0 && i < list.length ? list[i]! : 0;
      }
      case 'arith': {
        const a = this.num(e.a, r, script);
        const b = this.num(e.b, r, script);
        switch (e.op) {
          case '+':
            return u32(a + b);
          case '-':
            return u32(a - b);
          case '*':
            return u32(Math.imul(a, b));
          case '/':
            return b === 0 ? 0 : u32(Math.floor(a / b));
          case '%':
            return b === 0 ? 0 : u32(a % b);
          case '&':
            return u32(a & b);
          case '|':
            return u32(a | b);
          case '^':
            return u32(a ^ b);
          case '<<':
            return b >= 32 ? 0 : u32(a << b);
          case '>>':
            return b >= 32 ? 0 : a >>> b;
        }
        break;
      }
      case 'random': {
        const a = this.num(e.from, r, script);
        const b = this.num(e.to, r, script);
        const lo = a <= b ? a : b;
        const hi = a <= b ? b : a;
        const span = u32(hi - lo + 1);
        return span === 0 ? lo : u32(lo + (r.lfsr % span));
      }
    }
    return 0;
  }

  private bool(e: BoolExpr, r: Registers, script = 0): boolean {
    switch (e.k) {
      case 'bool':
        return e.value;
      case 'cmp': {
        const a = this.num(e.a, r, script);
        const b = this.num(e.b, r, script);
        switch (e.op) {
          case '<':
            return a < b;
          case '>':
            return a > b;
          case '<=':
            return a <= b;
          case '>=':
            return a >= b;
          case '!=':
            return a !== b;
          default:
            return a === b;
        }
      }
      case 'and':
        return this.bool(e.a, r, script) && this.bool(e.b, r, script);
      case 'or':
        return this.bool(e.a, r, script) || this.bool(e.b, r, script);
      case 'not':
        return !this.bool(e.a, r, script);
      case 'button':
        return r.buttons[e.index]?.db === 1;
      case 'switch':
        return r.switches[e.index]?.db === 1;
      case 'ledIs':
        return r.leds[e.index] === 1;
    }
  }

  private applyWrite(w: Write, cur: Registers, next: Registers, script: number): void {
    const v = w.value;
    let value: number;
    switch (v.k) {
      case 'const':
        value = v.value;
        break;
      case 'num':
        value = this.num(v.expr, cur, script);
        break;
      case 'bool':
        value = this.bool(v.expr, cur, script) ? 1 : 0;
        break;
      case 'bit':
        value = (this.num(v.expr, cur, script) >>> v.bit) & 1;
        break;
    }
    const t = w.target;
    switch (t.k) {
      case 'var':
        next.vars[t.index] = maskBits(value, this.program.variables[t.index]?.bits ?? 32);
        break;
      case 'led':
        next.leds[t.index] = value & 1;
        break;
      case 'display':
        next.display = u32(value);
        break;
      case 'displayOn':
        next.displayOn = value & 1;
        break;
      case 'timerReset':
        next.timerPre = 0;
        next.timerMs = 0;
        break;
      case 'message':
        next.messages[t.index] = 1;
        break;
      case 'item': {
        const list = next.lists[t.list];
        const i = this.num(t.index, cur, script) - 1;
        if (list && i >= 0 && i < list.length)
          list[i] = maskBits(value, this.program.lists[t.list]?.bits ?? 32);
        break;
      }
    }
  }

  /** Contents of every list (for the debugger and tests). */
  listContents(): { name: string; items: number[] }[] {
    return this.program.lists.map((l, i) => ({ name: l.name, items: this.regs.lists[i]!.slice() }));
  }

  private stepInput(c: InputConditioner, n: InputConditioner): void {
    const d = this.program.debounceCycles;
    n.s1 = c.raw;
    n.s2 = c.s1;
    n.prev = c.db;
    if (c.s2 !== c.db) {
      if (c.cnt === d - 1) {
        n.db = c.s2;
        n.cnt = 0;
      } else {
        n.cnt = c.cnt + 1;
      }
    } else {
      n.cnt = 0;
    }
  }

  private stepScript(script: FsmScript, index: number, cur: Registers, next: Registers): void {
    const s = cur.scripts[index]!;
    const n = next.scripts[index]!;
    if (s.state !== 0) {
      const st = script.states[s.state - 1];
      if (st) {
        switch (st.kind) {
          case 'act':
            for (const w of st.writes) this.applyWrite(w, cur, next, index);
            n.state = st.next;
            break;
          case 'seq':
            this.stepMath(st, s, n, cur, index);
            break;
          case 'wait':
            if (s.timer === st.cycles - 1) {
              n.timer = 0;
              n.state = st.next;
            } else {
              n.timer = maskBits(s.timer + 1, script.timerBits);
            }
            break;
          case 'waitUntil':
            if (this.bool(st.cond, cur, index)) n.state = st.next;
            break;
          case 'branch':
            n.state = this.bool(st.cond, cur, index) ? st.then : st.else;
            break;
          case 'repeatInit':
            n.counters[st.counter] = maskBits(
              this.num(st.times, cur, index),
              script.counterBits[st.counter]!,
            );
            n.state = st.next;
            break;
          case 'repeatHead': {
            const c = s.counters[st.counter]!;
            if (c === 0) {
              n.state = st.exit;
            } else {
              n.counters[st.counter] = c - 1;
              n.state = st.body;
            }
            break;
          }
          case 'goto':
            n.state = st.next;
            break;
        }
      }
    }
    // Triggers (after the state's own transition, so a restart wins).
    let triggered = false;
    if (script.hat.kind === 'button' && s.state === 0) {
      const b = cur.buttons[script.hat.index]!;
      triggered = b.db === 1 && b.prev === 0;
    } else if (script.hat.kind === 'receive') {
      triggered = cur.messages[script.messageIndex] === 1;
    }
    if (triggered && script.entry !== 0) {
      n.state = script.entry;
      n.timer = 0;
      n.counters = n.counters.map(() => 0);
      n.mcnt = 0;
    }
  }

  /**
   * One tick of a multi-tick operation: tick 0 loads the operands, ticks 1–32 handle one
   * bit each (shift-and-add multiply, or restoring division), then the result is stored.
   */
  private stepMath(
    st: StateOf<'seq'>,
    s: ScriptState,
    n: ScriptState,
    cur: Registers,
    index: number,
  ): void {
    if (s.mcnt === 0) {
      const a = this.num(st.a, cur, index);
      const b = this.num(st.b, cur, index);
      if (st.op === 'rand') {
        const lo = a <= b ? a : b;
        const hi = a <= b ? b : a;
        n.ma = cur.lfsr;
        n.mb = u32(hi - lo + 1);
        n.mlo = lo;
      } else {
        n.ma = a;
        n.mb = b;
      }
      n.mq = 0;
      n.mr = 0;
      n.mcnt = 1;
      return;
    }
    let result: number;
    if (st.op === '*') {
      const q = u32(s.mq + (s.ma & 1 ? s.mb : 0));
      n.ma = s.ma >>> 1;
      n.mb = u32(s.mb * 2);
      n.mq = q;
      result = q;
    } else {
      const shifted = (s.mr % 2 ** 32) * 2 + ((s.ma >>> 31) & 1);
      const ge = shifted >= s.mb;
      const r = ge ? shifted - s.mb : shifted;
      const q = u32(s.mq * 2 + (ge ? 1 : 0));
      n.ma = u32(s.ma * 2);
      n.mr = r;
      n.mq = q;
      if (st.op === '/') result = s.mb === 0 ? 0 : q;
      else if (st.op === '%') result = s.mb === 0 ? 0 : u32(r);
      else result = s.mb === 0 ? s.mlo : u32(s.mlo + r);
    }
    if (s.mcnt === SEQ_TICKS - 1) {
      n.temps[st.temp] = result;
      n.mcnt = 0;
      n.state = st.next;
    } else {
      n.mcnt = s.mcnt + 1;
    }
  }

  /** Advances one clock tick. */
  tick(): void {
    const cur = this.regs;
    const next = cloneRegs(cur);
    const p = this.program;

    p.uses.buttons.forEach((used, i) => used && this.stepInput(cur.buttons[i]!, next.buttons[i]!));
    p.uses.switches.forEach(
      (used, i) => used && this.stepInput(cur.switches[i]!, next.switches[i]!),
    );

    if (p.uses.random) {
      const l = cur.lfsr;
      const fb = ((l >> 15) ^ (l >> 13) ^ (l >> 12) ^ (l >> 10)) & 1;
      next.lfsr = ((l << 1) | fb) & 0xffff;
    }

    if (p.uses.timer) {
      if (cur.timerPre === p.cyclesPerMs - 1) {
        next.timerPre = 0;
        next.timerMs = u32(cur.timerMs + 1);
      } else {
        next.timerPre = cur.timerPre + 1;
      }
    }

    next.messages = next.messages.map(() => 0);

    p.scripts.forEach((script, i) => this.stepScript(script, i, cur, next));

    this.regs = next;
    this.tickCount += 1;
  }

  /** Runs `count` ticks. */
  run(count: number): void {
    for (let i = 0; i < count; i++) this.tick();
  }

  snapshot(): SimSnapshot {
    const r = this.regs;
    return {
      tick: this.tickCount,
      leds: r.leds.map((l) => l === 1),
      display: { on: r.displayOn === 1, value: r.display },
      variables: this.program.variables.map((v, i) => ({
        name: v.name,
        value: r.vars[i] ?? 0,
        bits: v.bits,
      })),
      timerMs: r.timerMs,
      scriptStates: r.scripts.map((s) => s.state),
      activeBlocks: this.program.scripts.map((script, i) => {
        const state = r.scripts[i]!.state;
        return state === 0 ? null : (script.states[state - 1]?.blockId ?? null);
      }),
    };
  }

  /** LEDs as a number (LED 0 = bit 0). Handy for tests. */
  get ledBits(): number {
    return this.regs.leds.reduce((acc, l, i) => acc | (l << i), 0);
  }

  get displayValue(): number {
    return this.regs.display;
  }

  get displayOn(): boolean {
    return this.regs.displayOn === 1;
  }

  variable(name: string): number | undefined {
    const i = this.program.variables.findIndex((v) => v.name === name);
    return i < 0 ? undefined : this.regs.vars[i];
  }
}
