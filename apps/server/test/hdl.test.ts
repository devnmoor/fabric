import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEmptyProject } from '@fabric/core';
import { Client, createTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

const BLINK = `module main #(parameter int CLK_HZ = 12_000_000) (
  input  logic       clk,
  input  logic [1:0] btn,
  output logic [3:0] led
);
  logic [31:0] count = 0;
  always_ff @(posedge clk)
    count <= (count == CLK_HZ / 2 - 1) ? 0 : count + 1;
  logic on = 0;
  always_ff @(posedge clk) if (count == 0) on <= ~on;
  assign led = {2'b0, btn[0], on};
endmodule
`;

describe('HDL analysis API', () => {
  it('returns a netlist with the simulator clock parameter applied, signed out', async () => {
    const c = new Client(t.app);
    const res = await c.post('/api/hdl/analyze', {
      files: [{ name: 'main.sv', content: BLINK }],
      top: 'main',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    const main = body.netlist.modules.main;
    expect(Object.keys(main.ports).sort()).toEqual(['btn', 'clk', 'led']);
    expect(parseInt(main.parameter_default_values.CLK_HZ, 2)).toBe(1000);
  });

  it('reports HDL errors with file and line', async () => {
    const c = new Client(t.app);
    const res = await c.post('/api/hdl/analyze', {
      files: [{ name: 'main.sv', content: 'module main(input logic clk);\n  wire x\nendmodule\n' }],
      top: 'main',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: false });
    expect(res.json().messages[0]).toMatchObject({ severity: 'error', file: 'main.sv' });
  });

  it('validates file names and module names', async () => {
    const c = new Client(t.app);
    const bad = await c.post('/api/hdl/analyze', {
      files: [{ name: '../etc.sv', content: '' }],
      top: 'main',
    });
    expect(bad.statusCode).toBe(400);
    const reserved = await c.post('/api/hdl/analyze', {
      files: [{ name: 'fabric_board.v', content: '' }],
      top: 'main',
    });
    expect(reserved.statusCode).toBe(400);
    const top = await c.post('/api/hdl/analyze', {
      files: [{ name: 'a.sv', content: '' }],
      top: 'main; tee -o /x',
    });
    expect(top.statusCode).toBe(400);
  });
});

describe('HDL hardware builds', () => {
  it('wraps the HDL top module for the board', async () => {
    const c = new Client(t.app);
    await c.signup('maker');
    const project = {
      ...createEmptyProject('icebreaker'),
      top: { kind: 'hdl', module: 'main' },
      files: [{ name: 'main.sv', content: BLINK }],
    };
    const res = await c.post('/api/build', { project });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    const input = t.pool.calls[0]!;
    expect(Object.keys(input.verilog).sort()).toEqual(['fabric_board.v', 'main.sv']);
    const wrapper = input.verilog['fabric_board.v']!;
    expect(wrapper).toContain('main #(.CLK_HZ(12000000)) u_design (');
    expect(wrapper).toContain('.btn(btn[1:0])');
    expect(wrapper).toContain('.led(led[3:0])');
    expect(wrapper).toContain('assign led[7:4] = 0;');
  });

  it('explains ports the board does not have and HDL errors', async () => {
    const c = new Client(t.app);
    await c.signup('maker');
    const project = (content: string) => ({
      ...createEmptyProject(),
      top: { kind: 'hdl', module: 'main' },
      files: [{ name: 'main.sv', content }],
    });
    const badPort = await c.post('/api/build', {
      project: project('module main(input logic clk, output logic [3:0] leds); endmodule'),
    });
    expect(badPort.statusCode).toBe(422);
    expect(badPort.json().diagnostics[0].message).toMatch(/"leds" isn't on the board/);
    const syntax = await c.post('/api/build', { project: project('module main(;') });
    expect(syntax.statusCode).toBe(422);
    expect(syntax.json().diagnostics[0]).toMatchObject({ severity: 'error', file: 'main.sv' });
  });
});
