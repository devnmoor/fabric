/**
 * Hardware IR: every script becomes a finite-state machine (FSM).
 *
 * Both the simulator (`sim/simulator.ts`) and the Verilog generator
 * (`verilog/emit.ts`) are driven by this IR and follow the same clock-tick
 * rules, documented in docs/LANGUAGE.md, so the simulator behaves like the chip
 * tick for tick.
 */
import type { BoolExpr, Hat, NumExpr } from './ast.js';

export type Target =
  | { k: 'var'; index: number }
  | { k: 'led'; index: number }
  | { k: 'display' }
  | { k: 'displayOn' }
  | { k: 'timerReset' }
  | { k: 'message'; index: number }
  /** One item of a list; `index` counts from 1 (out of range = no write). */
  | { k: 'item'; list: number; index: NumExpr };

export type WriteValue =
  | { k: 'const'; value: number }
  | { k: 'num'; expr: NumExpr }
  | { k: 'bool'; expr: BoolExpr }
  /** Bit `bit` of a number (used by "show n on LEDs"). `group` links the 8 writes of one block. */
  | { k: 'bit'; expr: NumExpr; bit: number; group: number };

export interface Write {
  target: Target;
  value: WriteValue;
}

interface StateBase {
  /** State number inside its script (1-based; 0 means the script is idle). */
  id: number;
  blockId: string;
  /** Human-readable description, used in generated Verilog comments. */
  label: string;
}

export type FsmState =
  | (StateBase & { kind: 'act'; writes: Write[]; next: number })
  | (StateBase & { kind: 'wait'; cycles: number; next: number })
  | (StateBase & { kind: 'waitUntil'; cond: BoolExpr; next: number })
  | (StateBase & { kind: 'branch'; cond: BoolExpr; then: number; else: number })
  | (StateBase & { kind: 'repeatInit'; counter: number; times: NumExpr; next: number })
  | (StateBase & { kind: 'repeatHead'; counter: number; body: number; exit: number })
  | (StateBase & { kind: 'goto'; next: number })
  /**
   * A multi-tick math operation (33 ticks): multiply, divide, modulo, or a random number
   * in a range that isn't known in advance. The result goes into temp register `temp`.
   */
  | (StateBase & { kind: 'seq'; op: SeqOp; a: NumExpr; b: NumExpr; temp: number; next: number });

export type SeqOp = '*' | '/' | '%' | 'rand';

/** Ticks a multi-tick operation takes: 1 to load the operands + 32 (one per bit). */
export const SEQ_TICKS = 33;

export type StateOf<K extends FsmState['kind']> = Extract<FsmState, { kind: K }>;

export interface FsmScript {
  /** 1-based script number, in priority order (later scripts win write conflicts). */
  number: number;
  hat: Hat;
  /** Hat message index for `receive` hats. */
  messageIndex: number;
  blockId: string;
  label: string;
  /** `states[i]` has id `i + 1`. */
  states: FsmState[];
  /** First state to run when triggered; 0 if the script is empty. */
  entry: number;
  stateBits: number;
  /** Width of this script's wait timer (0 when the script never waits). */
  timerBits: number;
  /** Widths of this script's repeat counters. */
  counterBits: number[];
  /** Number of 32-bit temp registers (results of multi-tick operations). */
  temps: number;
  /** True when the script has multi-tick operations (and so needs a math unit). */
  usesMath: boolean;
}

export interface FsmVariable {
  name: string;
  bits: number;
  /** Safe Verilog identifier. */
  ident: string;
}

export interface FsmList {
  name: string;
  length: number;
  bits: number;
  /** Safe Verilog identifier. */
  ident: string;
}

export interface FsmUses {
  buttons: boolean[];
  switches: boolean[];
  leds: boolean[];
  random: boolean;
  timer: boolean;
  display: boolean;
}

export interface FsmProgram {
  clockHz: number;
  /** Ticks a button or switch must stay steady before a change counts (10 ms). */
  debounceCycles: number;
  /** Ticks per millisecond for the timer. */
  cyclesPerMs: number;
  variables: FsmVariable[];
  lists: FsmList[];
  messages: string[];
  scripts: FsmScript[];
  uses: FsmUses;
}

/** Number of bits needed to store values 0..max (at least 1). */
export function bitsFor(max: number): number {
  let bits = 1;
  while (bits < 32 && 2 ** bits - 1 < max) bits += 1;
  return bits;
}

export const LFSR_SEED = 0xace1;
export const DEBOUNCE_SECONDS = 0.01;
