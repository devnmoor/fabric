/**
 * Abstract syntax tree for a Fabric program, produced from Blockly JSON by `parse.ts`.
 * Every node carries the id of the block it came from so problems and the
 * simulator's "running" glow can be mapped back to the editor.
 */

export type ArithOp = '+' | '-' | '*' | '/' | '%' | '&' | '|' | '^' | '<<' | '>>';
export type CompareOp = '<' | '=' | '>' | '<=' | '>=' | '!=';

export type NumExpr =
  | { k: 'num'; value: number; blockId?: string }
  | { k: 'var'; varIndex: number; blockId: string }
  | { k: 'arith'; op: ArithOp; a: NumExpr; b: NumExpr; blockId: string }
  | { k: 'random'; from: NumExpr; to: NumExpr; blockId: string }
  | { k: 'timer'; blockId: string }
  /** Item of a list; `index` counts from 1 like Scratch. Out of range reads 0. */
  | { k: 'item'; listIndex: number; index: NumExpr; blockId: string }
  // ---- produced by the compiler, never by the parser:
  /** Result of a multi-tick operation computed by an earlier state of the same script. */
  | { k: 'temp'; index: number; blockId?: string }
  /** Random number in [lo, lo + span) from the shift register, using a multiply (one tick). */
  | { k: 'randConst'; lo: number; span: number; blockId?: string };

export type BoolExpr =
  | { k: 'bool'; value: boolean; blockId?: string }
  | { k: 'cmp'; op: CompareOp; a: NumExpr; b: NumExpr; blockId: string }
  | { k: 'and' | 'or'; a: BoolExpr; b: BoolExpr; blockId: string }
  | { k: 'not'; a: BoolExpr; blockId: string }
  | { k: 'button'; index: number; blockId: string }
  | { k: 'switch'; index: number; blockId: string }
  | { k: 'ledIs'; index: number; blockId: string };

export type Stmt =
  | { k: 'setVar'; varIndex: number; value: NumExpr; blockId: string }
  | { k: 'changeVar'; varIndex: number; by: NumExpr; blockId: string }
  | { k: 'setItem'; listIndex: number; index: NumExpr; value: NumExpr; blockId: string }
  | { k: 'led'; index: number; mode: 'on' | 'off' | 'toggle'; blockId: string }
  | { k: 'ledSet'; index: number; value: BoolExpr; blockId: string }
  | { k: 'ledsShow'; value: NumExpr; blockId: string }
  | { k: 'ledsOff'; blockId: string }
  | { k: 'display'; value: NumExpr; blockId: string }
  | { k: 'displayClear'; blockId: string }
  | { k: 'resetTimer'; blockId: string }
  | { k: 'broadcast'; message: string; blockId: string }
  | { k: 'wait'; seconds: number; blockId: string }
  | { k: 'waitUntil'; cond: BoolExpr; blockId: string }
  | { k: 'forever'; body: Stmt[]; blockId: string }
  | { k: 'repeat'; times: NumExpr; body: Stmt[]; blockId: string }
  | { k: 'repeatUntil'; cond: BoolExpr; body: Stmt[]; blockId: string }
  | { k: 'if'; cond: BoolExpr; then: Stmt[]; else: Stmt[] | null; blockId: string }
  | { k: 'stop'; blockId: string };

export type Hat =
  { kind: 'flag' } | { kind: 'button'; index: number } | { kind: 'receive'; message: string };

export interface Script {
  hat: Hat;
  blockId: string;
  body: Stmt[];
  x: number;
  y: number;
}

export interface Variable {
  id: string;
  name: string;
  bits: number;
}

export interface ListDecl {
  id: string;
  name: string;
  length: number;
  bits: number;
}

export interface Program {
  variables: Variable[];
  lists: ListDecl[];
  scripts: Script[];
}
