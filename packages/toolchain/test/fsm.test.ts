import { describe, expect, it } from 'vitest';
import {
  extractFsm,
  fsmCandidates,
  NetlistSimulator,
  observedFsmGraph,
  type YosysNetlist,
} from '@fabric/core';
import { analyzeHdl } from '../src/index.js';

async function simOf(file: string, source: string) {
  const res = await analyzeHdl({ files: { [file]: source }, top: 'main' });
  if (!res.ok) throw new Error(res.error);
  return new NetlistSimulator((res.netlist as YosysNetlist).modules.main!);
}

const label = (g: ReturnType<typeof extractFsm>, from: string, to: string) =>
  g.transitions
    .filter((t) => g.states.find((s) => s.id === t.from)?.label === from)
    .filter((t) => g.states.find((s) => s.id === t.to)?.label === to)
    .map((t) => t.label);

describe('FSM extraction from HDL', () => {
  it('finds states and conditions of an enum FSM (two always blocks)', async () => {
    const sim = await simOf(
      'traffic.sv',
      `
module main (input logic clk, input logic [3:0] btn, output logic [7:0] led);
  typedef enum logic [1:0] {RED, GREEN, YELLOW} state_t;
  state_t state = RED, next;
  logic [3:0] timer = 0;
  always_ff @(posedge clk) begin
    state <= next;
    timer <= (state != next) ? 4'd0 : timer + 4'd1;
  end
  always_comb begin
    next = state;
    case (state)
      RED:    if (btn[0] || timer == 4'd9) next = GREEN;
      GREEN:  if (timer == 4'd5) next = YELLOW;
      YELLOW: if (timer == 4'd2) next = RED;
      default: next = RED;
    endcase
  end
  assign led = {timer, 2'b0, state};
endmodule`,
    );
    expect(fsmCandidates(sim).map((s) => s.name)).toEqual(['state']);
    const g = extractFsm(sim, 'state');
    expect(g.states.map((s) => s.label)).toEqual(['RED', 'GREEN', 'YELLOW']);
    expect(g.initial).toBe('v0');
    expect(label(g, 'RED', 'GREEN')[0]).toMatch(/btn\[0\]/);
    expect(label(g, 'RED', 'GREEN')[0]).toMatch(/timer == 9/);
    expect(label(g, 'GREEN', 'YELLOW')).toEqual(['timer == 5']);
    expect(label(g, 'YELLOW', 'RED')).toEqual(['timer == 2']);
    expect(label(g, 'GREEN', 'GREEN')).toEqual(['timer != 5']);
    // The simulator is left as it was.
    sim.run(3);
    expect(sim.get('timer')).toBe(3n);
  });

  it('handles localparam encodings, one always block and a synchronous reset', async () => {
    const sim = await simOf(
      'lock.v',
      `
module main (input clk, input [3:0] btn, input [3:0] sw, output [7:0] led);
  localparam IDLE = 3'd1, ONE = 3'd2, TWO = 3'd4;
  reg [2:0] state = IDLE;
  always @(posedge clk)
    if (sw[3]) state <= IDLE;
    else case (state)
      IDLE: if (btn[1]) state <= ONE;
      ONE:  if (btn[2]) state <= TWO; else if (btn[1]) state <= IDLE;
      TWO:  state <= IDLE;
      default: state <= IDLE;
    endcase
  assign led = {5'd0, state};
endmodule`,
    );
    const g = extractFsm(sim, 'state');
    expect(g.states.map((s) => s.value)).toEqual([1, 2, 4]);
    expect(g.initial).toBe('v1');
    expect(g.notes.join(' ')).toMatch(/reset/);
    const t = (from: number, to: number) =>
      g.transitions.filter((x) => x.from === `v${from}` && x.to === `v${to}`).map((x) => x.label);
    expect(t(1, 2)).toEqual(['btn[1]']);
    expect(t(2, 4)).toEqual(['btn[2]']);
    expect(t(2, 1)[0]).toMatch(/btn\[1\]/);
    expect(t(4, 1)).toEqual(['']);
  });

  it('notices when a register is a counter, not a state machine', async () => {
    const sim = await simOf(
      'c.sv',
      `module main (input logic clk, output logic [7:0] led);
  logic [7:0] state = 0;
  always_ff @(posedge clk) state <= state + 1;
  assign led = state;
endmodule`,
    );
    const g = extractFsm(sim, 'state');
    expect(g.states.length).toBe(64);
    expect(g.notes[0]).toMatch(/counter/);
  });

  it('builds a graph from observed values', () => {
    const g = observedFsmGraph('mode', [0, 0, 1, 1, 2, 0, 1], new Map([[0, 'OFF']]));
    expect(g.states.map((s) => s.label)).toEqual(['OFF', 'mode = 1', 'mode = 2']);
    expect(g.transitions.find((t) => t.from === 'v0' && t.to === 'v1')?.label).toBe('seen 2×');
  });
});

describe('negate', async () => {
  const { negate } = await import('@fabric/core');
  it('flips simple comparisons and wraps everything else', () => {
    expect(negate('timer == 9')).toBe('timer != 9');
    expect(negate('btn[0]')).toBe('!btn[0]');
    expect(negate('!btn[0]')).toBe('btn[0]');
    expect(negate('btn[0] || (timer == 9)')).toBe('!(btn[0] || (timer == 9))');
    expect(negate('a && b')).toBe('!(a && b)');
  });
});
