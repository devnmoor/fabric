/**
 * Finds the state machine behind a register in an HDL design, straight from the netlist.
 *
 * For each state value we fix the state register to that value, make every input and every
 * other register unknown (X), and evaluate the next-state logic with the 3-valued simulator.
 * Wherever a multiplexer's select is unknown, we explore both sides ("btn[0] is 1" / "is 0"),
 * which gives every transition together with the condition that causes it. This works for any
 * coding style (enums, localparams, one always block or two) and doesn't rely on Yosys's FSM
 * heuristics.
 */
import type { FsmGraph, FsmGraphState, FsmGraphTransition } from '../fsm-graph.js';
import {
  enumLabels,
  isUserName,
  paramBits,
  type YosysBit,
  type YosysCell,
  type YosysModule,
} from './netlist.js';
import { NetlistSimulator, X, type NetSignal, type Tri } from './sim.js';

const MAX_STATES = 64;
const MAX_LEAVES = 64;
const MAX_DEPTH = 10;

const REGISTER = /^\$(dff|dffe|sdff|sdffe|sdffce|adff|adffe|dffsr|dffsre|aldff|aldffe)$/;

/** Describes netlist bits as readable expressions ("timer == 9", "btn[0] && !sw[1]"). */
export class NetlistNamer {
  private readonly driver = new Map<number, { cell: YosysCell; port: string; offset: number }>();
  private readonly owner = new Map<
    number,
    { name: string; index: number; bits: YosysBit[]; labels: Map<number, string>; offset: number }
  >();

  constructor(readonly module: YosysModule) {
    for (const cell of Object.values(module.cells)) {
      for (const [port, bits] of Object.entries(cell.connections)) {
        const dir = cell.port_directions?.[port];
        const isOut = dir ? dir === 'output' : port === 'Y' || port === 'Q';
        if (!isOut) continue;
        bits.forEach((b, i) => {
          if (typeof b === 'number') this.driver.set(b, { cell, port, offset: i });
        });
      }
    }
    // Prefer ports and short names when several nets share bits.
    const nets = Object.entries(module.netnames)
      .filter(([name, n]) => isUserName(name) && !n.hide_name)
      .sort(([a], [b]) => rank(module, a) - rank(module, b) || a.length - b.length);
    for (const [name, net] of nets) {
      const labels = enumLabels(net);
      net.bits.forEach((b, i) => {
        if (typeof b === 'number' && !this.owner.has(b))
          this.owner.set(b, { name, index: i, bits: net.bits, labels, offset: net.offset ?? 0 });
      });
    }
  }

  /** Enum labels of the signal these bits belong to, if they're exactly one enum signal. */
  labelsOf(bits: YosysBit[]): Map<number, string> | null {
    const first = bits[0];
    if (typeof first !== 'number') return null;
    const o = this.owner.get(first);
    if (!o || o.labels.size === 0 || o.bits.length !== bits.length) return null;
    return bits.every((b, i) => o.bits[i] === b) ? o.labels : null;
  }

  describe(bits: YosysBit[], depth = 4, labels: Map<number, string> | null = null): string {
    if (bits.length === 0) return '∅';
    if (bits.every((b) => b === '0' || b === '1')) {
      let value = 0n;
      for (let i = bits.length - 1; i >= 0; i--)
        value = (value << 1n) | (bits[i] === '1' ? 1n : 0n);
      const label = labels?.get(Number(value));
      return label ?? value.toString();
    }
    const first = bits[0];
    if (typeof first === 'number') {
      const o = this.owner.get(first);
      if (o && bits.every((b, i) => o.bits[o.index + i] === b)) {
        if (bits.length === o.bits.length) return o.name;
        const lo = o.index + o.offset;
        return bits.length === 1 ? `${o.name}[${lo}]` : `${o.name}[${lo + bits.length - 1}:${lo}]`;
      }
      const d = this.driver.get(first);
      if (d && depth > 0) {
        const out = d.cell.connections[d.port]!;
        if (bits.length === out.length && bits.every((b, i) => out[i] === b))
          return this.describeCell(d.cell, depth - 1);
        if (bits.length === 1 && out.length > 1)
          return `${paren(this.describeCell(d.cell, depth - 1))}[${d.offset}]`;
      }
    }
    if (bits.length > 1) {
      // A concatenation of pieces.
      const parts: string[] = [];
      let i = bits.length;
      while (i > 0 && parts.length < 4) {
        let j = i - 1;
        while (j > 0 && sameOwner(this.owner, bits[j - 1], bits[i - 1])) j--;
        parts.push(this.describe(bits.slice(j, i), depth - 1));
        i = j;
      }
      return i > 0 ? '{…}' : `{${parts.join(', ')}}`;
    }
    return '…';
  }

  private describeCell(cell: YosysCell, depth: number): string {
    const c = cell.connections;
    const a = () => this.describe(c.A ?? [], depth);
    const b = (labels: Map<number, string> | null = null) =>
      this.describe(c.B ?? [], depth, labels);
    const op = (sym: string) => `${paren(a())} ${sym} ${paren(b(this.labelsOf(c.A ?? [])))}`;
    switch (cell.type) {
      case '$eq':
      case '$eqx':
        return op('==');
      case '$ne':
      case '$nex':
        return op('!=');
      case '$lt':
        return op('<');
      case '$le':
        return op('<=');
      case '$gt':
        return op('>');
      case '$ge':
        return op('>=');
      case '$add':
        return op('+');
      case '$sub':
        return op('-');
      case '$mul':
        return op('*');
      case '$div':
        return op('/');
      case '$mod':
        return op('%');
      case '$shl':
      case '$sshl':
        return op('<<');
      case '$shr':
        return op('>>');
      case '$sshr':
        return op('>>>');
      case '$logic_and':
        return `${paren(a())} && ${paren(b())}`;
      case '$logic_or':
        return `${paren(a())} || ${paren(b())}`;
      case '$and':
        return (c.Y?.length ?? 1) === 1 ? `${paren(a())} && ${paren(b())}` : op('&');
      case '$or':
        return (c.Y?.length ?? 1) === 1 ? `${paren(a())} || ${paren(b())}` : op('|');
      case '$xor':
        return op('^');
      case '$logic_not':
        return negate(a());
      case '$not':
        return (c.Y?.length ?? 1) === 1 ? negate(a()) : `~${paren(a())}`;
      case '$reduce_or':
      case '$reduce_bool':
        return (c.A?.length ?? 0) === 1 ? a() : `${paren(a())} != 0`;
      case '$reduce_and':
        return `&${paren(a())}`;
      case '$reduce_xor':
        return `^${paren(a())}`;
      case '$mux':
        return `${paren(this.describe(c.S ?? [], depth))} ? ${paren(b())} : ${paren(a())}`;
      case '$pos':
        return a();
      default:
        return cell.type.replace(/^\$/, '') + '(…)';
    }
  }
}

/** Inputs first, then internal signals (registers, wires), then outputs. */
function rank(module: YosysModule, name: string): number {
  const port = module.ports[name];
  return port ? (port.direction === 'input' ? 0 : 2) : 1;
}

function sameOwner(
  owner: Map<number, { name: string }>,
  x: YosysBit | undefined,
  y: YosysBit | undefined,
): boolean {
  if (typeof x !== 'number' || typeof y !== 'number') return x === y;
  return owner.get(x)?.name === owner.get(y)?.name && owner.get(x) !== undefined;
}

function paren(text: string): string {
  return /^[\w$.[\]:'!~&^|]+$/.test(text) || /^\(.*\)$/.test(text) ? text : `(${text})`;
}

/** Logical negation, simplified where it reads better. */
export function negate(text: string): string {
  if (/^!\w[\w.[\]:]*$/.test(text)) return text.slice(1);
  if (/^!\(.*\)$/.test(text)) return text.slice(2, -1);
  // Only flip simple comparisons ("timer == 9"), never compound ones ("a || b == 9").
  const cmp = /^([\w$.[\]:']+) (==|!=|<|>=|>|<=) ([\w$.[\]:']+)$/.exec(text);
  if (cmp) {
    const inverse: Record<string, string> = {
      '==': '!=',
      '!=': '==',
      '<': '>=',
      '>=': '<',
      '>': '<=',
      '<=': '>',
    };
    return `${cmp[1]} ${inverse[cmp[2]!]} ${cmp[3]}`;
  }
  return `!${paren(text)}`;
}

/** Registers that look like state machines: enum-typed, or named like "state". */
export function fsmCandidates(sim: NetlistSimulator): NetSignal[] {
  return sim.signals
    .filter(
      (s) =>
        s.kind === 'reg' &&
        s.width <= 10 &&
        (s.enumLabels.size > 0 || /state|mode|phase/i.test(s.name)),
    )
    .sort((a, b) => b.enumLabels.size - a.enumLabels.size || a.name.localeCompare(b.name));
}

interface RegisterInfo {
  cell: YosysCell;
  d: YosysBit[];
  en?: { bit: YosysBit; polarity: number };
  srst?: { bit: YosysBit; polarity: number; value: number };
  arst?: { bit: YosysBit; polarity: number; value: number };
}

function registerFor(module: YosysModule, bits: YosysBit[]): RegisterInfo | null {
  for (const cell of Object.values(module.cells)) {
    if (!REGISTER.test(cell.type)) continue;
    const q = cell.connections.Q ?? [];
    const pos = bits.map((b) => q.indexOf(b));
    if (pos.some((p) => p < 0)) continue;
    const d = pos.map((p) => cell.connections.D![p]!);
    const bitsOf = (param: string) => {
      const text = paramBits(cell, param);
      let v = 0;
      pos.forEach((p, i) => {
        if (text[text.length - 1 - p] === '1') v |= 1 << i;
      });
      return v;
    };
    const pol = (name: string) => (paramBits(cell, name) === '0' ? 0 : 1);
    const info: RegisterInfo = { cell, d };
    if (cell.connections.EN)
      info.en = { bit: cell.connections.EN[0]!, polarity: pol('EN_POLARITY') };
    if (cell.connections.SRST)
      info.srst = {
        bit: cell.connections.SRST[0]!,
        polarity: pol('SRST_POLARITY'),
        value: bitsOf('SRST_VALUE'),
      };
    if (cell.connections.ARST)
      info.arst = {
        bit: cell.connections.ARST[0]!,
        polarity: pol('ARST_POLARITY'),
        value: bitsOf('ARST_VALUE'),
      };
    return info;
  }
  return null;
}

/**
 * Extracts the FSM of `signalName`. `sim` is used as a scratch evaluator; its state is
 * restored afterwards.
 */
export function extractFsm(sim: NetlistSimulator, signalName: string): FsmGraph {
  const module = sim.module;
  const signal = sim.signal(signalName);
  if (!signal) throw new Error(`No signal called ${signalName}`);
  const netBits = module.netnames[signalName]!.bits;
  const reg = registerFor(module, netBits);
  const graph: FsmGraph = {
    id: `hdl-${signalName}`,
    title: signalName,
    states: [],
    transitions: [],
    initial: null,
    notes: [],
  };
  if (!reg) {
    graph.notes.push(`"${signalName}" isn't stored in a register, so it isn't a state machine.`);
    return graph;
  }
  const namer = new NetlistNamer(module);
  const labels = signal.enumLabels;
  const saved = sim.snapshot();
  const v = sim.values;

  // Power-on value, and the reset value if the register has a reset.
  sim.reset();
  const powerOn = Number(sim.read(signal) ?? 0n);
  const resetValue = reg.srst?.value ?? reg.arst?.value;
  const initial = resetValue ?? powerOn;

  // Everything except the state register becomes unknown.
  const unknown: number[] = [];
  for (const [name, port] of Object.entries(module.ports))
    if (port.direction === 'input' && name !== 'clk')
      for (const b of port.bits) if (typeof b === 'number') unknown.push(b);
  for (const cell of Object.values(module.cells))
    if (REGISTER.test(cell.type) || cell.type === '$mem_v2')
      for (const b of cell.connections.Q ?? cell.connections.RD_DATA ?? [])
        if (typeof b === 'number' && !netBits.includes(b)) unknown.push(b);

  const bitIndex = (b: YosysBit) =>
    b === '0' ? 0 : b === '1' ? 1 : typeof b === 'number' ? b : -1;
  const readBit = (b: YosysBit): Tri =>
    b === '0' ? 0 : b === '1' ? 1 : typeof b === 'number' ? (v[b] as Tri) : X;
  const driverOf = new Map<number, YosysCell>();
  for (const cell of Object.values(module.cells)) {
    if (REGISTER.test(cell.type) || cell.type === '$mem_v2') continue; // these are sources
    for (const [port, bits] of Object.entries(cell.connections)) {
      const dir = cell.port_directions?.[port];
      if (dir ? dir !== 'output' : port !== 'Y') continue;
      for (const b of bits) if (typeof b === 'number') driverOf.set(b, cell);
    }
  }

  /** The closest unknown multiplexer select feeding the unknown bits of `start`. */
  function findBranch(
    start: YosysBit[],
  ): { kind: 'mux'; bit: number } | { kind: 'pmux'; bits: number[] } | null {
    const queue: number[] = [];
    const seen = new Set<number>();
    let source: number | null = null;
    for (const b of start) if (typeof b === 'number' && v[b] === X) queue.push(b);
    while (queue.length) {
      const bit = queue.shift()!;
      if (seen.has(bit)) continue;
      seen.add(bit);
      const cell = driverOf.get(bit);
      if (!cell) {
        // An input or another register: branch on it if no multiplexer select turns up.
        source ??= bit;
        continue;
      }
      const c = cell.connections;
      const follow = (bits: YosysBit[]) => {
        for (const b of bits)
          if (typeof b === 'number' && v[b] === X && !seen.has(b)) queue.push(b);
      };
      if (cell.type === '$mux') {
        const s = c.S![0]!;
        const sv = readBit(s);
        if (sv === X && typeof s === 'number') return { kind: 'mux', bit: s };
        follow(sv === 1 ? c.B! : c.A!);
        continue;
      }
      if (cell.type === '$pmux') {
        const sel = c.S ?? [];
        const xs = sel.filter((b): b is number => typeof b === 'number' && v[b] === X);
        if (xs.length) return { kind: 'pmux', bits: xs };
        const chosen = sel.findIndex((b) => readBit(b) === 1);
        const w = c.Y!.length;
        follow(chosen < 0 ? c.A! : c.B!.slice(chosen * w, (chosen + 1) * w));
        continue;
      }
      for (const [port, bits] of Object.entries(c)) if (port !== 'Y') follow(bits);
    }
    return source === null ? null : { kind: 'mux', bit: source };
  }

  const literal = (bit: number, value: 0 | 1) => {
    const text = namer.describe([bit]);
    return value === 1 ? text : negate(text);
  };

  type Leaf = { next: number | 'reset' | 'unknown'; path: string[] };

  function explore(state: number): Leaf[] {
    const leaves: Leaf[] = [];
    const forced = new Map<number, Tri>();
    const path: string[] = [];
    const visit = (depth: number) => {
      if (leaves.length >= MAX_LEAVES) return;
      for (const b of unknown) if (!forced.has(b)) v[b] = X;
      sim.poke(signal!.bits, BigInt(state));
      sim.evaluate(forced);
      const branchOn = (bit: number) => {
        if (depth >= MAX_DEPTH) return leaves.push({ next: 'unknown', path: [...path] });
        for (const value of [1, 0] as const) {
          forced.set(bit, value);
          path.push(literal(bit, value));
          visit(depth + 1);
          path.pop();
          forced.delete(bit);
        }
      };
      if (reg!.srst) {
        const r = readBit(reg!.srst.bit);
        if (r === X) {
          // Reset transitions are shown as a note, not as arrows: assume reset is inactive.
          forced.set(bitIndex(reg!.srst.bit), (1 - reg!.srst.polarity) as Tri);
          visit(depth);
          forced.delete(bitIndex(reg!.srst.bit));
          return;
        }
        if (r === reg!.srst.polarity) return void leaves.push({ next: 'reset', path: [...path] });
      }
      if (reg!.en) {
        const e = readBit(reg!.en.bit);
        if (e === X) {
          const branch = findBranch([reg!.en.bit]);
          if (!branch || branch.kind !== 'mux') return void branchOn(bitIndex(reg!.en.bit));
          return void branchOn(branch.bit);
        }
        if (e !== reg!.en.polarity) return void leaves.push({ next: state, path: [...path] });
      }
      let value = 0;
      let known = true;
      reg!.d.forEach((b, i) => {
        const bit = readBit(b);
        if (bit === X) known = false;
        else if (bit === 1) value |= 1 << i;
      });
      if (known) return void leaves.push({ next: value, path: [...path] });
      const branch = findBranch(reg!.d);
      if (!branch || depth >= MAX_DEPTH)
        return void leaves.push({ next: 'unknown', path: [...path] });
      if (branch.kind === 'mux') return void branchOn(branch.bit);
      // Parallel case: exactly one select is true, or none.
      for (const chosen of [...branch.bits, -1]) {
        for (const b of branch.bits) forced.set(b, b === chosen ? 1 : 0);
        path.push(
          chosen < 0 ? branch.bits.map((b) => literal(b, 0)).join(' && ') : literal(chosen, 1),
        );
        visit(depth + 1);
        path.pop();
      }
      for (const b of branch.bits) forced.delete(b);
    };
    visit(0);
    return leaves;
  }

  const stateId = (value: number) => `v${value}`;
  const nameOf = (value: number) => labels.get(value) ?? `${signalName} = ${value}`;
  const found = new Map<number, FsmGraphState>();
  const queue = [initial];
  let unknownTarget = false;
  try {
    while (queue.length) {
      const state = queue.shift()!;
      if (found.has(state)) continue;
      if (found.size >= MAX_STATES) {
        graph.notes.push(
          `Stopped after ${MAX_STATES} states: "${signalName}" behaves more like a counter or data register than a state machine.`,
        );
        break;
      }
      found.set(state, { id: stateId(state), label: nameOf(state), value: state, src: signal.src });
      const byTarget = new Map<string, string[][]>();
      for (const leaf of explore(state)) {
        if (leaf.next === 'reset') continue;
        const target = leaf.next === 'unknown' ? 'unknown' : stateId(leaf.next);
        if (leaf.next === 'unknown') unknownTarget = true;
        else if (!found.has(leaf.next)) queue.push(leaf.next);
        if (!byTarget.has(target)) byTarget.set(target, []);
        byTarget.get(target)!.push(leaf.path);
      }
      for (const [target, raw] of byTarget) {
        const paths = simplify(raw);
        const always = paths.some((p) => p.length === 0);
        const label = always
          ? ''
          : paths.length === 1
            ? paths[0]!.join(' && ')
            : paths.map((p) => (p.length > 1 ? `(${p.join(' && ')})` : p[0])).join(' || ');
        graph.transitions.push({
          id: `t${graph.transitions.length}`,
          from: stateId(state),
          to: target,
          label,
        });
      }
    }
  } finally {
    sim.restore(saved);
  }

  graph.states = [...found.values()].sort((a, b) => a.value! - b.value!);
  for (const [value, label] of labels)
    if (!found.has(value))
      graph.states.push({ id: stateId(value), label, value, src: signal.src, unreachable: true });
  if (unknownTarget) {
    graph.states.push({
      id: 'unknown',
      label: '?',
      detail: 'Next state depends on data (not a constant)',
    });
    graph.notes.push('Some next states are computed from data, shown as "?".');
  }
  graph.initial = stateId(initial);
  if (resetValue !== undefined)
    graph.notes.push(
      `${nameOf(resetValue)} is the reset state (${reg.srst ? 'synchronous' : 'asynchronous'} reset: ${namer.describe([(reg.srst ?? reg.arst)!.bit])}).`,
    );
  merge(graph.transitions);
  return graph;
}

/**
 * Merges paths that differ only in one literal and its negation ("a && b" + "a && !b" → "a"),
 * and drops duplicate literals. Repeats until nothing changes.
 */
function simplify(paths: string[][]): string[][] {
  let list = paths.map((p) => [...new Set(p)]);
  for (let changed = true; changed;) {
    changed = false;
    outer: for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        if (a.length !== b.length) continue;
        const onlyA = a.filter((x) => !b.includes(x));
        const onlyB = b.filter((x) => !a.includes(x));
        if (onlyA.length === 1 && onlyB.length === 1 && negate(onlyA[0]!) === onlyB[0]) {
          list[i] = a.filter((x) => x !== onlyA[0]);
          list.splice(j, 1);
          changed = true;
          break outer;
        }
        if (onlyA.length === 0 && onlyB.length === 0) {
          list.splice(j, 1);
          changed = true;
          break outer;
        }
      }
  }
  // A path that is a subset of another makes the longer one redundant.
  list = list.filter(
    (p, i) => !list.some((q, j) => j !== i && q.length < p.length && q.every((x) => p.includes(x))),
  );
  return list;
}

/** Drops exact duplicates (same from, to and label). */
function merge(transitions: FsmGraphTransition[]): void {
  const seen = new Set<string>();
  for (let i = transitions.length - 1; i >= 0; i--) {
    const t = transitions[i]!;
    const key = `${t.from}|${t.to}|${t.label}`;
    if (seen.has(key)) transitions.splice(i, 1);
    else seen.add(key);
  }
}
