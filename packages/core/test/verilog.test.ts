/**
 * Cross-checks the generated Verilog against the JavaScript simulator.
 *
 * Each sample program is compiled once. The Verilog is simulated with Icarus Verilog
 * (iverilog) using a testbench that applies the same input changes, and the LEDs,
 * display and variables must match the simulator on every single clock tick.
 * Skipped when iverilog is not installed.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compiler/index.js';
import type { FsmProgram } from '../src/compiler/fsm.js';
import { Simulator } from '../src/sim/simulator.js';
import { emitVerilog } from '../src/verilog/emit.js';
import { samplePrograms, type SampleProgram } from './programs.js';

function hasIverilog(): boolean {
  try {
    execFileSync('iverilog', ['-V'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function inputsAt(sample: SampleProgram, tick: number): { buttons: number; switches: number } {
  let buttons = 0;
  let switches = 0;
  for (const s of sample.stimulus) {
    if (s.at > tick) break;
    if (s.buttons !== undefined) buttons = s.buttons;
    if (s.switches !== undefined) switches = s.switches;
  }
  return { buttons, switches };
}

function jsTrace(program: FsmProgram, sample: SampleProgram): string[] {
  const sim = new Simulator(program);
  const lines: string[] = [];
  for (let t = 0; t < sample.ticks; t++) {
    const { buttons, switches } = inputsAt(sample, t);
    for (let i = 0; i < 4; i++) {
      sim.setButton(i, ((buttons >> i) & 1) === 1);
      sim.setSwitch(i, ((switches >> i) & 1) === 1);
    }
    sim.tick();
    const vars = program.variables.map((v) => sim.variable(v.name) ?? 0);
    lines.push([t, sim.ledBits, sim.displayValue, sim.displayOn ? 1 : 0, ...vars].join(' '));
  }
  return lines;
}

function testbench(program: FsmProgram, sample: SampleProgram): string {
  const changes = sample.stimulus
    .map((s) => {
      const parts: string[] = [];
      if (s.buttons !== undefined) parts.push(`btn = 4'd${s.buttons};`);
      if (s.switches !== undefined) parts.push(`sw = 4'd${s.switches};`);
      return `      if (t == ${s.at}) begin ${parts.join(' ')} end`;
    })
    .join('\n');
  const varFormat = program.variables.map(() => ' %0d').join('');
  const varArgs = program.variables.map((v) => `, dut.${v.ident}`).join('');
  return `
\`timescale 1ns/1ns
module tb;
  reg clk = 1'b0;
  reg [3:0] btn = 4'd0;
  reg [3:0] sw = 4'd0;
  wire [7:0] led;
  wire [31:0] display_value;
  wire display_on;
  fabric_core dut(.clk(clk), .btn(btn), .sw(sw), .led(led), .display_value(display_value), .display_on(display_on));
  integer t;
  initial begin
    for (t = 0; t < ${sample.ticks}; t = t + 1) begin
${changes}
      #1 clk = 1'b1;
      #1 clk = 1'b0;
      $display("%0d %0d %0d %0d${varFormat}", t, led, display_value, display_on${varArgs});
    end
    $finish;
  end
endmodule
`;
}

describe.skipIf(!hasIverilog())('generated Verilog matches the simulator', () => {
  for (const sample of samplePrograms()) {
    it(sample.name, () => {
      const result = compileProject(sample.project);
      expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const program = result.program!;
      const dir = mkdtempSync(join(tmpdir(), 'fabric-verilog-'));
      try {
        writeFileSync(join(dir, 'core.v'), emitVerilog(program).code);
        writeFileSync(join(dir, 'tb.v'), testbench(program, sample));
        execFileSync(
          'iverilog',
          ['-g2005', '-Wall', '-o', join(dir, 'sim.vvp'), join(dir, 'core.v'), join(dir, 'tb.v')],
          {
            stdio: 'pipe',
          },
        );
        const out = execFileSync('vvp', ['-n', join(dir, 'sim.vvp')], { encoding: 'utf8' });
        const hw = out
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => /^\d/.test(l));
        const js = jsTrace(program, sample);
        expect(hw.length).toBe(sample.ticks);
        for (let t = 0; t < sample.ticks; t++) {
          if (hw[t] !== js[t]) {
            throw new Error(`Mismatch at tick ${t}\n  verilog:   ${hw[t]}\n  simulator: ${js[t]}`);
          }
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
