import type { BoolExpr, NumExpr, Program, Script, Stmt } from './ast.js';
import { describeHat, describeNum, describeStmt } from './describe.js';
import type { DiagnosticBag } from './diagnostics.js';
import {
  bitsFor,
  DEBOUNCE_SECONDS,
  type FsmProgram,
  type FsmScript,
  type FsmState,
  type FsmUses,
  type FsmVariable,
  type SeqOp,
  type StateOf,
  type Write,
} from './fsm.js';

const MAX_CYCLES = 0xffffffff;

type WithoutId<T> = Omit<T, 'id'>;
/** Maximum states in one script; keeps state registers and generated code reasonable. */
const MAX_STATES = 4096;

export function verilogIdent(name: string, index: number): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  return `var${index}${cleaned ? `_${cleaned}` : ''}`;
}

interface PendingOp {
  op: SeqOp;
  a: NumExpr;
  b: NumExpr;
  temp: number;
  blockId: string;
  label: string;
}

const u32 = (n: number) => n >>> 0;
const isConst = (e: NumExpr): e is Extract<NumExpr, { k: 'num' }> => e.k === 'num';
const isPowerOfTwo = (n: number) => n > 0 && (n & (n - 1)) === 0;

class ScriptLowerer {
  readonly states: FsmState[] = [];
  readonly counterBits: number[] = [];
  maxWaitCycles = 0;
  temps = 0;
  private bitGroup = 0;

  constructor(
    private readonly program: Program,
    private readonly lowering: Lowering,
    private readonly scriptNumber: number,
  ) {}

  private add<S extends FsmState>(state: WithoutId<S>): S {
    const full = { ...state, id: this.states.length + 1 } as S;
    this.states.push(full);
    if (this.states.length === MAX_STATES + 1) {
      this.lowering.diags.error(
        'script-too-big',
        `Script ${this.scriptNumber} is too big to fit in hardware. Try splitting it up.`,
        state.blockId,
      );
    }
    return full;
  }

  private label(stmt: Stmt): string {
    return describeStmt(stmt, this.program.variables);
  }

  // ---------------------------------------------------------------- multi-tick math

  private seq(op: SeqOp, a: NumExpr, b: NumExpr, blockId: string, out: PendingOp[]): NumExpr {
    const temp = this.temps++;
    const vars = this.program.variables;
    const sym = { '*': '*', '/': '/', '%': 'mod', rand: 'to' }[op];
    const label =
      op === 'rand'
        ? `t${temp} = pick random ${describeNum(a, vars)} to ${describeNum(b, vars)}`
        : `t${temp} = ${describeNum(a, vars)} ${sym} ${describeNum(b, vars)}`;
    out.push({ op, a, b, temp, blockId, label });
    return { k: 'temp', index: temp, blockId };
  }

  /**
   * Rewrites an expression so it can be computed in one clock tick. Slow operations
   * (multiplying two unknown numbers, dividing by anything but a power of two, random
   * numbers in a range that isn't fixed) become multi-tick states that run first.
   */
  private hoistNum(e: NumExpr, out: PendingOp[]): NumExpr {
    switch (e.k) {
      case 'arith': {
        const a = this.hoistNum(e.a, out);
        const b = this.hoistNum(e.b, out);
        switch (e.op) {
          case '+':
          case '-':
          case '&':
          case '|':
          case '^':
          case '<<':
          case '>>':
            return { ...e, a, b };
          case '*':
            return isConst(a) || isConst(b) ? { ...e, a, b } : this.seq('*', a, b, e.blockId, out);
          case '/':
          case '%':
            if (isConst(b)) {
              if (u32(b.value) === 0) {
                this.lowering.diags.warning(
                  'divide-by-zero',
                  'Dividing by zero gives 0 in Fabric.',
                  e.blockId,
                );
                return { k: 'num', value: 0, blockId: e.blockId };
              }
              if (isPowerOfTwo(u32(b.value))) return { ...e, a, b };
            }
            return this.seq(e.op, a, b, e.blockId, out);
        }
        break;
      }
      case 'random': {
        const a = this.hoistNum(e.from, out);
        const b = this.hoistNum(e.to, out);
        if (isConst(a) && isConst(b)) {
          const x = u32(a.value);
          const y = u32(b.value);
          const lo = Math.min(x, y);
          return { k: 'randConst', lo, span: Math.max(x, y) - lo + 1, blockId: e.blockId };
        }
        return this.seq('rand', a, b, e.blockId, out);
      }
      case 'item':
        return { ...e, index: this.hoistNum(e.index, out) };
      default:
        return e;
    }
    return e;
  }

  private hoistBool(e: BoolExpr, out: PendingOp[]): BoolExpr {
    switch (e.k) {
      case 'cmp':
        return { ...e, a: this.hoistNum(e.a, out), b: this.hoistNum(e.b, out) };
      case 'and':
      case 'or':
        return { ...e, a: this.hoistBool(e.a, out), b: this.hoistBool(e.b, out) };
      case 'not':
        return { ...e, a: this.hoistBool(e.a, out) };
      default:
        return e;
    }
  }

  /** Puts the multi-tick states for `ops` in front of `target`; returns the first state. */
  private chain(ops: PendingOp[], target: number): number {
    let next = target;
    for (let i = ops.length - 1; i >= 0; i--) {
      const op = ops[i]!;
      next = this.add<StateOf<'seq'>>({
        kind: 'seq',
        blockId: op.blockId,
        label: op.label,
        op: op.op,
        a: op.a,
        b: op.b,
        temp: op.temp,
        next,
      }).id;
    }
    return next;
  }

  // ---------------------------------------------------------------- statements

  /** Lowers a list of statements; returns the entry state (or `cont` if the list is empty). */
  block(stmts: Stmt[], cont: number): number {
    let next = cont;
    for (let i = stmts.length - 1; i >= 0; i--) {
      next = this.stmt(stmts[i]!, next);
    }
    return next;
  }

  private act(stmt: Stmt, writes: Write[], cont: number, ops: PendingOp[] = []): number {
    const id = this.add<StateOf<'act'>>({
      kind: 'act',
      blockId: stmt.blockId,
      label: this.label(stmt),
      writes,
      next: cont,
    }).id;
    return this.chain(ops, id);
  }

  private stmt(stmt: Stmt, cont: number): number {
    const uses = this.lowering.uses;
    const ops: PendingOp[] = [];
    switch (stmt.k) {
      case 'setVar': {
        this.lowering.noteNum(stmt.value);
        const value = this.hoistNum(stmt.value, ops);
        return this.act(
          stmt,
          [{ target: { k: 'var', index: stmt.varIndex }, value: { k: 'num', expr: value } }],
          cont,
          ops,
        );
      }
      case 'setItem': {
        this.lowering.noteNum(stmt.index);
        this.lowering.noteNum(stmt.value);
        const index = this.hoistNum(stmt.index, ops);
        const value = this.hoistNum(stmt.value, ops);
        return this.act(
          stmt,
          [
            {
              target: { k: 'item', list: stmt.listIndex, index },
              value: { k: 'num', expr: value },
            },
          ],
          cont,
          ops,
        );
      }
      case 'changeVar': {
        this.lowering.noteNum(stmt.by);
        const sum: NumExpr = {
          k: 'arith',
          op: '+',
          a: { k: 'var', varIndex: stmt.varIndex, blockId: stmt.blockId },
          b: this.hoistNum(stmt.by, ops),
          blockId: stmt.blockId,
        };
        return this.act(
          stmt,
          [{ target: { k: 'var', index: stmt.varIndex }, value: { k: 'num', expr: sum } }],
          cont,
          ops,
        );
      }
      case 'led': {
        uses.leds[stmt.index] = true;
        const value =
          stmt.mode === 'toggle'
            ? ({
                k: 'bool',
                expr: {
                  k: 'not',
                  a: { k: 'ledIs', index: stmt.index, blockId: stmt.blockId },
                  blockId: stmt.blockId,
                },
              } as const)
            : ({ k: 'const', value: stmt.mode === 'on' ? 1 : 0 } as const);
        return this.act(stmt, [{ target: { k: 'led', index: stmt.index }, value }], cont);
      }
      case 'ledSet': {
        uses.leds[stmt.index] = true;
        this.lowering.noteBool(stmt.value);
        const value = this.hoistBool(stmt.value, ops);
        return this.act(
          stmt,
          [{ target: { k: 'led', index: stmt.index }, value: { k: 'bool', expr: value } }],
          cont,
          ops,
        );
      }
      case 'ledsShow': {
        this.lowering.noteNum(stmt.value);
        const value = this.hoistNum(stmt.value, ops);
        const group = this.bitGroup++;
        const writes: Write[] = uses.leds.map((_, bit) => {
          uses.leds[bit] = true;
          return { target: { k: 'led', index: bit }, value: { k: 'bit', expr: value, bit, group } };
        });
        return this.act(stmt, writes, cont, ops);
      }
      case 'ledsOff': {
        const writes: Write[] = uses.leds.map((_, index) => {
          uses.leds[index] = true;
          return { target: { k: 'led', index }, value: { k: 'const', value: 0 } };
        });
        return this.act(stmt, writes, cont);
      }
      case 'display': {
        uses.display = true;
        this.lowering.noteNum(stmt.value);
        const value = this.hoistNum(stmt.value, ops);
        return this.act(
          stmt,
          [
            { target: { k: 'display' }, value: { k: 'num', expr: value } },
            { target: { k: 'displayOn' }, value: { k: 'const', value: 1 } },
          ],
          cont,
          ops,
        );
      }
      case 'displayClear':
        uses.display = true;
        return this.act(
          stmt,
          [{ target: { k: 'displayOn' }, value: { k: 'const', value: 0 } }],
          cont,
        );
      case 'resetTimer':
        uses.timer = true;
        return this.act(
          stmt,
          [{ target: { k: 'timerReset' }, value: { k: 'const', value: 0 } }],
          cont,
        );
      case 'broadcast': {
        const index = this.lowering.messageIndex(stmt.message);
        this.lowering.sent.add(index);
        return this.act(
          stmt,
          [{ target: { k: 'message', index }, value: { k: 'const', value: 1 } }],
          cont,
        );
      }
      case 'wait': {
        const clockHz = this.lowering.clockHz;
        const exact = stmt.seconds * clockHz;
        if (exact > MAX_CYCLES) {
          const maxSeconds = Math.floor(MAX_CYCLES / clockHz);
          this.lowering.diags.error(
            'wait-too-long',
            `This wait is too long for the chip's clock. The longest wait is ${maxSeconds} seconds.`,
            stmt.blockId,
          );
        }
        const cycles = Math.min(MAX_CYCLES, Math.max(1, Math.round(exact)));
        this.maxWaitCycles = Math.max(this.maxWaitCycles, cycles);
        return this.add<StateOf<'wait'>>({
          kind: 'wait',
          blockId: stmt.blockId,
          label: this.label(stmt),
          cycles,
          next: cont,
        }).id;
      }
      case 'waitUntil': {
        this.lowering.noteBool(stmt.cond);
        const cond = this.hoistBool(stmt.cond, ops);
        if (ops.length === 0) {
          return this.add<StateOf<'waitUntil'>>({
            kind: 'waitUntil',
            blockId: stmt.blockId,
            label: this.label(stmt),
            cond,
            next: cont,
          }).id;
        }
        // The condition needs multi-tick math: recompute it, test it, and loop until true.
        const test = this.add<StateOf<'branch'>>({
          kind: 'branch',
          blockId: stmt.blockId,
          label: this.label(stmt),
          cond,
          then: cont,
          else: 0,
        });
        const entry = this.chain(ops, test.id);
        test.else = entry;
        return entry;
      }
      case 'if': {
        this.lowering.noteBool(stmt.cond);
        const cond = this.hoistBool(stmt.cond, ops);
        const thenEntry = this.block(stmt.then, cont);
        const elseEntry = stmt.else ? this.block(stmt.else, cont) : cont;
        const id = this.add<StateOf<'branch'>>({
          kind: 'branch',
          blockId: stmt.blockId,
          label: this.label(stmt),
          cond,
          then: thenEntry,
          else: elseEntry,
        }).id;
        return this.chain(ops, id);
      }
      case 'forever': {
        const head = this.add<StateOf<'goto'>>({
          kind: 'goto',
          blockId: stmt.blockId,
          label: this.label(stmt),
          next: 0,
        });
        head.next = this.block(stmt.body, head.id);
        return head.id;
      }
      case 'repeatUntil': {
        this.lowering.noteBool(stmt.cond);
        const cond = this.hoistBool(stmt.cond, ops);
        const head = this.add<StateOf<'branch'>>({
          kind: 'branch',
          blockId: stmt.blockId,
          label: this.label(stmt),
          cond,
          then: cont,
          else: 0,
        });
        const entry = this.chain(ops, head.id);
        head.else = this.block(stmt.body, entry);
        return entry;
      }
      case 'repeat': {
        let times = stmt.times;
        this.lowering.noteNum(times);
        if (times.k === 'num' && times.value < 0) {
          this.lowering.diags.warning(
            'negative-repeat',
            'Repeating a negative number of times does nothing.',
            stmt.blockId,
          );
          times = { ...times, value: 0 };
        }
        times = this.hoistNum(times, ops);
        const counter = this.counterBits.length;
        this.counterBits.push(times.k === 'num' ? bitsFor(times.value) : 32);
        const label = this.label(stmt);
        const head = this.add<StateOf<'repeatHead'>>({
          kind: 'repeatHead',
          blockId: stmt.blockId,
          label,
          counter,
          body: 0,
          exit: cont,
        });
        head.body = this.block(stmt.body, head.id);
        const init = this.add<StateOf<'repeatInit'>>({
          kind: 'repeatInit',
          blockId: stmt.blockId,
          label,
          counter,
          times,
          next: head.id,
        }).id;
        return this.chain(ops, init);
      }
      case 'stop':
        return 0;
    }
  }
}

class Lowering {
  readonly uses: FsmUses = {
    buttons: [false, false, false, false],
    switches: [false, false, false, false],
    leds: [false, false, false, false, false, false, false, false],
    random: false,
    timer: false,
    display: false,
  };
  readonly messages: string[] = [];
  readonly sent = new Set<number>();
  readonly received = new Set<number>();

  constructor(
    readonly diags: DiagnosticBag,
    readonly clockHz: number,
  ) {}

  messageIndex(name: string): number {
    let index = this.messages.indexOf(name);
    if (index < 0) {
      index = this.messages.length;
      this.messages.push(name);
    }
    return index;
  }

  noteNum(e: NumExpr): void {
    switch (e.k) {
      case 'arith':
        this.noteNum(e.a);
        this.noteNum(e.b);
        break;
      case 'random':
        this.uses.random = true;
        this.noteNum(e.from);
        this.noteNum(e.to);
        break;
      case 'timer':
        this.uses.timer = true;
        break;
      case 'item':
        this.noteNum(e.index);
        break;
      default:
        break;
    }
  }

  noteBool(e: BoolExpr): void {
    switch (e.k) {
      case 'cmp':
        this.noteNum(e.a);
        this.noteNum(e.b);
        break;
      case 'and':
      case 'or':
        this.noteBool(e.a);
        this.noteBool(e.b);
        break;
      case 'not':
        this.noteBool(e.a);
        break;
      case 'button':
        this.uses.buttons[e.index] = true;
        break;
      case 'switch':
        this.uses.switches[e.index] = true;
        break;
      case 'ledIs':
        this.uses.leds[e.index] = true;
        break;
      default:
        break;
    }
  }
}

/** Successor states in "reading order" (then before else, loop body before exit). */
function successors(s: FsmState): number[] {
  switch (s.kind) {
    case 'branch':
      return [s.then, s.else];
    case 'repeatHead':
      return [s.body, s.exit];
    default:
      return [s.next];
  }
}

/**
 * States are created back to front; renumber them in the order a reader would follow
 * the blocks (depth-first from the entry), so generated Verilog reads top to bottom.
 * Mutates `states` in place and returns the new entry state.
 */
function renumber(states: FsmState[], entry: number): number {
  const order: number[] = [];
  const seen = new Set<number>();
  const visit = (id: number) => {
    const stack = [id];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur === 0 || seen.has(cur)) continue;
      seen.add(cur);
      order.push(cur);
      stack.push(...successors(states[cur - 1]!).reverse());
    }
  };
  visit(entry);
  states.forEach((s) => visit(s.id)); // unreachable states keep a number too
  const map = new Map<number, number>([[0, 0]]);
  order.forEach((oldId, i) => map.set(oldId, i + 1));
  const m = (id: number) => map.get(id)!;
  const renumbered = order.map((oldId) => {
    const s = states[oldId - 1]!;
    const id = m(oldId);
    switch (s.kind) {
      case 'branch':
        return { ...s, id, then: m(s.then), else: m(s.else) };
      case 'repeatHead':
        return { ...s, id, body: m(s.body), exit: m(s.exit) };
      default:
        return { ...s, id, next: m(s.next) };
    }
  });
  states.splice(0, states.length, ...renumbered);
  return m(entry);
}

function warnSharedWrites(program: Program, scripts: FsmScript[], diags: DiagnosticBag): void {
  const writers = new Map<string, Set<number>>();
  for (const script of scripts) {
    for (const state of script.states) {
      if (state.kind !== 'act') continue;
      for (const w of state.writes) {
        let key: string | null = null;
        if (w.target.k === 'var')
          key = `variable "${program.variables[w.target.index]?.name ?? '?'}"`;
        else if (w.target.k === 'led') key = `LED ${w.target.index}`;
        if (!key) continue;
        const set = writers.get(key) ?? new Set<number>();
        set.add(script.number);
        writers.set(key, set);
      }
    }
  }
  for (const [what, set] of writers) {
    if (set.size < 2) continue;
    const list = [...set].sort((a, b) => a - b);
    diags.info(
      'shared-write',
      `Scripts ${list.join(' and ')} both change ${what}. In hardware they run at the same time; if they change it on the same clock tick, script ${list[list.length - 1]} wins.`,
    );
  }
}

export interface LowerOptions {
  clockHz: number;
}

/** Turns a parsed {@link Program} into the FSM hardware IR. */
export function lowerProgram(
  program: Program,
  diags: DiagnosticBag,
  options: LowerOptions,
): FsmProgram {
  const { clockHz } = options;
  const lowering = new Lowering(diags, clockHz);

  const variables: FsmVariable[] = program.variables.map((v, i) => ({
    name: v.name,
    bits: v.bits,
    ident: verilogIdent(v.name, i),
  }));

  const scripts: FsmScript[] = program.scripts.map((script: Script, i) => {
    const number = i + 1;
    let messageIndex = -1;
    if (script.hat.kind === 'button') lowering.uses.buttons[script.hat.index] = true;
    if (script.hat.kind === 'receive') {
      messageIndex = lowering.messageIndex(script.hat.message);
      lowering.received.add(messageIndex);
    }
    const lowerer = new ScriptLowerer(program, lowering, number);
    const rawEntry = lowerer.block(script.body, 0);
    const entry = renumber(lowerer.states, rawEntry);
    if (script.body.length === 0) {
      diags.info('empty-script', 'This script has no blocks under it yet.', script.blockId);
    }
    return {
      number,
      hat: script.hat,
      messageIndex,
      blockId: script.blockId,
      label: describeHat(script.hat),
      states: lowerer.states,
      entry,
      stateBits: bitsFor(lowerer.states.length),
      timerBits: lowerer.maxWaitCycles > 0 ? bitsFor(lowerer.maxWaitCycles - 1) : 0,
      counterBits: lowerer.counterBits,
      temps: lowerer.temps,
      usesMath: lowerer.states.some((st) => st.kind === 'seq'),
    };
  });

  lowering.messages.forEach((name, index) => {
    if (lowering.sent.has(index) && !lowering.received.has(index)) {
      diags.warning('message-unused', `Nothing listens for the message "${name}".`);
    }
    if (lowering.received.has(index) && !lowering.sent.has(index)) {
      diags.warning(
        'message-never-sent',
        `No script broadcasts "${name}", so its "when I receive" script never runs.`,
      );
    }
  });

  warnSharedWrites(program, scripts, diags);

  if (scripts.length === 0) {
    diags.info('no-scripts', 'Drag a "when ⚑ clicked" block from Events to start a script.');
  }

  return {
    clockHz,
    debounceCycles: Math.max(1, Math.round(DEBOUNCE_SECONDS * clockHz)),
    cyclesPerMs: Math.max(1, Math.round(clockHz / 1000)),
    variables,
    lists: program.lists.map((l, i) => ({
      name: l.name,
      length: l.length,
      bits: l.bits,
      ident: verilogIdent(l.name, i).replace(/^var/, 'list'),
    })),
    messages: lowering.messages,
    scripts,
    uses: lowering.uses,
  };
}
