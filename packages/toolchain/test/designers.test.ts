import { describe, expect, it } from 'vitest';
import {
  checkDatapathDesign,
  checkFsmDesign,
  createEmptyProject,
  extractFsm,
  generateDatapathModule,
  generatedDesignFiles,
  generateFsmModule,
  NetlistSimulator,
  newDatapathDesign,
  newFsmDesign,
  type YosysNetlist,
} from '@fabric/core';
import { analyzeHdl } from '../src/index.js';

async function simulate(name: string, source: string) {
  const res = await analyzeHdl({ files: { [`${name}.sv`]: source }, top: name });
  if (!res.ok) throw new Error(`${res.error}\n${source}`);
  return new NetlistSimulator((res.netlist as YosysNetlist).modules[name]!);
}

describe('FSM designer', () => {
  it('generates SystemVerilog that behaves like the drawing', async () => {
    const design = {
      ...newFsmDesign('lamp', 'f1'),
      reset: 'btn[3]',
    };
    design.states.push({ id: 's3', name: 'BLINK', x: 0, y: 0, outputs: { led: "8'hff" } });
    design.transitions.push({ id: 't3', from: 's2', to: 's3', condition: 'btn[2]' });
    design.transitions.push({ id: 't4', from: 's3', to: 's1', condition: '' });
    expect(checkFsmDesign(design).filter((p) => p.severity === 'error')).toEqual([]);
    const sim = await simulate('lamp', generateFsmModule(design));
    const step = (btn: number) => {
      sim.setInput('btn', btn);
      sim.tick();
      return Number(sim.get('led'));
    };
    expect(step(0)).toBe(0); // OFF
    expect(step(1)).toBe(1); // → ON
    expect(step(0)).toBe(1);
    expect(step(4)).toBe(0xff); // → BLINK
    expect(step(0)).toBe(0); // always → OFF
    step(1);
    expect(step(8)).toBe(0); // reset → OFF

    // The FSM extracted from the generated code matches the drawing.
    const g = extractFsm(sim, 'state');
    expect(g.states.map((s) => s.label)).toEqual(['OFF', 'ON', 'BLINK']);
    const t = (a: string, b: string) =>
      g.transitions.find(
        (x) =>
          g.states.find((s) => s.id === x.from)?.label === a &&
          g.states.find((s) => s.id === x.to)?.label === b,
      )?.label;
    expect(t('OFF', 'ON')).toBe('btn[0]');
    expect(t('BLINK', 'OFF')).toBe('');
  });

  it('reports bad names', () => {
    const design = newFsmDesign('module', 'f1');
    design.states[1]!.name = 'OFF';
    const errors = checkFsmDesign(design).map((p) => p.message);
    expect(errors.some((m) => /SystemVerilog word/.test(m))).toBe(true);
    expect(errors.some((m) => /Two states/.test(m))).toBe(true);
  });
});

describe('datapath designer', () => {
  it('generates an accumulator that adds the switches while button 0 is held', async () => {
    const design = newDatapathDesign('acc', 'd1');
    expect(checkDatapathDesign(design)).toEqual([]);
    const sim = await simulate('acc', generateDatapathModule(design));
    sim.setInput('sw', 5);
    sim.setInput('btn', 1);
    sim.run(3);
    expect(sim.get('led')).toBe(15n);
    sim.setInput('btn', 0);
    sim.run(3);
    expect(sim.get('led')).toBe(15n);
    expect(sim.signal('total')?.kind).toBe('reg');
  });

  it('warns about unconnected inputs and double-driven ports', () => {
    const design = newDatapathDesign('acc', 'd1');
    design.wires = design.wires.filter((w) => w.id !== 'w1');
    design.wires.push({
      id: 'w9',
      from: { component: 'c1', port: 'y' },
      to: { component: 'c5', port: 'd' },
    });
    const messages = checkDatapathDesign(design).map((p) => p.message);
    expect(messages.some((m) => /sum\.a isn't connected/.test(m))).toBe(true);
    expect(messages.some((m) => /has 2 wires/.test(m))).toBe(true);
  });

  it('adds generated files to the project HDL', () => {
    const project = {
      ...createEmptyProject(),
      fsms: [newFsmDesign('lamp', 'f1')],
      datapaths: [newDatapathDesign('acc', 'd1')],
    };
    expect(generatedDesignFiles(project).map((f) => f.name)).toEqual(['lamp.sv', 'acc.sv']);
  });
});
