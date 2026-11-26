/**
 * Cycle-based simulator for a flattened Yosys netlist (coarse-grain cells, after
 * `proc; flatten; opt; memory -nomap`). One clock domain: every flip-flop must be clocked by
 * the top-level `clk` port on its rising edge. Each {@link NetlistSimulator.tick} is one
 * rising edge.
 *
 * Values are three-valued per bit: 0, 1 and X (unknown). X appears only when the design itself
 * produces it (e.g. a division by zero or reading outside a memory) or when the FSM extractor
 * asks "what happens if this input is unknown?". Flip-flops start at their declared initial
 * value, or 0 (as on iCE40 and Gowin FPGAs).
 */
import {
  enumLabels,
  isUserName,
  paramBits,
  paramInt,
  parseSrc,
  type YosysBit,
  type YosysCell,
  type YosysModule,
} from './netlist.js';

export const X = 2;
export type Tri = 0 | 1 | 2;

export class NetlistError extends Error {
  constructor(
    message: string,
    readonly cell?: string,
    readonly src?: { file: string; line: number },
  ) {
    super(message);
    this.name = 'NetlistError';
  }
}

export type SignalKind = 'input' | 'output' | 'reg' | 'wire';

export interface NetSignal {
  /** Name from the HDL (hierarchical names after flattening contain dots). */
  name: string;
  width: number;
  kind: SignalKind;
  signed: boolean;
  bits: Int32Array;
  src: { file: string; line: number } | null;
  /** Value → name, for SystemVerilog enum-typed signals. */
  enumLabels: Map<number, string>;
}

export interface NetlistSnapshot {
  values: Uint8Array;
  memories: bigint[][];
  ticks: number;
}

interface CombNode {
  name: string;
  inputs: Int32Array[];
  outputs: Int32Array[];
  run: () => void;
}

interface Register {
  name: string;
  q: Int32Array;
  /** Computes the value to store at the clock edge (null = keep). Called before any update. */
  next: () => Uint8Array | null;
  /** Asynchronous override (reset/set/load), or null when inactive. */
  async?: () => Uint8Array | null;
}

interface Memory {
  name: string;
  words: bigint[];
  width: number;
  offset: number;
}

const IGNORED = new Set(['$print', '$check', '$scopeinfo', '$assert', '$assume', '$cover']);

// ------------------------------------------------------------------ bit helpers

function readBig(v: Uint8Array, idx: Int32Array): bigint | null {
  const n = idx.length;
  if (n <= 30) {
    let r = 0;
    for (let i = n - 1; i >= 0; i--) {
      const b = v[idx[i]!]!;
      if (b === X) return null;
      r = r * 2 + b;
    }
    return BigInt(r);
  }
  let r = 0n;
  for (let top = n; top > 0; top -= 30) {
    const lo = Math.max(0, top - 30);
    let chunk = 0;
    for (let i = top - 1; i >= lo; i--) {
      const b = v[idx[i]!]!;
      if (b === X) return null;
      chunk = chunk * 2 + b;
    }
    r = (r << BigInt(top - lo)) | BigInt(chunk);
  }
  return r;
}

function writeBig(v: Uint8Array, idx: Int32Array, value: bigint): void {
  let x = BigInt.asUintN(idx.length, value);
  for (let i = 0; i < idx.length; i += 30) {
    let chunk = Number(x & 0x3fffffffn);
    x >>= 30n;
    const end = Math.min(idx.length, i + 30);
    for (let j = i; j < end; j++) {
      v[idx[j]!] = chunk & 1;
      chunk >>>= 1;
    }
  }
}

function writeX(v: Uint8Array, idx: Int32Array): void {
  for (let i = 0; i < idx.length; i++) v[idx[i]!] = X;
}

/** Bit i of a signal extended to any width (sign- or zero-extension). */
function extBit(v: Uint8Array, idx: Int32Array, i: number, signed: boolean): Tri {
  if (i < idx.length) return v[idx[i]!] as Tri;
  if (signed && idx.length > 0) return v[idx[idx.length - 1]!] as Tri;
  return 0;
}

/** Interprets `value` (width bits) as signed or unsigned and extends it to a BigInt. */
function toNum(value: bigint, width: number, signed: boolean): bigint {
  return signed && width > 0 ? BigInt.asIntN(width, value) : value;
}

const not3 = (a: Tri): Tri => (a === X ? X : ((1 - a) as Tri));
const and3 = (a: Tri, b: Tri): Tri => (a === 0 || b === 0 ? 0 : a === X || b === X ? X : 1);
const or3 = (a: Tri, b: Tri): Tri => (a === 1 || b === 1 ? 1 : a === X || b === X ? X : 0);
const xor3 = (a: Tri, b: Tri): Tri => (a === X || b === X ? X : ((a ^ b) as Tri));

/** Parses a Yosys constant bit string (MSB first) into bits (LSB first); x/z → 0 or X. */
function constBits(text: string, width: number, xAs: Tri = 0): Uint8Array {
  const out = new Uint8Array(width);
  for (let i = 0; i < width; i++) {
    const ch = text[text.length - 1 - i];
    out[i] = ch === '1' ? 1 : ch === '0' || ch === undefined ? 0 : xAs;
  }
  return out;
}

// ------------------------------------------------------------------ simulator

export class NetlistSimulator {
  readonly signals: NetSignal[];
  readonly inputs: NetSignal[];
  readonly outputs: NetSignal[];
  readonly warnings: string[] = [];
  ticks = 0;

  private readonly v: Uint8Array;
  private readonly comb: CombNode[];
  private readonly registers: Register[] = [];
  private readonly memories: Memory[] = [];
  private readonly memWrites: (() => (() => void) | null)[] = [];
  private readonly asyncRegs: Register[] = [];
  private readonly clockBit: number | null;
  private readonly byName = new Map<string, NetSignal>();
  private readonly initial: NetlistSnapshot;

  constructor(
    readonly module: YosysModule,
    options: { clock?: string } = {},
  ) {
    const clockName = options.clock ?? 'clk';
    let maxBit = 1;
    const scan = (bits: YosysBit[]) => {
      for (const b of bits) if (typeof b === 'number' && b > maxBit) maxBit = b;
    };
    for (const p of Object.values(module.ports)) scan(p.bits);
    for (const n of Object.values(module.netnames)) scan(n.bits);
    for (const c of Object.values(module.cells))
      for (const b of Object.values(c.connections)) scan(b);
    const xSlot = maxBit + 1;
    this.v = new Uint8Array(maxBit + 2);
    this.v[1] = 1;
    this.v[xSlot] = X;
    const idx = (bits: YosysBit[]) =>
      Int32Array.from(bits, (b) =>
        b === '0' ? 0 : b === '1' ? 1 : b === 'x' || b === 'z' ? xSlot : b,
      );

    const clockPort = module.ports[clockName];
    this.clockBit =
      clockPort && clockPort.direction === 'input' && typeof clockPort.bits[0] === 'number'
        ? clockPort.bits[0]
        : null;

    // Signals the user named (ports first).
    const regBits = new Set<number>();
    for (const cell of Object.values(module.cells)) {
      if (isRegisterType(cell.type))
        for (const b of cell.connections.Q ?? []) if (typeof b === 'number') regBits.add(b);
    }
    const signals: NetSignal[] = [];
    for (const [name, net] of Object.entries(module.netnames)) {
      if (!isUserName(name) || net.hide_name) continue;
      const port = module.ports[name];
      const kind: SignalKind = port
        ? port.direction === 'input'
          ? 'input'
          : 'output'
        : net.bits.some((b) => typeof b === 'number' && regBits.has(b))
          ? 'reg'
          : 'wire';
      signals.push({
        name,
        width: net.bits.length,
        kind,
        signed: Boolean(net.signed),
        bits: idx(net.bits),
        src: parseSrc(net.attributes.src),
        enumLabels: enumLabels(net),
      });
    }
    const order: Record<SignalKind, number> = { input: 0, output: 1, reg: 2, wire: 3 };
    signals.sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name));
    this.signals = signals;
    for (const s of signals) this.byName.set(s.name, s);
    this.inputs = signals.filter((s) => s.kind === 'input');
    this.outputs = signals.filter((s) => s.kind === 'output');

    // Initial values from `init` attributes.
    for (const net of Object.values(module.netnames)) {
      const init = net.attributes.init;
      if (typeof init !== 'string') continue;
      const bits = constBits(init, net.bits.length);
      net.bits.forEach((b, i) => {
        if (typeof b === 'number') this.v[b] = bits[i]!;
      });
    }

    const combNodes: CombNode[] = [];
    for (const [name, cell] of Object.entries(module.cells)) {
      if (IGNORED.has(cell.type)) continue;
      const src = parseSrc(cell.attributes.src) ?? undefined;
      const conn = (port: string) => idx(cell.connections[port] ?? []);
      if (cell.type === '$mem_v2' || cell.type === '$mem') {
        this.addMemory(name, cell, conn, combNodes, src);
      } else if (isRegisterType(cell.type)) {
        this.addRegister(name, cell, conn, src);
      } else if (/^\$(dlatch|adlatch|dlatchsr|_DLATCH)/.test(cell.type)) {
        const q = describeBits(module, cell.connections.Q ?? []);
        throw new NetlistError(
          `This code makes a latch${q ? ` for "${q}"` : ''}: in a combinational block it keeps its old value when no branch assigns it. Give it a value at the top of the always_comb / always @* block (or in every branch).`,
          name,
          src,
        );
      } else {
        const node = combCell(name, cell, conn, this.v);
        if (!node)
          throw new NetlistError(`The simulator doesn't support "${cell.type}" yet.`, name, src);
        combNodes.push(node);
      }
    }
    this.comb = sortComb(combNodes, module);
    this.settle();
    this.initial = this.snapshot();
  }

  // ---------------------------------------------------------------- building

  private checkClock(name: string, cell: YosysCell, src?: { file: string; line: number }) {
    const clk = cell.connections.CLK?.[0];
    if (paramInt(cell, 'CLK_POLARITY', 1) !== 1)
      throw new NetlistError(
        'Falling-edge clocks (negedge) are not supported by the simulator. Use posedge clk.',
        name,
        src,
      );
    if (this.clockBit === null || clk !== this.clockBit)
      throw new NetlistError(
        `Every register must be clocked by the top-level "clk" input. To make something slower, keep using clk and add an enable (e.g. a counter that pulses "tick" once every N cycles) instead of creating a new clock.`,
        name,
        src,
      );
  }

  private addRegister(
    name: string,
    cell: YosysCell,
    conn: (port: string) => Int32Array,
    src?: { file: string; line: number },
  ) {
    const v = this.v;
    const t = cell.type;
    const q = conn('Q');
    const d = conn('D');
    const width = q.length;
    const read = (bits: Int32Array) => {
      const out = new Uint8Array(bits.length);
      for (let i = 0; i < bits.length; i++) out[i] = v[bits[i]!]!;
      return out;
    };
    const active = (port: string, polarityParam: string) => {
      const bit = conn(port)[0];
      const pol = paramInt(cell, polarityParam, 1);
      return () => {
        const b = bit === undefined ? 0 : v[bit]!;
        return b === X ? X : b === pol ? 1 : 0;
      };
    };
    const hasEn = /e$/.test(t) || t === '$sdffce' || t === '$dffsre' || t === '$aldffe';
    this.checkClock(name, cell, src);
    const en = hasEn ? active('EN', 'EN_POLARITY') : () => 1 as Tri;

    let next: () => Uint8Array | null;
    let async: (() => Uint8Array | null) | undefined;

    if (t === '$dff' || t === '$dffe') {
      next = () => {
        const e = en();
        return e === 1 ? read(d) : e === X ? new Uint8Array(width).fill(X) : null;
      };
    } else if (t === '$sdff' || t === '$sdffe' || t === '$sdffce') {
      const srst = active('SRST', 'SRST_POLARITY');
      const value = constBits(paramBits(cell, 'SRST_VALUE'), width);
      next = () => {
        const e = en();
        const r = srst();
        if (t === '$sdffce') {
          if (e === 0) return null;
          return r === 1 ? value.slice() : read(d);
        }
        if (r === 1) return value.slice();
        return e === 1 ? read(d) : null;
      };
    } else if (t === '$adff' || t === '$adffe') {
      const arst = active('ARST', 'ARST_POLARITY');
      const value = constBits(paramBits(cell, 'ARST_VALUE'), width);
      async = () => (arst() === 1 ? value.slice() : null);
      next = () => (en() === 1 ? read(d) : null);
    } else if (t === '$dffsr' || t === '$dffsre') {
      const set = conn('SET');
      const clr = conn('CLR');
      const setPol = paramInt(cell, 'SET_POLARITY', 1);
      const clrPol = paramInt(cell, 'CLR_POLARITY', 1);
      async = () => {
        let any = false;
        const out = read(q);
        for (let i = 0; i < width; i++) {
          if (v[clr[i]!] === clrPol) {
            out[i] = 0;
            any = true;
          } else if (v[set[i]!] === setPol) {
            out[i] = 1;
            any = true;
          }
        }
        return any ? out : null;
      };
      next = () => (en() === 1 ? read(d) : null);
    } else if (t === '$aldff' || t === '$aldffe') {
      const aload = active('ALOAD', 'ALOAD_POLARITY');
      const ad = conn('AD');
      async = () => (aload() === 1 ? read(ad) : null);
      next = () => (en() === 1 ? read(d) : null);
    } else {
      throw new NetlistError(`The simulator doesn't support "${t}" registers.`, name, src);
    }
    const reg: Register = { name, q, next, async };
    this.registers.push(reg);
    if (async) this.asyncRegs.push(reg);
  }

  private addMemory(
    name: string,
    cell: YosysCell,
    conn: (port: string) => Int32Array,
    comb: CombNode[],
    src?: { file: string; line: number },
  ) {
    const v = this.v;
    const size = paramInt(cell, 'SIZE');
    const width = paramInt(cell, 'WIDTH');
    const abits = paramInt(cell, 'ABITS');
    const offset = paramInt(cell, 'OFFSET');
    const init = paramBits(cell, 'INIT');
    const words: bigint[] = [];
    const initBits = constBits(init, size * width);
    for (let w = 0; w < size; w++) {
      let value = 0n;
      for (let b = width - 1; b >= 0; b--) value = (value << 1n) | BigInt(initBits[w * width + b]!);
      words.push(value);
    }
    const mem: Memory = {
      name: String(cell.parameters.MEMID ?? name).replace(/^\\/, ''),
      words,
      width,
      offset,
    };
    this.memories.push(mem);
    const slice = (bits: Int32Array, i: number, w: number) => bits.subarray(i * w, (i + 1) * w);
    const rdPorts = paramInt(cell, 'RD_PORTS');
    const wrPorts = paramInt(cell, 'WR_PORTS');
    const rdClkEn = paramBits(cell, 'RD_CLK_ENABLE');
    const wrClkEn = paramBits(cell, 'WR_CLK_ENABLE');
    const bitAt = (bits: string, i: number) => bits[bits.length - 1 - i] === '1';
    const address = (addr: Int32Array) => {
      const a = readBig(v, addr);
      if (a === null) return -1;
      const i = Number(a) - offset;
      return i >= 0 && i < size ? i : -1;
    };

    for (let p = 0; p < wrPorts; p++) {
      if (!bitAt(wrClkEn, p))
        throw new NetlistError('Memories written without a clock are not supported.', name, src);
      const clk = cell.connections.WR_CLK?.[p];
      if (clk !== this.clockBit)
        throw new NetlistError('Memories must be written on the top-level clk.', name, src);
      const addr = slice(conn('WR_ADDR'), p, abits);
      const data = slice(conn('WR_DATA'), p, width);
      const en = slice(conn('WR_EN'), p, width);
      this.memWrites.push(() => {
        const i = address(addr);
        if (i < 0) return null;
        let mask = 0n;
        let value = 0n;
        for (let b = width - 1; b >= 0; b--) {
          mask <<= 1n;
          value <<= 1n;
          if (v[en[b]!] === 1) {
            mask |= 1n;
            if (v[data[b]!] === 1) value |= 1n;
          }
        }
        if (mask === 0n) return null;
        return () => {
          mem.words[i] = (mem.words[i]! & ~mask) | value;
        };
      });
    }

    for (let p = 0; p < rdPorts; p++) {
      const addr = slice(conn('RD_ADDR'), p, abits);
      const data = slice(conn('RD_DATA'), p, width);
      if (!bitAt(rdClkEn, p)) {
        comb.push({
          name: `${name} read ${p}`,
          inputs: [addr],
          outputs: [data],
          run: () => {
            const i = address(addr);
            if (i < 0) writeX(v, data);
            else writeBig(v, data, mem.words[i]!);
          },
        });
        continue;
      }
      if (cell.connections.RD_CLK?.[p] !== this.clockBit)
        throw new NetlistError('Memories must be read on the top-level clk.', name, src);
      const en = conn('RD_EN')[p];
      const srst = conn('RD_SRST')[p];
      const srstValue = constBits(paramBits(cell, 'RD_SRST_VALUE'), rdPorts * width).subarray(
        p * width,
        (p + 1) * width,
      );
      const reg: Register = {
        name: `${name} read ${p}`,
        q: data,
        next: () => {
          if (srst !== undefined && v[srst] === 1) return srstValue.slice();
          if (en !== undefined && v[en] !== 1) return null;
          const i = address(addr);
          const out = new Uint8Array(width);
          if (i < 0) return out.fill(X);
          let w = mem.words[i]!;
          for (let b = 0; b < width; b++) {
            out[b] = Number(w & 1n);
            w >>= 1n;
          }
          return out;
        },
      };
      this.registers.push(reg);
    }
  }

  // ---------------------------------------------------------------- running

  /** Recomputes all combinational logic from inputs and register outputs. */
  settle(): void {
    for (let round = 0; round < 8; round++) {
      for (const node of this.comb) node.run();
      let changed = false;
      for (const reg of this.asyncRegs) {
        const forced = reg.async!();
        if (!forced) continue;
        for (let i = 0; i < reg.q.length; i++) {
          if (this.v[reg.q[i]!] !== forced[i]) {
            this.v[reg.q[i]!] = forced[i]!;
            changed = true;
          }
        }
      }
      if (!changed) return;
    }
  }

  /** One rising edge of clk. */
  tick(): void {
    this.settle();
    const updates: [Register, Uint8Array][] = [];
    for (const reg of this.registers) {
      const value = reg.next();
      if (value) updates.push([reg, value]);
    }
    const writes = this.memWrites.map((w) => w()).filter((w): w is () => void => w !== null);
    for (const [reg, value] of updates) {
      if (reg.async?.()) continue; // held by an asynchronous reset/set
      for (let i = 0; i < reg.q.length; i++) this.v[reg.q[i]!] = value[i]!;
    }
    for (const write of writes) write();
    this.ticks++;
    this.settle();
  }

  run(ticks: number): void {
    for (let i = 0; i < ticks; i++) this.tick();
  }

  signal(name: string): NetSignal | undefined {
    return this.byName.get(name);
  }

  setInput(name: string, value: number | bigint): void {
    const s = this.byName.get(name);
    if (!s || s.kind !== 'input') throw new Error(`No input called ${name}`);
    if (s.bits[0] === this.clockBit) return;
    writeBig(this.v, s.bits, BigInt(value));
    this.settle();
  }

  /** Current value of a named signal; null if any bit is X. */
  get(name: string): bigint | null {
    const s = this.byName.get(name);
    if (!s) throw new Error(`No signal called ${name}`);
    return readBig(this.v, s.bits);
  }

  read(signal: NetSignal): bigint | null {
    return readBig(this.v, signal.bits);
  }

  /** Bits of a signal, LSB first, as 0/1/2 (X). */
  readBits(signal: NetSignal): Uint8Array {
    const out = new Uint8Array(signal.width);
    for (let i = 0; i < signal.width; i++) out[i] = this.v[signal.bits[i]!]!;
    return out;
  }

  /** Raw bit values (indexed by Yosys bit id). For the datapath view. */
  bitValue(bit: YosysBit): Tri {
    if (bit === '0') return 0;
    if (bit === '1') return 1;
    if (typeof bit !== 'number') return X;
    return this.v[bit] as Tri;
  }

  memoryContents(): { name: string; width: number; offset: number; words: readonly bigint[] }[] {
    return this.memories;
  }

  snapshot(): NetlistSnapshot {
    return {
      values: this.v.slice(),
      memories: this.memories.map((m) => m.words.slice()),
      ticks: this.ticks,
    };
  }

  restore(snapshot: NetlistSnapshot): void {
    this.v.set(snapshot.values);
    snapshot.memories.forEach((words, i) => {
      this.memories[i]!.words = words.slice();
    });
    this.ticks = snapshot.ticks;
  }

  /** Back to power-on: registers and memories at their initial values, inputs at 0. */
  reset(): void {
    this.restore(this.initial);
  }

  // -------------------------------------------------- partial evaluation (FSM extraction)

  /** Writes a raw value into bits (inputs or register outputs) without settling. */
  poke(bits: Int32Array, value: bigint | null): void {
    if (value === null) writeX(this.v, bits);
    else writeBig(this.v, bits, value);
  }

  /** The bit array behind the simulation (read-only use). */
  get values(): Uint8Array {
    return this.v;
  }

  /**
   * Recomputes combinational logic once, ignoring async resets. Bits in `forced` keep the
   * given value even if logic drives them (used to explore "what if this condition is true").
   */
  evaluate(forced?: Map<number, Tri>): void {
    if (!forced || forced.size === 0) {
      for (const node of this.comb) node.run();
      return;
    }
    for (const [bit, value] of forced) this.v[bit] = value;
    for (const node of this.comb) {
      node.run();
      for (const out of node.outputs)
        for (let i = 0; i < out.length; i++) {
          const f = forced.get(out[i]!);
          if (f !== undefined) this.v[out[i]!] = f;
        }
    }
  }
}

function isRegisterType(type: string): boolean {
  return /^\$(dff|dffe|sdff|sdffe|sdffce|adff|adffe|dffsr|dffsre|aldff|aldffe)$/.test(type);
}

/** Names the user's signal that owns these bits, if any ("count[3:0]"). */
export function describeBits(module: YosysModule, bits: YosysBit[]): string | null {
  const first = bits[0];
  if (typeof first !== 'number') return null;
  for (const [name, net] of Object.entries(module.netnames)) {
    if (!isUserName(name)) continue;
    const start = net.bits.indexOf(first);
    if (start < 0) continue;
    const matches = bits.every((b, i) => net.bits[start + i] === b);
    if (!matches) continue;
    if (bits.length === net.bits.length) return name;
    const lo = start + (net.offset ?? 0);
    return bits.length === 1 ? `${name}[${lo}]` : `${name}[${lo + bits.length - 1}:${lo}]`;
  }
  return null;
}

// ------------------------------------------------------------------ combinational cells

function combCell(
  name: string,
  cell: YosysCell,
  conn: (port: string) => Int32Array,
  v: Uint8Array,
): CombNode | null {
  const t = cell.type;
  const A = conn('A');
  const B = conn('B');
  const S = conn('S');
  const Y = conn('Y');
  const yw = Y.length;
  const aSigned = paramInt(cell, 'A_SIGNED') === 1;
  const bSigned = paramInt(cell, 'B_SIGNED') === 1;
  const both = aSigned && bSigned;
  const node = (inputs: Int32Array[], run: () => void): CombNode => ({
    name,
    inputs,
    outputs: [Y],
    run,
  });
  const setY1 = (r: Tri) => {
    v[Y[0]!] = r;
    for (let i = 1; i < yw; i++) v[Y[i]!] = 0;
  };
  const reduceOr = (bits: Int32Array): Tri => {
    let x = false;
    for (let i = 0; i < bits.length; i++) {
      const b = v[bits[i]!]!;
      if (b === 1) return 1;
      if (b === X) x = true;
    }
    return x ? X : 0;
  };

  switch (t) {
    case '$not':
    case '$pos':
      return node([A], () => {
        for (let i = 0; i < yw; i++) {
          const b = extBit(v, A, i, aSigned);
          v[Y[i]!] = t === '$not' ? not3(b) : b;
        }
      });
    case '$neg':
      return node([A], () => {
        const a = readBig(v, A);
        if (a === null) writeX(v, Y);
        else writeBig(v, Y, -toNum(a, A.length, aSigned));
      });
    case '$reduce_and':
      return node([A], () => {
        let r: Tri = 1;
        for (let i = 0; i < A.length; i++) r = and3(r, v[A[i]!] as Tri);
        setY1(r);
      });
    case '$reduce_or':
    case '$reduce_bool':
      return node([A], () => setY1(reduceOr(A)));
    case '$reduce_xor':
    case '$reduce_xnor':
      return node([A], () => {
        let r: Tri = 0;
        for (let i = 0; i < A.length; i++) r = xor3(r, v[A[i]!] as Tri);
        setY1(t === '$reduce_xnor' ? not3(r) : r);
      });
    case '$logic_not':
      return node([A], () => setY1(not3(reduceOr(A))));
    case '$logic_and':
    case '$logic_or':
      return node([A, B], () => {
        const a = reduceOr(A);
        const b = reduceOr(B);
        setY1(t === '$logic_and' ? and3(a, b) : or3(a, b));
      });
    case '$and':
    case '$or':
    case '$xor':
    case '$xnor':
      return node([A, B], () => {
        for (let i = 0; i < yw; i++) {
          const a = extBit(v, A, i, both);
          const b = extBit(v, B, i, both);
          v[Y[i]!] =
            t === '$and'
              ? and3(a, b)
              : t === '$or'
                ? or3(a, b)
                : t === '$xor'
                  ? xor3(a, b)
                  : not3(xor3(a, b));
        }
      });
    case '$bwmux':
      return node([A, B, S], () => {
        for (let i = 0; i < yw; i++) {
          const s = v[S[i]!]!;
          const a = v[A[i]!] as Tri;
          const b = v[B[i]!] as Tri;
          v[Y[i]!] = s === 0 ? a : s === 1 ? b : a === b ? a : X;
        }
      });
    case '$eq':
    case '$ne':
    case '$eqx':
    case '$nex': {
      const w = Math.max(A.length, B.length);
      return node([A, B], () => {
        let r: Tri = 1;
        for (let i = 0; i < w; i++) {
          const a = extBit(v, A, i, both);
          const b = extBit(v, B, i, both);
          if (t === '$eqx' || t === '$nex') {
            if (a !== b) r = 0;
          } else if (a !== X && b !== X) {
            if (a !== b) {
              r = 0;
              break;
            }
          } else r = X;
        }
        setY1(t === '$ne' || t === '$nex' ? not3(r) : r);
      });
    }
    case '$lt':
    case '$le':
    case '$gt':
    case '$ge':
      return node([A, B], () => {
        const a = readBig(v, A);
        const b = readBig(v, B);
        if (a === null || b === null) return setY1(X);
        const x = toNum(a, A.length, both);
        const y = toNum(b, B.length, both);
        const r = t === '$lt' ? x < y : t === '$le' ? x <= y : t === '$gt' ? x > y : x >= y;
        setY1(r ? 1 : 0);
      });
    case '$add':
    case '$sub':
    case '$mul':
    case '$div':
    case '$mod':
    case '$divfloor':
    case '$modfloor':
    case '$pow':
      return node([A, B], () => {
        const a = readBig(v, A);
        const b = readBig(v, B);
        if (a === null || b === null) return writeX(v, Y);
        const x = toNum(a, A.length, both);
        const y = toNum(b, B.length, both);
        let r: bigint;
        switch (t) {
          case '$add':
            r = x + y;
            break;
          case '$sub':
            r = x - y;
            break;
          case '$mul':
            r = x * y;
            break;
          case '$pow':
            if (y < 0n) r = 0n;
            else if (y > 4096n) r = x === 0n || x === 1n ? x : 0n;
            else r = x ** y;
            break;
          default: {
            if (y === 0n) return writeX(v, Y);
            if (t === '$div') r = x / y;
            else if (t === '$mod') r = x % y;
            else {
              const q = x / y;
              const floorQ = x % y !== 0n && x < 0n !== y < 0n ? q - 1n : q;
              r = t === '$divfloor' ? floorQ : x - floorQ * y;
            }
          }
        }
        writeBig(v, Y, r);
      });
    case '$shl':
    case '$sshl':
    case '$shr':
    case '$sshr':
    case '$shift':
      return node([A, B], () => {
        const a = readBig(v, A);
        const bRaw = readBig(v, B);
        if (a === null || bRaw === null) return writeX(v, Y);
        const w = Math.max(A.length, yw);
        let amount = t === '$shift' ? toNum(bRaw, B.length, bSigned) : bRaw;
        let left = t === '$shl' || t === '$sshl';
        if (t === '$shift' && amount < 0n) {
          left = true;
          amount = -amount;
        }
        if (amount > 4096n) amount = 4096n;
        const ext = BigInt.asUintN(w, toNum(a, A.length, aSigned));
        let r: bigint;
        if (left) r = ext << amount;
        else if (t === '$sshr' && aSigned) r = BigInt.asIntN(w, ext) >> amount;
        else r = ext >> amount;
        writeBig(v, Y, r);
      });
    case '$shiftx':
      return node([A, B], () => {
        const bRaw = readBig(v, B);
        if (bRaw === null) return writeX(v, Y);
        const shift = Number(toNum(bRaw, B.length, bSigned));
        for (let i = 0; i < yw; i++) {
          const src = i + shift;
          v[Y[i]!] = src >= 0 && src < A.length ? v[A[src]!]! : X;
        }
      });
    case '$mux':
      return node([A, B, S], () => {
        const s = v[S[0]!]!;
        for (let i = 0; i < yw; i++) {
          const a = v[A[i]!] as Tri;
          const b = v[B[i]!] as Tri;
          v[Y[i]!] = s === 0 ? a : s === 1 ? b : a === b ? a : X;
        }
      });
    case '$pmux':
      return node([A, B, S], () => {
        let chosen = -1;
        let unknown = false;
        for (let i = 0; i < S.length; i++) {
          const s = v[S[i]!]!;
          if (s === X) unknown = true;
          else if (s === 1) {
            if (chosen >= 0) unknown = true;
            chosen = i;
          }
        }
        if (unknown) return writeX(v, Y);
        for (let i = 0; i < yw; i++) v[Y[i]!] = chosen < 0 ? v[A[i]!]! : v[B[chosen * yw + i]!]!;
      });
    case '$bmux': {
      const width = paramInt(cell, 'WIDTH', yw);
      return node([A, S], () => {
        const s = readBig(v, S);
        if (s === null) return writeX(v, Y);
        const base = Number(s) * width;
        for (let i = 0; i < yw; i++) v[Y[i]!] = v[A[base + i]!] ?? X;
      });
    }
    case '$demux': {
      const width = paramInt(cell, 'WIDTH', A.length);
      return node([A, S], () => {
        const s = readBig(v, S);
        if (s === null) return writeX(v, Y);
        const base = Number(s) * width;
        for (let i = 0; i < yw; i++)
          v[Y[i]!] = i >= base && i < base + width ? v[A[i - base]!]! : 0;
      });
    }
    case '$concat':
      return node([A, B], () => {
        for (let i = 0; i < yw; i++) v[Y[i]!] = i < A.length ? v[A[i]!]! : v[B[i - A.length]!]!;
      });
    case '$slice': {
      const offset = paramInt(cell, 'OFFSET');
      return node([A], () => {
        for (let i = 0; i < yw; i++) v[Y[i]!] = v[A[offset + i]!] ?? X;
      });
    }
    case '$lut': {
      const lut = paramBits(cell, 'LUT');
      return node([A], () => {
        const a = readBig(v, A);
        if (a === null) return setY1(X);
        setY1(lut[lut.length - 1 - Number(a)] === '1' ? 1 : 0);
      });
    }
    case '$buf':
    case '$_BUF_':
      return node([A], () => {
        for (let i = 0; i < yw; i++) v[Y[i]!] = v[A[i]!]!;
      });
    default:
      return null;
  }
}

function sortComb(nodes: CombNode[], module: YosysModule): CombNode[] {
  const driver = new Map<number, number>();
  nodes.forEach((n, i) => {
    for (const out of n.outputs)
      for (const b of out) {
        if (b < 2) continue;
        driver.set(b, i);
      }
  });
  const deps: number[][] = nodes.map(() => []);
  const indegree = new Int32Array(nodes.length);
  nodes.forEach((n, i) => {
    const seen = new Set<number>();
    for (const input of n.inputs)
      for (const b of input) {
        const d = driver.get(b);
        if (d === undefined || d === i || seen.has(d)) continue;
        seen.add(d);
        deps[d]!.push(i);
        indegree[i]!++;
      }
  });
  const order: CombNode[] = [];
  const queue: number[] = [];
  indegree.forEach((d, i) => {
    if (d === 0) queue.push(i);
  });
  while (queue.length) {
    const i = queue.shift()!;
    order.push(nodes[i]!);
    for (const j of deps[i]!) if (--indegree[j]! === 0) queue.push(j);
  }
  if (order.length < nodes.length) {
    const stuck = nodes.filter((_, i) => indegree[i]! > 0);
    const names = new Set<string>();
    for (const n of stuck)
      for (const out of n.outputs) {
        const d = describeBits(module, [...out]);
        if (d) names.add(d);
      }
    throw new NetlistError(
      `Combinational loop: ${[...names].slice(0, 4).join(', ') || 'some signals'} depend on themselves without a register in between. Break the loop with a register (always_ff).`,
    );
  }
  return order;
}
