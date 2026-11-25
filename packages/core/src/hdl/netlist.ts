/**
 * Types for Yosys's JSON netlist (`write_json`), plus helpers shared by the simulator,
 * the FSM extractor and the datapath diagram.
 *
 * A netlist is bit-level: every port connection is a list of bit ids (integers ≥ 2) or
 * constants ('0', '1', 'x', 'z'). Multi-bit signals are just lists of bits, LSB first.
 */

export type YosysBit = number | '0' | '1' | 'x' | 'z';

export interface YosysPort {
  direction: 'input' | 'output' | 'inout';
  bits: YosysBit[];
  signed?: number;
}

export interface YosysCell {
  hide_name?: number;
  type: string;
  parameters: Record<string, string | number>;
  attributes: Record<string, string | number>;
  port_directions?: Record<string, 'input' | 'output' | 'inout'>;
  connections: Record<string, YosysBit[]>;
}

export interface YosysNetname {
  hide_name?: number;
  bits: YosysBit[];
  attributes: Record<string, string | number>;
  signed?: number;
  offset?: number;
  upto?: number;
}

export interface YosysModule {
  attributes: Record<string, string | number>;
  parameter_default_values?: Record<string, string | number>;
  ports: Record<string, YosysPort>;
  cells: Record<string, YosysCell>;
  netnames: Record<string, YosysNetname>;
}

export interface YosysNetlist {
  creator?: string;
  modules: Record<string, YosysModule>;
}

/** Reads a Yosys parameter (binary string or number) as a non-negative integer. */
export function paramInt(cell: YosysCell, name: string, fallback = 0): number {
  const v = cell.parameters[name];
  if (v === undefined) return fallback;
  if (typeof v === 'number') return v;
  if (/^[01]+$/.test(v)) return parseInt(v, 2);
  return fallback;
}

/** Reads a parameter as a bit string (LSB last, as Yosys writes it), e.g. "1x0". */
export function paramBits(cell: YosysCell, name: string): string {
  const v = cell.parameters[name];
  if (v === undefined) return '';
  if (typeof v === 'number') return v.toString(2);
  return v;
}

/** Parses a Yosys `src` attribute ("main.sv:12.3-14.8") into file and line. */
export function parseSrc(src: unknown): { file: string; line: number; endLine: number } | null {
  if (typeof src !== 'string') return null;
  const first = src.split('|')[0]!;
  const m = /^(.*?):(\d+)(?:\.\d+)?(?:-(\d+)(?:\.\d+)?)?$/.exec(first);
  if (!m) return null;
  const line = Number(m[2]);
  return { file: m[1]!, line, endLine: m[3] ? Number(m[3]) : line };
}

/** Names Yosys made up (`$auto$...`, `$procmux$12`) versus names from the user's code. */
export const isUserName = (name: string) => !name.startsWith('$');

/** Strips Yosys's leading backslash from identifiers in attributes ("\\IDLE" → "IDLE"). */
export const cleanId = (name: string) => name.replace(/^\\/, '');

/** Enum labels Yosys attaches to a wire declared with a SystemVerilog enum type. */
export function enumLabels(net: YosysNetname | undefined): Map<number, string> {
  const labels = new Map<number, string>();
  if (!net) return labels;
  for (const [key, value] of Object.entries(net.attributes)) {
    const m = /^enum_value_([01]+)$/.exec(key);
    if (m && typeof value === 'string') labels.set(parseInt(m[1]!, 2), cleanId(value));
  }
  return labels;
}
