/**
 * The contract between an HDL top module and Fabric's board: ports are matched by name.
 * A module may use any subset of these, narrower than listed (e.g. `output [3:0] led`).
 */
import type { Diagnostic } from '../compiler/diagnostics.js';
import type { YosysModule } from './netlist.js';

export interface BoardPortSpec {
  name: string;
  direction: 'input' | 'output';
  width: number;
  description: string;
}

export const BOARD_PORTS: BoardPortSpec[] = [
  { name: 'clk', direction: 'input', width: 1, description: 'the board clock' },
  { name: 'btn', direction: 'input', width: 4, description: 'buttons, 1 = pressed' },
  { name: 'sw', direction: 'input', width: 4, description: 'switches, 1 = on' },
  { name: 'led', direction: 'output', width: 8, description: 'LEDs, 1 = on' },
  {
    name: 'display_value',
    direction: 'output',
    width: 32,
    description: 'number on the 4-digit display',
  },
  { name: 'display_on', direction: 'output', width: 1, description: 'display on/off' },
];

/** Name of the parameter Fabric sets to the clock frequency (1000 in the simulator). */
export const CLOCK_PARAM = 'CLK_HZ';
/** The simulator runs one clock tick per millisecond, like the block simulator. */
export const SIM_CLOCK_HZ = 1000;

export interface TopPort {
  name: string;
  direction: 'input' | 'output';
  width: number;
}

/** Checks an HDL top module's ports against the board contract. */
export function checkTopPorts(module: YosysModule): {
  ports: TopPort[];
  diagnostics: Diagnostic[];
} {
  const diagnostics: Diagnostic[] = [];
  const ports: TopPort[] = [];
  for (const [name, port] of Object.entries(module.ports)) {
    const spec = BOARD_PORTS.find((p) => p.name === name);
    if (!spec) {
      diagnostics.push({
        severity: 'error',
        code: 'unknown-port',
        message: `Port "${name}" isn't on the board. Top modules can use: ${BOARD_PORTS.map(
          (p) => p.name,
        ).join(', ')}.`,
      });
      continue;
    }
    if (port.direction !== spec.direction) {
      diagnostics.push({
        severity: 'error',
        code: 'port-direction',
        message: `Port "${name}" must be an ${spec.direction} (${spec.description}).`,
      });
      continue;
    }
    if (port.bits.length > spec.width) {
      diagnostics.push({
        severity: 'error',
        code: 'port-width',
        message: `Port "${name}" can be at most ${spec.width} bit${spec.width > 1 ? 's' : ''} wide.`,
      });
      continue;
    }
    ports.push({ name, direction: spec.direction, width: port.bits.length });
  }
  return { ports, diagnostics };
}

/** Module names declared in HDL sources, found without elaborating (comments are ignored). */
export function findModules(
  files: { name: string; content: string }[],
): { name: string; file: string; line: number }[] {
  const found: { name: string; file: string; line: number }[] = [];
  for (const file of files) {
    const text = stripComments(file.content);
    const re = /\b(?:module|macromodule)\s+(?:automatic\s+|static\s+)?([A-Za-z_][A-Za-z0-9_$]*)/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const line = text.slice(0, m.index).split('\n').length;
      found.push({ name: m[1]!, file: file.name, line });
    }
  }
  return found;
}

/** Replaces comments with spaces (keeping line numbers). */
export function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (c) => ' '.repeat(c.length));
}

/** Whether `module` declares a parameter called CLK_HZ (checked in the source text). */
export function declaresClockParam(
  files: { name: string; content: string }[],
  module: string,
): boolean {
  for (const file of files) {
    const text = stripComments(file.content);
    const start = new RegExp(`\\bmodule\\s+${module}\\b`).exec(text);
    if (!start) continue;
    const end = text.indexOf('endmodule', start.index);
    const body = text.slice(start.index, end < 0 ? undefined : end);
    return new RegExp(`\\bparameter\\b[^;,)]*\\b${CLOCK_PARAM}\\b`).test(body);
  }
  return false;
}
