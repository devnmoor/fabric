import { describe, expect, it } from 'vitest';
import {
  forever,
  ledOn,
  ProjectBuilder,
  repeat,
  variable,
  wait,
  whenButton,
  whenFlag,
  whenReceive,
  broadcast,
} from '../src/blocks/builder.js';
import { BLOCK, BLOCK_DEFINITIONS, TOOLBOX } from '../src/blocks/definitions.js';
import { boardConstraints, boardTopVerilog, BOARDS } from '../src/boards/index.js';
import { compileProject } from '../src/compiler/index.js';
import { prepareHardware } from '../src/hardware.js';
import { createEmptyProject, parseProject } from '../src/project.js';

const codes = (project: ReturnType<ProjectBuilder['build']>) =>
  compileProject(project).diagnostics.map((d) => d.code);

describe('compiler', () => {
  it('compiles an empty project with a friendly hint', () => {
    const result = compileProject(createEmptyProject());
    expect(result.program).not.toBeNull();
    expect(result.diagnostics.map((d) => d.code)).toEqual(['no-scripts']);
  });

  it('defines every block type it parses and every toolbox block', () => {
    const defined = new Set(BLOCK_DEFINITIONS.map((b) => b.type));
    for (const type of Object.values(BLOCK)) expect(defined.has(type)).toBe(true);
    const toolboxTypes = TOOLBOX.contents.flatMap((c) =>
      'contents' in c
        ? c.contents.filter((b) => b.kind === 'block').map((b) => b.type as string)
        : [],
    );
    for (const type of toolboxTypes) expect(defined.has(type)).toBe(true);
  });

  it('rejects a wait that is not a fixed number', () => {
    const p = new ProjectBuilder();
    const v = p.variable('v');
    p.script(whenFlag(), wait(variable(v)));
    const result = compileProject(p.build());
    expect(result.program).toBeNull();
    expect(result.diagnostics.map((d) => d.code)).toContain('wait-not-constant');
  });

  it('rejects waits longer than the hardware timer can count', () => {
    const p = new ProjectBuilder().script(whenFlag(), wait(1000)).build();
    expect(compileProject(p, { clockHz: 1000 }).program).not.toBeNull();
    const result = compileProject(p, { clockHz: 12_000_000 });
    expect(result.program).toBeNull();
    expect(result.diagnostics[0]?.message).toContain('357 seconds');
  });

  it('warns about blocks outside scripts and unused messages', () => {
    const project = new ProjectBuilder()
      .script(whenFlag(), broadcast('hello'))
      .script(whenReceive('nobody-sends-this'), ledOn(1))
      .build();
    project.workspace.blocks!.blocks!.push({
      type: BLOCK.ledToggle,
      id: 'loose',
      fields: { LED: '1' },
    });
    const found = compileProject(project).diagnostics.map((d) => d.code);
    expect(found).toContain('no-hat');
    expect(found).toContain('message-unused');
    expect(found).toContain('message-never-sent');
  });

  it('reports a variable that was deleted', () => {
    const p = new ProjectBuilder();
    const v = p.variable('gone');
    p.script(whenFlag(), repeat(variable(v), ledOn(0)));
    const project = p.build();
    project.workspace.variables = [];
    expect(codes(project)).toContain('unknown-variable');
  });

  it('skips disabled blocks but keeps the rest of the stack', () => {
    const project = new ProjectBuilder().script(whenFlag(), ledOn(0), ledOn(1)).build();
    const hat = project.workspace.blocks!.blocks![0]!;
    hat.next!.block!.enabled = false;
    const result = compileProject(project);
    expect(result.ast.scripts[0]!.body).toHaveLength(1);
  });

  it('orders scripts top to bottom', () => {
    const project = new ProjectBuilder()
      .script(whenButton(1), ledOn(1))
      .script(whenFlag(), forever(ledOn(0)))
      .build();
    project.workspace.blocks!.blocks![0]!.y = 900;
    const result = compileProject(project);
    expect(result.ast.scripts.map((s) => s.hat.kind)).toEqual(['flag', 'button']);
  });

  it('validates project files', () => {
    expect(() => parseProject({ version: 1 })).toThrow();
    const project = new ProjectBuilder().script(whenFlag()).build();
    expect(parseProject(JSON.parse(JSON.stringify(project)))).toEqual(project);
    expect(() => parseProject({ ...project, variableBits: { x: 3 } })).toThrow();
  });
});

describe('boards', () => {
  it('generates a wrapper and constraints for every board', () => {
    for (const board of Object.values(BOARDS)) {
      const top = boardTopVerilog(board);
      expect(top).toContain('module fabric_board (');
      expect(top).toContain('fabric_core u_design (');
      const constraints = boardConstraints(board);
      expect(constraints.text).toContain(board.clockPin);
      for (const led of board.leds) expect(constraints.text).toContain(` ${led.pin}`);
    }
  });

  it('warns when a project uses I/O the board does not have', () => {
    const project = new ProjectBuilder().script(whenButton(3), ledOn(7)).build();
    const hw = prepareHardware(project, 'icestick');
    expect(hw.files).toBeDefined();
    const messages = hw.diagnostics.map((d) => d.message).join('\n');
    expect(messages).toContain('LED 7');
    expect(messages).toContain('no buttons');
  });
});

describe('FSM graphs of block scripts', async () => {
  const { programFsmGraphs } = await import('../src/fsm-graph.js');
  const { compileProject } = await import('../src/compiler/index.js');
  const { getTutorial } = await import('../src/tutorials/index.js');
  it('has one state per block plus idle, with readable conditions', () => {
    const program = compileProject(getTutorial('blink')!.solution()).program!;
    const [g] = programFsmGraphs(program);
    expect(g!.states[0]!.label).toBe('idle');
    expect(g!.states.length).toBe(program.scripts[0]!.states.length + 1);
    expect(g!.initial).toBe(`s${program.scripts[0]!.entry}`);
    expect(g!.transitions.some((t) => /after 500 ms/.test(t.label))).toBe(true);
    expect(g!.states.slice(1).every((s) => s.blockId)).toBe(true);
  });
});
