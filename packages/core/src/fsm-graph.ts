/**
 * State-transition graphs for the FSM diagram, generated from:
 *  - block scripts (each script is an FSM: one state per block), and
 *  - HDL designs (extracted from the netlist by partial evaluation, see `hdl/fsm-extract.ts`).
 */
import { describeBool, describeNum } from './compiler/describe.js';
import type { Variable } from './compiler/ast.js';
import type { FsmProgram, FsmScript } from './compiler/fsm.js';

export interface FsmGraphState {
  id: string;
  label: string;
  /** Longer description (shown on hover). */
  detail?: string;
  /** Block this state belongs to (block programs). */
  blockId?: string;
  /** State register value (HDL). */
  value?: number;
  /** Source location (HDL). */
  src?: { file: string; line: number } | null;
  /** Never reached from the initial state. */
  unreachable?: boolean;
}

export interface FsmGraphTransition {
  id: string;
  from: string;
  to: string;
  /** Condition, in readable form; empty when the transition always happens. */
  label: string;
}

export interface FsmGraph {
  id: string;
  title: string;
  states: FsmGraphState[];
  transitions: FsmGraphTransition[];
  /** State entered at power-on / reset. */
  initial: string | null;
  notes: string[];
}

/** State id used for a block script's idle state (state number 0). */
export const IDLE = 's0';

function hatText(script: FsmScript, program: FsmProgram): string {
  const hat = script.hat;
  switch (hat.kind) {
    case 'flag':
      return 'when ⚑ clicked (power-on)';
    case 'button':
      return `when button ${hat.index} pressed`;
    case 'receive':
      return `when I receive ${program.messages[script.messageIndex] ?? hat.message}`;
  }
}

/** The state-transition graph of one block script, one state per block. */
export function scriptFsmGraph(program: FsmProgram, script: FsmScript): FsmGraph {
  const vars: Variable[] = program.variables.map((v, i) => ({
    id: String(i),
    name: v.name,
    bits: v.bits,
  }));
  const states: FsmGraphState[] = [
    { id: IDLE, label: 'idle', detail: `Waiting: ${hatText(script, program)}`, value: 0 },
  ];
  const transitions: FsmGraphTransition[] = [];
  const add = (from: number, to: number, label: string) =>
    transitions.push({ id: `t${transitions.length}`, from: `s${from}`, to: `s${to}`, label });
  const secs = (cycles: number) => {
    const s = cycles / program.clockHz;
    return s >= 1 ? `${+s.toFixed(3)} s` : `${+(s * 1000).toFixed(3)} ms`;
  };

  for (const st of script.states) {
    states.push({
      id: `s${st.id}`,
      label: `${st.id}. ${st.label}`,
      detail: `State ${st.id} (${st.kind})`,
      blockId: st.blockId,
      value: st.id,
    });
    switch (st.kind) {
      case 'act':
      case 'goto':
      case 'repeatInit':
        add(st.id, st.next, st.next === 0 ? 'script ends' : '');
        break;
      case 'wait':
        add(st.id, st.id, `counting (${st.cycles} ticks)`);
        add(st.id, st.next, `after ${secs(st.cycles)}`);
        break;
      case 'waitUntil': {
        const c = describeBool(st.cond, vars);
        add(st.id, st.id, `not (${c})`);
        add(st.id, st.next, c);
        break;
      }
      case 'branch': {
        const c = describeBool(st.cond, vars);
        add(st.id, st.then, c);
        add(st.id, st.else, `not (${c})`);
        break;
      }
      case 'repeatHead':
        add(st.id, st.body, 'count > 0');
        add(st.id, st.exit, 'count = 0');
        break;
      case 'seq':
        add(
          st.id,
          st.id,
          `computing ${describeNum(st.a, vars)} ${st.op === 'rand' ? 'to' : st.op} ${describeNum(st.b, vars)} (33 ticks)`,
        );
        add(st.id, st.next, 'done');
        break;
    }
  }
  if (script.entry !== 0) add(0, script.entry, hatText(script, program));
  const notes: string[] = [];
  if (script.hat.kind === 'receive') notes.push('A broadcast restarts this script from any state.');
  return {
    id: `script-${script.blockId}`,
    title: `Script ${script.number}: ${hatText(script, program)}`,
    states,
    transitions,
    initial: script.hat.kind === 'flag' ? `s${script.entry}` : IDLE,
    notes,
  };
}

/** One graph per script of a block program. */
export function programFsmGraphs(program: FsmProgram): FsmGraph[] {
  return program.scripts.map((s) => scriptFsmGraph(program, s));
}

/**
 * A graph of the values a register actually took during simulation, and which value followed
 * which. Works for any register, so students can see the behavior of code that isn't written
 * as a textbook FSM.
 */
export function observedFsmGraph(
  name: string,
  history: readonly (number | null)[],
  labels: ReadonlyMap<number, string> = new Map(),
): FsmGraph {
  const counts = new Map<string, number>();
  const values = new Set<number>();
  let prev: number | null = null;
  for (const value of history) {
    if (value === null) {
      prev = null;
      continue;
    }
    values.add(value);
    if (prev !== null && prev !== value) {
      const key = `${prev}>${value}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    prev = value;
    if (values.size > 64) break;
  }
  const first = history.find((v): v is number => v !== null);
  return {
    id: `observed-${name}`,
    title: `${name} (observed)`,
    states: [...values]
      .sort((a, b) => a - b)
      .map((v) => ({ id: `v${v}`, label: labels.get(v) ?? `${name} = ${v}`, value: v })),
    transitions: [...counts].map(([key, n], i) => {
      const [from, to] = key.split('>');
      return { id: `t${i}`, from: `v${from}`, to: `v${to}`, label: `seen ${n}×` };
    }),
    initial: first === undefined ? null : `v${first}`,
    notes:
      values.size > 64
        ? ['Stopped after 64 different values.']
        : ['Built from the simulation so far: run longer to see more transitions.'],
  };
}
