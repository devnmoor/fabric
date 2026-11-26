import type { BoolExpr, NumExpr } from '../compiler/ast.js';
import { safeText } from '../compiler/describe.js';
import {
  bitsFor,
  LFSR_SEED,
  type FsmProgram,
  type FsmScript,
  type FsmState,
  type Target,
  type Write,
} from '../compiler/fsm.js';

export interface VerilogOutput {
  /** The `fabric_core` module. */
  code: string;
  /** 1-based line numbers in `code` related to each block, for "see the Verilog" highlighting. */
  blockLines: Record<string, number[]>;
}

const lit = (bits: number, value: number) => `${bits}'d${value >>> 0}`;

/** Collects lines and remembers which blocks they belong to. */
class Writer {
  readonly lines: string[] = [];
  readonly blockLines: Record<string, number[]> = {};

  line(text = '', blockId?: string): void {
    this.lines.push(text);
    if (blockId) (this.blockLines[blockId] ??= []).push(this.lines.length);
  }

  section(title: string): void {
    this.line();
    this.line(`  // ${'-'.repeat(74)}`);
    this.line(`  // ${title}`);
    this.line(`  // ${'-'.repeat(74)}`);
  }
}

interface Helper {
  decl: string;
  blockId?: string;
}

class Emitter {
  private readonly w = new Writer();
  private readonly helpers: Helper[] = [];
  private randomCount = 0;
  /** Script whose temps expressions refer to (set while emitting that script). */
  private script = 0;

  constructor(private readonly p: FsmProgram) {}

  // ----------------------------------------------------------------- expressions

  private varIdent(index: number): string {
    return this.p.variables[index]!.ident;
  }

  num(e: NumExpr): string {
    switch (e.k) {
      case 'num':
        return lit(32, e.value);
      case 'var':
        return `${this.varIdent(e.varIndex)}_w`;
      case 'timer':
        return 'timer_ms';
      case 'item': {
        const list = this.p.lists[e.listIndex]!;
        const i = this.num(e.index);
        const word = `${list.ident}[(${i}) - 32'd1]`;
        const value = list.bits === 32 ? word : `{${32 - list.bits}'d0, ${word}}`;
        return `(((${i}) >= 32'd1 && (${i}) <= ${lit(32, list.length)}) ? ${value} : 32'd0)`;
      }
      case 'temp':
        return `s${this.script}_t${e.index}`;
      case 'randConst': {
        const name = `rnd${this.randomCount++}`;
        this.helpers.push(
          { decl: `wire [47:0] ${name}_m = {16'd0, lfsr_w} * 48'd${e.span};`, blockId: e.blockId },
          {
            decl: `wire [31:0] ${name} = ${lit(32, e.lo)} + ${name}_m[47:16];`,
            blockId: e.blockId,
          },
        );
        return name;
      }
      case 'arith': {
        const a = this.num(e.a);
        const b = this.num(e.b);
        switch (e.op) {
          case '+':
          case '-':
          case '*':
          case '&':
          case '|':
          case '^':
            return `(${a} ${e.op} ${b})`;
          case '<<':
          case '>>':
            // Shifting a 32-bit value by 32 or more gives 0, as in the simulator.
            return `((${b}) > 32'd31 ? 32'd0 : (${a} ${e.op} ((${b}) & 32'd31)))`;
          case '/':
          case '%': {
            // Only powers of two reach here (the compiler turns other divisions into
            // multi-tick operations), so dividing is a shift and modulo is a mask.
            const d = e.b.k === 'num' ? e.b.value >>> 0 : 0;
            if (d === 0 || (d & (d - 1)) !== 0)
              throw new Error('internal: division must be by a power of two');
            const shift = Math.log2(d);
            return e.op === '/' ? `(${a} >> ${shift})` : `(${a} & ${lit(32, d - 1)})`;
          }
        }
        break;
      }
      case 'random':
        throw new Error('internal: random must be lowered before emitting Verilog');
    }
    return "32'd0";
  }

  bool(e: BoolExpr): string {
    switch (e.k) {
      case 'bool':
        return e.value ? "1'b1" : "1'b0";
      case 'cmp': {
        const op = e.op === '=' ? '==' : e.op;
        return `(${this.num(e.a)} ${op} ${this.num(e.b)})`;
      }
      case 'and':
        return `(${this.bool(e.a)} && ${this.bool(e.b)})`;
      case 'or':
        return `(${this.bool(e.a)} || ${this.bool(e.b)})`;
      case 'not':
        return `(!${this.bool(e.a)})`;
      case 'button':
        return `btn${e.index}_db`;
      case 'switch':
        return `sw${e.index}_db`;
      case 'ledIs':
        return `led${e.index}`;
    }
  }

  // ----------------------------------------------------------------- module

  private stateLit(script: FsmScript, state: number): string {
    return lit(script.stateBits, state);
  }

  private stateIs(script: FsmScript, state: FsmState): string {
    return `s${script.number}_state == ${this.stateLit(script, state.id)}`;
  }

  /** Verilog right-hand side for a write; `showWires` maps bit-group ids to helper wires. */
  private writeValue(
    write: Write,
    showWires: Map<string, string>,
    script: FsmScript,
    state: FsmState,
  ): string {
    const v = write.value;
    switch (v.k) {
      case 'const':
        return write.target.k === 'var' || write.target.k === 'display'
          ? lit(32, v.value)
          : `1'b${v.value & 1}`;
      case 'num':
        return this.num(v.expr);
      case 'bool':
        return this.bool(v.expr);
      case 'bit': {
        const key = `${script.number}:${state.id}:${v.group}`;
        let wire = showWires.get(key);
        if (!wire) {
          wire = `s${script.number}_show${state.id}`;
          showWires.set(key, wire);
          this.helpers.push({
            decl: `wire [31:0] ${wire} = ${this.num(v.expr)};`,
            blockId: state.blockId,
          });
        }
        return `${wire}[${v.bit}]`;
      }
    }
  }

  emit(): VerilogOutput {
    const p = this.p;
    const w = this.w;

    // Pre-compute every register write so helper wires are known before the body is printed.
    type Pending = {
      target: Target;
      cond: string;
      rhs: string;
      /** Rendered item number (list writes). */
      index?: string;
      comment: string;
      blockId: string;
    };
    const writes: Pending[] = [];
    const showWires = new Map<string, string>();
    const scriptBodies = new Map<number, { text: string; blockId?: string }[]>();

    for (const script of p.scripts) {
      this.script = script.number;
      for (const state of script.states) {
        if (state.kind !== 'act') continue;
        for (const write of state.writes) {
          writes.push({
            target: write.target,
            cond: this.stateIs(script, state),
            rhs: this.writeValue(write, showWires, script, state),
            ...(write.target.k === 'item' ? { index: this.num(write.target.index) } : {}),
            comment: `Script ${script.number}: ${state.label}`,
            blockId: state.blockId,
          });
        }
      }
      scriptBodies.set(script.number, this.scriptBody(script));
    }

    w.line('// ============================================================================');
    w.line('// Generated by Fabric (https://github.com/devnmoor/fabric). Do not edit by hand:');
    w.line('// change the blocks instead and Fabric will write new Verilog.');
    w.line(`// Clock: ${p.clockHz.toLocaleString('en-US')} Hz`);
    w.line('// ============================================================================');
    w.line('`default_nettype none');
    w.line();
    w.line('module fabric_core (');
    w.line('  input  wire        clk,');
    w.line('  input  wire [3:0]  btn,            // buttons, 1 = pressed');
    w.line('  input  wire [3:0]  sw,             // switches, 1 = on');
    w.line('  output wire [7:0]  led,            // LEDs, 1 = on');
    w.line('  output wire [31:0] display_value,  // number on the 4-digit display');
    w.line('  output wire        display_on');
    w.line(');');

    // ---- inputs
    const inputs: [string, string, boolean[]][] = [
      ['btn', 'Button', p.uses.buttons],
      ['sw', 'Switch', p.uses.switches],
    ];
    const cntBits = bitsFor(p.debounceCycles - 1);
    for (const [port, title, used] of inputs) {
      used.forEach((isUsed, i) => {
        if (!isUsed) return;
        const n = `${port}${i}`;
        w.section(`${title} ${i}: synchronizer + 10 ms debouncer`);
        w.line(`  reg ${n}_s1 = 1'b0, ${n}_s2 = 1'b0, ${n}_db = 1'b0, ${n}_prev = 1'b0;`);
        w.line(`  reg [${cntBits - 1}:0] ${n}_cnt = ${lit(cntBits, 0)};`);
        w.line('  always @(posedge clk) begin');
        w.line(`    ${n}_s1 <= ${port}[${i}];`);
        w.line(`    ${n}_s2 <= ${n}_s1;`);
        w.line(`    ${n}_prev <= ${n}_db;`);
        w.line(`    if (${n}_s2 != ${n}_db) begin`);
        w.line(`      if (${n}_cnt == ${lit(cntBits, p.debounceCycles - 1)}) begin`);
        w.line(`        ${n}_db <= ${n}_s2;`);
        w.line(`        ${n}_cnt <= ${lit(cntBits, 0)};`);
        w.line(`      end else ${n}_cnt <= ${n}_cnt + ${lit(cntBits, 1)};`);
        w.line(`    end else ${n}_cnt <= ${lit(cntBits, 0)};`);
        w.line('  end');
        if (port === 'btn')
          w.line(`  wire ${n}_edge = ${n}_db & ~${n}_prev;  // pressed this tick`);
      });
    }

    // ---- random
    if (p.uses.random) {
      w.section('Random numbers: 16-bit linear-feedback shift register (changes every tick)');
      w.line(`  reg [15:0] lfsr = 16'h${LFSR_SEED.toString(16)};`);
      w.line(
        '  always @(posedge clk) lfsr <= {lfsr[14:0], lfsr[15] ^ lfsr[13] ^ lfsr[12] ^ lfsr[10]};',
      );
      w.line("  wire [31:0] lfsr_w = {16'd0, lfsr};");
    }

    // ---- declarations (everything is declared before it is used)
    const preBits = bitsFor(p.cyclesPerMs - 1);
    if (p.uses.timer) {
      w.section(
        `Timer: counts milliseconds (${p.cyclesPerMs.toLocaleString('en-US')} ticks per ms)`,
      );
      w.line(`  reg [${preBits - 1}:0] timer_pre = ${lit(preBits, 0)};`);
      w.line("  reg [31:0] timer_ms = 32'd0;");
    }
    p.variables.forEach((v) => {
      const id = v.ident;
      w.section(`Variable "${safeText(v.name)}" (${v.bits} bits)`);
      w.line(`  reg [${v.bits - 1}:0] ${id} = ${lit(v.bits, 0)};`);
      w.line(`  wire [31:0] ${id}_w = ${v.bits === 32 ? id : `{${32 - v.bits}'d0, ${id}}`};`);
    });
    p.lists.forEach((l) => {
      w.section(`List "${safeText(l.name)}" (${l.length} items × ${l.bits} bits): a memory`);
      w.line(`  reg [${l.bits - 1}:0] ${l.ident} [0:${l.length - 1}];`);
      w.line(`  integer ${l.ident}_i;`);
      w.line(
        `  initial for (${l.ident}_i = 0; ${l.ident}_i < ${l.length}; ${l.ident}_i = ${l.ident}_i + 1) ${l.ident}[${l.ident}_i] = ${lit(l.bits, 0)};`,
      );
    });
    w.section('LEDs and display');
    w.line(`  reg ${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `led${i} = 1'b0`).join(', ')};`);
    w.line('  assign led = {led7, led6, led5, led4, led3, led2, led1, led0};');
    w.line("  reg [31:0] display_value_r = 32'd0;");
    w.line("  reg display_on_r = 1'b0;");
    w.line('  assign display_value = display_value_r;');
    w.line('  assign display_on = display_on_r;');
    if (p.messages.length > 0) {
      w.section('Messages: each is high for one tick after a broadcast');
      p.messages.forEach((name, index) =>
        w.line(`  reg msg${index} = 1'b0;  // "${safeText(name)}"`),
      );
    }
    if (p.scripts.length > 0) {
      w.section('Script state registers (state 0 = idle)');
      for (const script of p.scripts) {
        for (const { text, blockId } of this.scriptDecls(script)) w.line(text, blockId);
      }
    }
    if (this.helpers.length > 0) {
      w.section('Helper wires');
      for (const h of this.helpers) w.line(`  ${h.decl}`, h.blockId);
    }

    // ---- logic
    if (p.uses.timer) {
      const timerResets = writes.filter((x) => x.target.k === 'timerReset');
      w.section('Timer logic');
      w.line('  always @(posedge clk) begin');
      w.line(`    if (timer_pre == ${lit(preBits, p.cyclesPerMs - 1)}) begin`);
      w.line(`      timer_pre <= ${lit(preBits, 0)};`);
      w.line("      timer_ms <= timer_ms + 32'd1;");
      w.line(`    end else timer_pre <= timer_pre + ${lit(preBits, 1)};`);
      for (const r of timerResets) {
        w.line(`    if (${r.cond}) begin  // ${r.comment}`, r.blockId);
        w.line(`      timer_pre <= ${lit(preBits, 0)};`, r.blockId);
        w.line("      timer_ms <= 32'd0;", r.blockId);
        w.line('    end', r.blockId);
      }
      w.line('  end');
    }
    p.variables.forEach((v, index) => {
      const varWrites = writes.filter((x) => x.target.k === 'var' && x.target.index === index);
      if (varWrites.length === 0) return;
      w.section(`Variable "${safeText(v.name)}" logic (later scripts win)`);
      this.registerBlock(varWrites, v.ident);
    });
    p.lists.forEach((l, index) => {
      const listWrites = writes.filter((x) => x.target.k === 'item' && x.target.list === index);
      if (listWrites.length === 0) return;
      w.section(`List "${safeText(l.name)}" writes (items 1..${l.length}; later scripts win)`);
      w.line('  always @(posedge clk) begin');
      for (const x of listWrites)
        w.line(
          `    if (${x.cond} && (${x.index}) >= 32'd1 && (${x.index}) <= ${lit(32, l.length)}) ${l.ident}[(${x.index}) - 32'd1] <= ${x.rhs};  // ${x.comment}`,
          x.blockId,
        );
      w.line('  end');
    });
    const ledWrites = writes.filter((x) => x.target.k === 'led');
    const displayWrites = writes.filter(
      (x) => x.target.k === 'display' || x.target.k === 'displayOn',
    );
    if (ledWrites.length + displayWrites.length > 0) {
      w.section('LED and display logic (later scripts win)');
      for (let i = 0; i < 8; i++) {
        this.registerBlock(
          writes.filter((x) => x.target.k === 'led' && x.target.index === i),
          `led${i}`,
        );
      }
      this.registerBlock(
        writes.filter((x) => x.target.k === 'display'),
        'display_value_r',
      );
      this.registerBlock(
        writes.filter((x) => x.target.k === 'displayOn'),
        'display_on_r',
      );
    }
    p.messages.forEach((name, index) => {
      const senders = writes.filter((x) => x.target.k === 'message' && x.target.index === index);
      w.section(`Message "${safeText(name)}" logic`);
      w.line('  always @(posedge clk) begin');
      w.line(`    msg${index} <= 1'b0;`);
      for (const s of senders)
        w.line(`    if (${s.cond}) msg${index} <= 1'b1;  // ${s.comment}`, s.blockId);
      w.line('  end');
    });
    for (const script of p.scripts) {
      for (const { text, blockId } of scriptBodies.get(script.number)!) w.line(text, blockId);
    }

    w.line();
    w.line('endmodule');
    w.line();
    w.line('`default_nettype wire');
    return { code: w.lines.join('\n'), blockLines: w.blockLines };
  }

  /** Prints the always block for one register that can be written by several scripts. */
  private registerBlock(
    writes: { cond: string; rhs: string; comment: string; blockId: string }[],
    reg: string,
  ): void {
    if (writes.length === 0) return;
    this.w.line('  always @(posedge clk) begin');
    for (const x of writes)
      this.w.line(`    if (${x.cond}) ${reg} <= ${x.rhs};  // ${x.comment}`, x.blockId);
    this.w.line('  end');
  }

  private scriptDecls(script: FsmScript): { text: string; blockId?: string }[] {
    const out: { text: string; blockId?: string }[] = [];
    const sb = script.stateBits;
    const tb = script.timerBits;
    const n = script.number;
    const initial = script.hat.kind === 'flag' ? script.entry : 0;
    out.push({
      text: `  reg [${sb - 1}:0] s${n}_state = ${lit(sb, initial)};  // Script ${n}: ${script.label}`,
      blockId: script.blockId,
    });
    if (tb > 0) out.push({ text: `  reg [${tb - 1}:0] s${n}_timer = ${lit(tb, 0)};` });
    script.counterBits.forEach((bits, i) =>
      out.push({ text: `  reg [${bits - 1}:0] s${n}_count${i} = ${lit(bits, 0)};` }),
    );
    for (let t = 0; t < script.temps; t++) out.push({ text: `  reg [31:0] s${n}_t${t} = 32'd0;` });
    if (script.usesMath) {
      const m = `s${n}_m`;
      out.push(
        {
          text: `  // Script ${n} math unit: multiply/divide one bit per tick (33 ticks per operation).`,
        },
        { text: `  reg [31:0] ${m}a = 32'd0, ${m}b = 32'd0, ${m}q = 32'd0, ${m}lo = 32'd0;` },
        { text: `  reg [32:0] ${m}r = 33'd0;` },
        { text: `  reg [5:0] ${m}cnt = 6'd0;` },
        { text: `  wire [31:0] ${m}_mul = ${m}q + (${m}a[0] ? ${m}b : 32'd0);` },
        { text: `  wire [32:0] ${m}_sh = {${m}r[31:0], ${m}a[31]};` },
        { text: `  wire ${m}_ge = ${m}_sh >= {1'b0, ${m}b};` },
        { text: `  wire [32:0] ${m}_rem = ${m}_ge ? ${m}_sh - {1'b0, ${m}b} : ${m}_sh;` },
        { text: `  wire [31:0] ${m}_quo = {${m}q[30:0], ${m}_ge};` },
      );
    }
    return out;
  }

  private scriptBody(script: FsmScript): { text: string; blockId?: string }[] {
    this.script = script.number;
    const out: { text: string; blockId?: string }[] = [];
    const L = (text: string, blockId?: string) => out.push({ text, blockId });
    const sb = script.stateBits;
    const st = `s${script.number}_state`;
    const tm = `s${script.number}_timer`;
    const tb = script.timerBits;

    L('');
    L(`  // ${'='.repeat(74)}`);
    L(`  // Script ${script.number}: ${script.label}`, script.blockId);
    L(`  // ${script.states.length} state(s); state 0 = idle.`);
    L(`  // ${'='.repeat(74)}`);
    L('  always @(posedge clk) begin');
    L(`    case (${st})`);
    for (const s of script.states) {
      const id = this.stateLit(script, s.id);
      const go = (to: number) => `${st} <= ${this.stateLit(script, to)};`;
      const b = s.blockId;
      switch (s.kind) {
        case 'act':
        case 'goto':
          L(`      ${id}: ${go(s.next)}  // ${s.label}`, b);
          break;
        case 'wait':
          L(`      ${id}: begin  // ${s.label} (${s.cycles.toLocaleString('en-US')} ticks)`, b);
          L(`        if (${tm} == ${lit(tb, s.cycles - 1)}) begin`, b);
          L(`          ${tm} <= ${lit(tb, 0)};`, b);
          L(`          ${go(s.next)}`, b);
          L(`        end else ${tm} <= ${tm} + ${lit(tb, 1)};`, b);
          L('      end', b);
          break;
        case 'waitUntil':
          L(`      ${id}: if (${this.bool(s.cond)}) ${go(s.next)}  // ${s.label}`, b);
          break;
        case 'branch':
          L(
            `      ${id}: if (${this.bool(s.cond)}) ${go(s.then)} else ${go(s.else)}  // ${s.label}`,
            b,
          );
          break;
        case 'repeatInit': {
          const c = `s${script.number}_count${s.counter}`;
          L(`      ${id}: begin  // ${s.label}: load the counter`, b);
          L(`        ${c} <= ${this.num(s.times)};`, b);
          L(`        ${go(s.next)}`, b);
          L('      end', b);
          break;
        }
        case 'seq': {
          const m = `s${script.number}_m`;
          const t = `s${script.number}_t${s.temp}`;
          let load: string[];
          if (s.op === 'rand') {
            const a = this.num(s.a);
            const bb = this.num(s.b);
            load = [
              `${m}a <= lfsr_w;`,
              `${m}b <= ((${a}) <= (${bb}) ? (${bb}) - (${a}) : (${a}) - (${bb})) + 32'd1;`,
              `${m}lo <= ((${a}) <= (${bb})) ? (${a}) : (${bb});`,
            ];
          } else {
            load = [`${m}a <= ${this.num(s.a)};`, `${m}b <= ${this.num(s.b)};`];
          }
          const step =
            s.op === '*'
              ? [
                  `${m}a <= {1'b0, ${m}a[31:1]};`,
                  `${m}b <= {${m}b[30:0], 1'b0};`,
                  `${m}q <= ${m}_mul;`,
                ]
              : [`${m}a <= {${m}a[30:0], 1'b0};`, `${m}r <= ${m}_rem;`, `${m}q <= ${m}_quo;`];
          const result = {
            '*': `${m}_mul`,
            '/': `(${m}b == 32'd0) ? 32'd0 : ${m}_quo`,
            '%': `(${m}b == 32'd0) ? 32'd0 : ${m}_rem[31:0]`,
            rand: `(${m}b == 32'd0) ? ${m}lo : ${m}lo + ${m}_rem[31:0]`,
          }[s.op];
          L(`      ${id}: begin  // ${s.label} (33 ticks)`, b);
          L(`        if (${m}cnt == 6'd0) begin`, b);
          for (const line of load) L(`          ${line}`, b);
          L(`          ${m}q <= 32'd0;`, b);
          L(`          ${m}r <= 33'd0;`, b);
          L(`          ${m}cnt <= 6'd1;`, b);
          L('        end else begin', b);
          for (const line of step) L(`          ${line}`, b);
          L(`          if (${m}cnt == 6'd32) begin`, b);
          L(`            ${t} <= ${result};`, b);
          L(`            ${m}cnt <= 6'd0;`, b);
          L(`            ${go(s.next)}`, b);
          L(`          end else ${m}cnt <= ${m}cnt + 6'd1;`, b);
          L('        end', b);
          L('      end', b);
          break;
        }
        case 'repeatHead': {
          const bits = script.counterBits[s.counter]!;
          const c = `s${script.number}_count${s.counter}`;
          L(`      ${id}: begin  // ${s.label}: count down`, b);
          L(`        if (${c} == ${lit(bits, 0)}) ${go(s.exit)}`, b);
          L(`        else begin ${c} <= ${c} - ${lit(bits, 1)}; ${go(s.body)} end`, b);
          L('      end', b);
          break;
        }
      }
    }
    L('      default: ;');
    L('    endcase');

    const restart: string[] = [`${st} <= ${this.stateLit(script, script.entry)};`];
    if (tb > 0) restart.push(`${tm} <= ${lit(tb, 0)};`);
    if (script.usesMath) restart.push(`s${script.number}_mcnt <= 6'd0;`);
    script.counterBits.forEach((bits, i) =>
      restart.push(`s${script.number}_count${i} <= ${lit(bits, 0)};`),
    );
    if (script.entry !== 0) {
      if (script.hat.kind === 'button') {
        L(
          `    // Start when button ${script.hat.index} is pressed (only if idle).`,
          script.blockId,
        );
        L(`    if (${st} == ${lit(sb, 0)} && btn${script.hat.index}_edge) begin`, script.blockId);
        for (const r of restart) L(`      ${r}`, script.blockId);
        L('    end', script.blockId);
      } else if (script.hat.kind === 'receive') {
        L(`    // (Re)start when the message is broadcast.`, script.blockId);
        L(`    if (msg${script.messageIndex}) begin`, script.blockId);
        for (const r of restart) L(`      ${r}`, script.blockId);
        L('    end', script.blockId);
      }
    }
    L('  end');
    return out;
  }
}

/** Generates the `fabric_core` Verilog module for a compiled program. */
export function emitVerilog(program: FsmProgram): VerilogOutput {
  return new Emitter(program).emit();
}
