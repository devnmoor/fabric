import type { FabricProject } from '../project.js';
import type { Program } from './ast.js';
import { DiagnosticBag, type Diagnostic } from './diagnostics.js';
import type { FsmProgram } from './fsm.js';
import { lowerProgram } from './lower.js';
import { parseProgram } from './parse.js';

/** Clock speed the simulator pretends the chip runs at: one tick per millisecond. */
export const SIM_CLOCK_HZ = 1000;

export interface CompileOptions {
  /** Clock frequency the hardware will run at. Defaults to {@link SIM_CLOCK_HZ}. */
  clockHz?: number;
}

export interface CompileResult {
  /** `null` when there are errors. */
  program: FsmProgram | null;
  ast: Program;
  diagnostics: Diagnostic[];
}

/** Compiles a project into the FSM hardware IR used by the simulator and the Verilog generator. */
export function compileProject(
  project: FabricProject,
  options: CompileOptions = {},
): CompileResult {
  const clockHz = options.clockHz ?? SIM_CLOCK_HZ;
  if (!Number.isFinite(clockHz) || clockHz < 1) throw new RangeError('clockHz must be at least 1');
  const diags = new DiagnosticBag();
  const ast = parseProgram(project, diags);
  const program = lowerProgram(ast, diags, { clockHz });
  return {
    program: diags.hasErrors ? null : program,
    ast,
    diagnostics: dedupe(diags.items),
  };
}

function dedupe(items: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return items.filter((d) => {
    const key = `${d.severity}|${d.code}|${d.blockId ?? ''}|${d.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export type { Diagnostic } from './diagnostics.js';
export type * from './fsm.js';
export type * from './ast.js';
export { bitsFor, LFSR_SEED, SEQ_TICKS } from './fsm.js';
