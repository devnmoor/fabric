import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NetlistSimulator, type YosysNetlist } from '@fabric/core';
import { analyzeHdl } from '../src/index.js';

const hasIverilog = (() => {
  try {
    execFileSync('iverilog', ['-V'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

/** Sample designs using the board interface. Registers are initialized so both simulators agree. */
const DESIGNS: Record<string, { file: string; source: string }> = {
  counter: {
    file: 'counter.sv',
    source: `
module main #(parameter int CLK_HZ = 12_000_000) (
  input  logic       clk,
  input  logic [3:0] btn,
  input  logic [3:0] sw,
  output logic [7:0] led,
  output logic [31:0] display_value
);
  logic [15:0] count = 0;
  always_ff @(posedge clk) begin
    if (btn[0]) count <= 0;            // sync reset
    else if (sw[0]) count <= count + 16'(sw[3:1]) + 1;
  end
  assign led = count[7:0] ^ {4'b0, btn};
  assign display_value = {16'd0, count} * 3;
endmodule`,
  },
  fsm: {
    file: 'traffic.sv',
    source: `
module main (
  input  logic       clk,
  input  logic [3:0] btn,
  output logic [7:0] led
);
  typedef enum logic [1:0] {RED, GREEN, YELLOW} state_t;
  state_t state = RED, next;
  logic [3:0] timer = 0;
  always_ff @(posedge clk) begin
    state <= next;
    timer <= (state != next) ? 4'd0 : timer + 4'd1;
  end
  always_comb begin
    next = state;
    unique case (state)
      RED:    if (btn[0] || timer == 4'd9) next = GREEN;
      GREEN:  if (timer == 4'd5) next = YELLOW;
      YELLOW: if (timer == 4'd2) next = RED;
      default: next = RED;
    endcase
  end
  always_comb begin
    led = 8'b0;
    case (state)
      RED: led[0] = 1'b1;
      GREEN: led[2] = 1'b1;
      YELLOW: led[1] = 1'b1;
      default: led = 8'hff;
    endcase
    led[7:4] = timer;
  end
endmodule`,
  },
  memory: {
    file: 'ram.v',
    source: `
module main (
  input  wire       clk,
  input  wire [3:0] btn,
  input  wire [3:0] sw,
  output reg  [7:0] led,
  output wire [31:0] display_value
);
  reg [7:0] mem [0:15];
  reg [7:0] sum = 0;
  integer i;
  initial for (i = 0; i < 16; i = i + 1) mem[i] = i * 3;
  always @(posedge clk) begin
    if (btn[3]) mem[sw] <= sum ^ {btn, sw};
    led <= mem[sw ^ 4'h5];              // synchronous read
    sum <= sum + mem[btn];              // asynchronous read
  end
  initial led = 0;
  assign display_value = {24'd0, sum};
endmodule`,
  },
  arithmetic: {
    file: 'alu.sv',
    source: `
module main (
  input  logic       clk,
  input  logic [3:0] btn,
  input  logic [3:0] sw,
  output logic [7:0] led,
  output logic [31:0] display_value
);
  logic signed [7:0] acc = 8'sd5;
  logic [7:0] q, r;
  always_ff @(posedge clk) begin
    case (btn[1:0])
      2'd0: acc <= acc - $signed({4'b0, sw});
      2'd1: acc <= acc >>> 1;
      2'd2: acc <= acc <<< sw[1:0];
      2'd3: acc <= -acc;
    endcase
  end
  always_comb begin
    q = (sw != 0) ? 8'(acc) / {4'b0, sw} : 8'd0;
    r = (sw != 0) ? 8'(acc) % {4'b0, sw} : 8'd0;
  end
  assign led = {acc < 0, acc > -8'sd3, q[2:0], r[2:0]};
  assign display_value = {q, r, 8'(acc), 8'({acc[3:0], acc[7:4]} | (8'd1 << sw[2:0]))};
endmodule`,
  },
  asyncReset: {
    file: 'areset.v',
    source: `
module main (input clk, input [3:0] btn, output [7:0] led);
  reg [7:0] r = 0;
  wire rst = btn[2];
  always @(posedge clk or posedge rst)
    if (rst) r <= 8'h3c;
    else r <= {r[6:0], r[7] ^ btn[0]};
  assign led = r;
endmodule`,
  },
  hierarchy: {
    file: 'top.sv',
    source: `
module debounce #(parameter int N = 3) (input logic clk, input logic in, output logic out);
  logic [N-1:0] hist = '0;
  always_ff @(posedge clk) hist <= {hist[N-2:0], in};
  assign out = &hist;
endmodule
module main (input logic clk, input logic [3:0] btn, output logic [7:0] led);
  logic [3:0] clean;
  for (genvar i = 0; i < 4; i++) begin : g
    debounce #(.N(i + 2)) d (.clk, .in(btn[i]), .out(clean[i]));
  end
  logic [3:0] seen = 0;
  always_ff @(posedge clk) seen <= seen | clean;
  assign led = {seen, clean};
endmodule`,
  },
};

async function netlistOf(name: string, params?: Record<string, number>) {
  const d = DESIGNS[name]!;
  const res = await analyzeHdl({ files: { [d.file]: d.source }, top: 'main', params });
  if (!res.ok) throw new Error(`${res.error}\n${res.log}`);
  return (res.netlist as YosysNetlist).modules.main!;
}

/** Deterministic pseudo-random stimulus. */
function stimulus(steps: number, seed: number) {
  let x = seed;
  const next = () => {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    return x >> 16;
  };
  return Array.from({ length: steps }, () => ({ btn: next() & 15, sw: next() & 15 }));
}

function iverilogTrace(
  name: string,
  inputs: { btn: number; sw: number }[],
  ports: string[],
): string[] {
  const d = DESIGNS[name]!;
  const dir = mkdtempSync(join(tmpdir(), 'fabric-hdl-'));
  writeFileSync(join(dir, d.file), d.source);
  const has = (p: string) => ports.includes(p);
  const tb = [
    '`timescale 1ns/1ns',
    'module tb;',
    '  reg clk = 0; reg [3:0] btn = 0; reg [3:0] sw = 0;',
    '  wire [7:0] led; wire [31:0] display_value;',
    `  main dut(.clk(clk)${has('btn') ? ', .btn(btn)' : ''}${has('sw') ? ', .sw(sw)' : ''}, .led(led)${
      has('display_value') ? ', .display_value(display_value)' : ''
    });`,
    '  initial begin',
    ...inputs.map(
      (s) =>
        `    btn = 4'd${s.btn}; sw = 4'd${s.sw}; #1 clk = 1; #1 $display("%b %b", led, display_value); clk = 0; #1;`,
    ),
    '    $finish;',
    '  end',
    'endmodule',
  ].join('\n');
  writeFileSync(join(dir, 'tb.sv'), tb);
  execFileSync('iverilog', [
    '-g2012',
    '-o',
    join(dir, 'sim'),
    join(dir, 'tb.sv'),
    join(dir, d.file),
  ]);
  return execFileSync('vvp', ['-n', join(dir, 'sim')], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter((l) => /^[01xz]+ [01xz]+$/.test(l));
}

function bitsOf(sim: NetlistSimulator, name: string, width: number): string {
  const s = sim.signal(name);
  if (!s) return 'z'.repeat(width);
  const bits = sim.readBits(s);
  let out = '';
  for (let i = width - 1; i >= 0; i--)
    out += i >= bits.length ? '0' : bits[i] === 2 ? 'x' : String(bits[i]);
  return out;
}

/** iverilog's x/z bits match anything; everything else must be identical. */
function matches(expected: string, actual: string): boolean {
  return [...expected].every((c, i) => c === 'x' || c === 'z' || c === actual[i]);
}

describe('HDL analysis', () => {
  it('elaborates SystemVerilog with enums, parameters and memories', async () => {
    const m = await netlistOf('fsm');
    expect(Object.keys(m.ports).sort()).toEqual(['btn', 'clk', 'led']);
    const sim = new NetlistSimulator(m);
    const state = sim.signal('state')!;
    expect(state.kind).toBe('reg');
    expect([...state.enumLabels.values()]).toEqual(['RED', 'GREEN', 'YELLOW']);
  });

  it('reports syntax errors with file and line', async () => {
    const res = await analyzeHdl({
      files: { 'bad.sv': 'module main(input logic clk);\n  logic x\n  assign x = 1;\nendmodule\n' },
      top: 'main',
    });
    expect(res.ok).toBe(false);
    expect(res.messages.find((m) => m.severity === 'error')).toMatchObject({
      file: 'bad.sv',
      line: 3,
    });
  });

  it('reports a missing top module and unknown modules', async () => {
    const res = await analyzeHdl({
      files: { 'a.sv': 'module main(input logic clk); missing u(); endmodule' },
      top: 'main',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/missing/);
    const noTop = await analyzeHdl({ files: { 'a.sv': 'module other; endmodule' }, top: 'main' });
    expect(noTop.ok).toBe(false);
  });

  it('refuses unsafe names before running Yosys', async () => {
    const res = await analyzeHdl({ files: { 'a.sv': '' }, top: 'main; shell rm' });
    expect(res.ok).toBe(false);
    const file = await analyzeHdl({ files: { 'a b.sv': '' }, top: 'main' });
    expect(file.ok).toBe(false);
  });

  it('sets the CLK_HZ parameter', async () => {
    const m = await netlistOf('counter', { CLK_HZ: 1000 });
    expect(m.parameter_default_values?.CLK_HZ).toBe('00000000000000000000001111101000');
  });
});

describe('netlist simulator', () => {
  it('explains latches, extra clocks and combinational loops', async () => {
    const cases: [string, RegExp][] = [
      [
        "module main(input logic clk, input logic [3:0] btn, output logic [7:0] led);\n  always_comb if (btn[0]) led = 8'h1;\nendmodule",
        /latch/,
      ],
      [
        'module main(input logic clk, input logic [3:0] btn, output logic [7:0] led);\n  logic slow = 0; logic [7:0] c = 0;\n  always_ff @(posedge clk) slow <= ~slow;\n  always_ff @(posedge slow) c <= c + 1;\n  assign led = c;\nendmodule',
        /clocked by the top-level "clk"/,
      ],
      [
        "module main(input logic clk, input logic [3:0] btn, output logic [7:0] led);\n  logic [7:0] a, b;\n  assign a = b + {4'b0, btn};\n  assign b = a ^ 8'h1;\n  assign led = a;\nendmodule",
        /loop/,
      ],
    ];
    for (const [source, pattern] of cases) {
      const res = await analyzeHdl({ files: { 'x.sv': source }, top: 'main' });
      if (!res.ok) {
        // Yosys itself may already reject some of these; that's fine as long as it says why.
        expect(res.error.length).toBeGreaterThan(0);
        continue;
      }
      expect(() => new NetlistSimulator((res.netlist as YosysNetlist).modules.main!)).toThrow(
        pattern,
      );
    }
  });

  it('snapshots, restores and resets', async () => {
    const sim = new NetlistSimulator(await netlistOf('counter'));
    sim.setInput('sw', 1);
    sim.run(10);
    expect(sim.get('count')).toBe(10n);
    const snap = sim.snapshot();
    sim.run(5);
    expect(sim.get('count')).toBe(15n);
    sim.restore(snap);
    expect(sim.get('count')).toBe(10n);
    expect(sim.ticks).toBe(10);
    sim.reset();
    expect(sim.get('count')).toBe(0n);
  });

  describe.skipIf(!hasIverilog)('matches Icarus Verilog cycle by cycle', () => {
    for (const name of Object.keys(DESIGNS)) {
      it(name, async () => {
        const module = await netlistOf(name);
        const ports = Object.keys(module.ports);
        const inputs = stimulus(300, name.length * 7919);
        const expected = iverilogTrace(name, inputs, ports);
        expect(expected).toHaveLength(inputs.length);
        const sim = new NetlistSimulator(module);
        inputs.forEach((step, i) => {
          if (ports.includes('btn')) sim.setInput('btn', step.btn);
          if (ports.includes('sw')) sim.setInput('sw', step.sw);
          sim.tick();
          const actual = `${bitsOf(sim, 'led', 8)} ${ports.includes('display_value') ? bitsOf(sim, 'display_value', 32) : 'z'.repeat(32)}`;
          if (!matches(expected[i]!, actual))
            throw new Error(`cycle ${i}: iverilog ${expected[i]} but Fabric ${actual}`);
        });
      });
    }
  });
});

describe('tool crashes', async () => {
  const { run, ToolError } = await import('../src/build.js');
  it('tells a crash (with its reason) from a normal error exit', async () => {
    const log: string[] = [];
    const crash = run(
      'yosys',
      () => {
        // What a WebAssembly trap looks like.
        throw Object.assign(new Error('unreachable'), { name: 'RuntimeError' });
      },
      [],
      {},
      log,
    );
    await expect(crash).rejects.toBeInstanceOf(ToolError);
    await expect(crash).rejects.toMatchObject({
      crashed: true,
      message: 'yosys crashed (RuntimeError: unreachable)',
    });
    expect(log.join('\n')).toMatch(/yosys crashed: RuntimeError: unreachable/);

    const exit = run(
      'yosys',
      () => {
        throw Object.assign(new Error('Exited with status 1'), { code: 1 });
      },
      [],
      {},
      [],
    );
    await expect(exit).rejects.toMatchObject({
      crashed: false,
      message: 'yosys failed (exit code 1)',
    });
  });
});
