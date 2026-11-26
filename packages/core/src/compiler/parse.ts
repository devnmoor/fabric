import { BLOCK, BOARD_IO } from '../blocks/definitions.js';
import {
  DEFAULT_LIST_LENGTH,
  DEFAULT_VARIABLE_BITS,
  type FabricProject,
  type SerializedBlock,
} from '../project.js';
import type { BoolExpr, ListDecl, NumExpr, Program, Script, Stmt, Variable } from './ast.js';
import type { DiagnosticBag } from './diagnostics.js';

const HAT_TYPES = new Set<string>([BLOCK.whenFlag, BLOCK.whenButton, BLOCK.whenReceive]);
const STATEMENT_TYPES = new Set<string>([
  BLOCK.broadcast,
  BLOCK.wait,
  BLOCK.repeat,
  BLOCK.forever,
  BLOCK.if,
  BLOCK.ifElse,
  BLOCK.waitUntil,
  BLOCK.repeatUntil,
  BLOCK.stop,
  BLOCK.ledOnOff,
  BLOCK.ledToggle,
  BLOCK.ledSet,
  BLOCK.ledsShow,
  BLOCK.ledsOff,
  BLOCK.displayShow,
  BLOCK.displayClear,
  BLOCK.resetTimer,
  BLOCK.varSet,
  BLOCK.varChange,
  BLOCK.listReplace,
]);

/** Maximum nesting depth of blocks; protects the compiler from pathological input. */
const MAX_DEPTH = 64;
/** Maximum number of blocks in a project. */
export const MAX_BLOCKS = 5000;

function isEnabled(block: SerializedBlock): boolean {
  if (block.enabled === false) return false;
  if (Array.isArray(block.disabledReasons) && block.disabledReasons.length > 0) return false;
  return true;
}

class Parser {
  private readonly varIndexById = new Map<string, number>();
  private readonly listIndexById = new Map<string, number>();
  private blockCount = 0;

  constructor(
    private readonly diags: DiagnosticBag,
    readonly variables: Variable[],
    readonly lists: ListDecl[] = [],
  ) {
    variables.forEach((v, i) => this.varIndexById.set(v.id, i));
    lists.forEach((l, i) => this.listIndexById.set(l.id, i));
  }

  private listField(block: SerializedBlock): number {
    const raw = this.field(block, 'LIST');
    const id =
      typeof raw === 'object' && raw !== null && 'id' in raw
        ? String((raw as { id: unknown }).id)
        : typeof raw === 'string'
          ? raw
          : '';
    const index = this.listIndexById.get(id);
    if (index === undefined) {
      this.diags.error('unknown-list', 'This block uses a list that does not exist.', block.id);
      return -1;
    }
    return index;
  }

  private count(block: SerializedBlock): void {
    this.blockCount += 1;
    if (this.blockCount === MAX_BLOCKS + 1) {
      this.diags.error(
        'too-many-blocks',
        `This project has more than ${MAX_BLOCKS} blocks.`,
        block.id,
      );
    }
  }

  private field(block: SerializedBlock, name: string): unknown {
    return block.fields?.[name];
  }

  private stringField(block: SerializedBlock, name: string, fallback = ''): string {
    const value = this.field(block, name);
    return typeof value === 'string' ? value : value == null ? fallback : String(value);
  }

  private indexField(block: SerializedBlock, name: string, limit: number, what: string): number {
    const n = Number(this.field(block, name));
    if (!Number.isInteger(n) || n < 0 || n >= limit) {
      this.diags.error('bad-index', `${what} must be between 0 and ${limit - 1}.`, block.id);
      return 0;
    }
    return n;
  }

  /** A bit position typed into a block (0–31). */
  private bitField(block: SerializedBlock, name: string): number {
    const n = Number(this.field(block, name) || 0);
    if (!Number.isInteger(n) || n < 0 || n > 31) {
      this.diags.error('bad-bit', 'Bit positions go from 0 to 31.', block.id);
      return 0;
    }
    return n;
  }

  private varField(block: SerializedBlock): number {
    const raw = this.field(block, 'VAR');
    const id =
      typeof raw === 'object' && raw !== null && 'id' in raw
        ? String((raw as { id: unknown }).id)
        : typeof raw === 'string'
          ? raw
          : '';
    const index = this.varIndexById.get(id);
    if (index === undefined) {
      this.diags.error(
        'unknown-variable',
        'This block uses a variable that no longer exists.',
        block.id,
      );
      return -1;
    }
    return index;
  }

  /** The block plugged into an input (a real block wins over its shadow, like in Blockly). */
  private inputBlock(block: SerializedBlock, name: string): SerializedBlock | undefined {
    const input = block.inputs?.[name];
    const child = input?.block ?? input?.shadow;
    return child && isEnabled(child) ? child : undefined;
  }

  num(block: SerializedBlock, inputName: string, depth: number): NumExpr {
    const child = this.inputBlock(block, inputName);
    if (!child) {
      this.diags.warning('empty-input', 'An empty number slot counts as 0.', block.id);
      return { k: 'num', value: 0 };
    }
    return this.numExpr(child, depth + 1);
  }

  bool(block: SerializedBlock, inputName: string, depth: number): BoolExpr {
    const child = this.inputBlock(block, inputName);
    if (!child) {
      this.diags.warning('empty-input', 'An empty true/false slot counts as false.', block.id);
      return { k: 'bool', value: false };
    }
    return this.boolExpr(child, depth + 1);
  }

  numExpr(block: SerializedBlock, depth: number): NumExpr {
    this.count(block);
    if (depth > MAX_DEPTH) {
      this.diags.error('too-deep', 'Blocks are nested too deeply.', block.id);
      return { k: 'num', value: 0 };
    }
    const id = block.id;
    switch (block.type) {
      case BLOCK.number:
      case BLOCK.decimal: {
        const value = Number(this.field(block, 'NUM'));
        if (!Number.isFinite(value)) {
          this.diags.error('bad-number', 'This is not a number.', id);
          return { k: 'num', value: 0, blockId: id };
        }
        if (!Number.isInteger(value)) {
          this.diags.warning(
            'not-whole-number',
            `Hardware works with whole numbers, so ${value} is rounded to ${Math.round(value)}.`,
            id,
          );
        }
        return { k: 'num', value: Math.round(value), blockId: id };
      }
      case BLOCK.varGet: {
        const varIndex = this.varField(block);
        return varIndex < 0
          ? { k: 'num', value: 0, blockId: id }
          : { k: 'var', varIndex, blockId: id };
      }
      case BLOCK.bitNot:
        // ~a is a ^ all-ones; the result is cut to the variable's size when stored.
        return {
          k: 'arith',
          op: '^',
          a: this.num(block, 'A', depth),
          b: { k: 'num', value: 0xffffffff },
          blockId: id,
        };
      case BLOCK.bitsOf: {
        const hi = this.bitField(block, 'HI');
        const lo = this.bitField(block, 'LO');
        if (hi < lo)
          this.diags.error(
            'bit-range',
            'The first bit must be at least the second (e.g. bits 7 to 4).',
            id,
          );
        const width = Math.max(1, hi - lo + 1);
        const shifted: NumExpr =
          lo === 0
            ? this.num(block, 'A', depth)
            : {
                k: 'arith',
                op: '>>',
                a: this.num(block, 'A', depth),
                b: { k: 'num', value: lo },
                blockId: id,
              };
        if (width >= 32) return shifted;
        return {
          k: 'arith',
          op: '&',
          a: shifted,
          b: { k: 'num', value: 2 ** width - 1 },
          blockId: id,
        };
      }
      case BLOCK.add:
      case BLOCK.subtract:
      case BLOCK.multiply:
      case BLOCK.divide:
      case BLOCK.mod:
      case BLOCK.bitAnd:
      case BLOCK.bitOr:
      case BLOCK.bitXor:
      case BLOCK.shiftLeft:
      case BLOCK.shiftRight: {
        const op = (
          {
            [BLOCK.add]: '+',
            [BLOCK.subtract]: '-',
            [BLOCK.multiply]: '*',
            [BLOCK.divide]: '/',
            [BLOCK.mod]: '%',
            [BLOCK.bitAnd]: '&',
            [BLOCK.bitOr]: '|',
            [BLOCK.bitXor]: '^',
            [BLOCK.shiftLeft]: '<<',
            [BLOCK.shiftRight]: '>>',
          } as const
        )[block.type];
        return {
          k: 'arith',
          op,
          a: this.num(block, 'A', depth),
          b: this.num(block, 'B', depth),
          blockId: id,
        };
      }
      case BLOCK.random:
        return {
          k: 'random',
          from: this.num(block, 'FROM', depth),
          to: this.num(block, 'TO', depth),
          blockId: id,
        };
      case BLOCK.timer:
        return { k: 'timer', blockId: id };
      case BLOCK.listItem: {
        const listIndex = this.listField(block);
        const index = this.num(block, 'INDEX', depth);
        return listIndex < 0
          ? { k: 'num', value: 0, blockId: id }
          : { k: 'item', listIndex, index, blockId: id };
      }
      case BLOCK.listLength: {
        const listIndex = this.listField(block);
        return { k: 'num', value: listIndex < 0 ? 0 : this.lists[listIndex]!.length, blockId: id };
      }
      default:
        this.diags.error('wrong-block-shape', 'This block does not give a number here.', id);
        return { k: 'num', value: 0, blockId: id };
    }
  }

  boolExpr(block: SerializedBlock, depth: number): BoolExpr {
    this.count(block);
    if (depth > MAX_DEPTH) {
      this.diags.error('too-deep', 'Blocks are nested too deeply.', block.id);
      return { k: 'bool', value: false };
    }
    const id = block.id;
    switch (block.type) {
      case BLOCK.bitOf: {
        // bit n of a ⇔ ((a >> n) & 1) != 0
        return {
          k: 'cmp',
          op: '!=',
          a: {
            k: 'arith',
            op: '&',
            a: {
              k: 'arith',
              op: '>>',
              a: this.num(block, 'A', depth),
              b: this.num(block, 'BIT', depth),
              blockId: id,
            },
            b: { k: 'num', value: 1 },
            blockId: id,
          },
          b: { k: 'num', value: 0 },
          blockId: id,
        };
      }
      case BLOCK.lt:
      case BLOCK.eq:
      case BLOCK.gt:
      case BLOCK.le:
      case BLOCK.ne:
      case BLOCK.ge: {
        const op = (
          {
            [BLOCK.lt]: '<',
            [BLOCK.eq]: '=',
            [BLOCK.gt]: '>',
            [BLOCK.le]: '<=',
            [BLOCK.ne]: '!=',
            [BLOCK.ge]: '>=',
          } as const
        )[block.type];
        return {
          k: 'cmp',
          op,
          a: this.num(block, 'A', depth),
          b: this.num(block, 'B', depth),
          blockId: id,
        };
      }
      case BLOCK.and:
      case BLOCK.or:
        return {
          k: block.type === BLOCK.and ? 'and' : 'or',
          a: this.bool(block, 'A', depth),
          b: this.bool(block, 'B', depth),
          blockId: id,
        };
      case BLOCK.not:
        return { k: 'not', a: this.bool(block, 'A', depth), blockId: id };
      case BLOCK.buttonPressed:
        return {
          k: 'button',
          index: this.indexField(block, 'BUTTON', BOARD_IO.buttons, 'Button'),
          blockId: id,
        };
      case BLOCK.switchOn:
        return {
          k: 'switch',
          index: this.indexField(block, 'SWITCH', BOARD_IO.switches, 'Switch'),
          blockId: id,
        };
      case BLOCK.ledIsOn:
        return {
          k: 'ledIs',
          index: this.indexField(block, 'LED', BOARD_IO.leds, 'LED'),
          blockId: id,
        };
      default:
        this.diags.error('wrong-block-shape', 'This block does not give true or false here.', id);
        return { k: 'bool', value: false, blockId: id };
    }
  }

  /** Parses a chain of statement blocks starting at `first` (following `next`). */
  stack(first: SerializedBlock | undefined, depth: number): Stmt[] {
    const out: Stmt[] = [];
    let block = first;
    while (block) {
      if (isEnabled(block)) {
        const stmt = this.stmt(block, depth);
        if (stmt) out.push(stmt);
      }
      block = block.next?.block;
    }
    return out;
  }

  private body(block: SerializedBlock, name: string, depth: number): Stmt[] {
    const first = block.inputs?.[name]?.block;
    return this.stack(first, depth + 1);
  }

  stmt(block: SerializedBlock, depth: number): Stmt | null {
    this.count(block);
    if (depth > MAX_DEPTH) {
      this.diags.error('too-deep', 'Blocks are nested too deeply.', block.id);
      return null;
    }
    const id = block.id;
    switch (block.type) {
      case BLOCK.varSet: {
        const varIndex = this.varField(block);
        const value = this.num(block, 'VALUE', depth);
        return varIndex < 0 ? null : { k: 'setVar', varIndex, value, blockId: id };
      }
      case BLOCK.varChange: {
        const varIndex = this.varField(block);
        const by = this.num(block, 'VALUE', depth);
        return varIndex < 0 ? null : { k: 'changeVar', varIndex, by, blockId: id };
      }
      case BLOCK.listReplace: {
        const listIndex = this.listField(block);
        const index = this.num(block, 'INDEX', depth);
        const value = this.num(block, 'VALUE', depth);
        return listIndex < 0 ? null : { k: 'setItem', listIndex, index, value, blockId: id };
      }
      case BLOCK.ledOnOff:
        return {
          k: 'led',
          index: this.indexField(block, 'LED', BOARD_IO.leds, 'LED'),
          mode: this.stringField(block, 'STATE', 'ON') === 'OFF' ? 'off' : 'on',
          blockId: id,
        };
      case BLOCK.ledToggle:
        return {
          k: 'led',
          index: this.indexField(block, 'LED', BOARD_IO.leds, 'LED'),
          mode: 'toggle',
          blockId: id,
        };
      case BLOCK.ledSet:
        return {
          k: 'ledSet',
          index: this.indexField(block, 'LED', BOARD_IO.leds, 'LED'),
          value: this.bool(block, 'VALUE', depth),
          blockId: id,
        };
      case BLOCK.ledsShow:
        return { k: 'ledsShow', value: this.num(block, 'VALUE', depth), blockId: id };
      case BLOCK.ledsOff:
        return { k: 'ledsOff', blockId: id };
      case BLOCK.displayShow:
        return { k: 'display', value: this.num(block, 'VALUE', depth), blockId: id };
      case BLOCK.displayClear:
        return { k: 'displayClear', blockId: id };
      case BLOCK.resetTimer:
        return { k: 'resetTimer', blockId: id };
      case BLOCK.broadcast:
        return { k: 'broadcast', message: this.message(block), blockId: id };
      case BLOCK.wait: {
        const child = this.inputBlock(block, 'SECONDS');
        if (!child) {
          this.diags.warning('empty-input', 'An empty wait waits for one clock tick.', id);
          return { k: 'wait', seconds: 0, blockId: id };
        }
        if (child.type !== BLOCK.number && child.type !== BLOCK.decimal) {
          this.count(child);
          this.diags.error(
            'wait-not-constant',
            'In hardware, "wait" needs a fixed number of seconds. To wait a changing amount, use "repeat (n)" around a short wait.',
            id,
          );
          return { k: 'wait', seconds: 0, blockId: id };
        }
        this.count(child);
        const seconds = Number(this.field(child, 'NUM'));
        if (!Number.isFinite(seconds) || seconds < 0) {
          this.diags.error('bad-wait', 'Wait time must be zero or more seconds.', id);
          return { k: 'wait', seconds: 0, blockId: id };
        }
        return { k: 'wait', seconds, blockId: id };
      }
      case BLOCK.waitUntil:
        return { k: 'waitUntil', cond: this.bool(block, 'CONDITION', depth), blockId: id };
      case BLOCK.forever:
        return { k: 'forever', body: this.body(block, 'DO', depth), blockId: id };
      case BLOCK.repeat:
        return {
          k: 'repeat',
          times: this.num(block, 'TIMES', depth),
          body: this.body(block, 'DO', depth),
          blockId: id,
        };
      case BLOCK.repeatUntil:
        return {
          k: 'repeatUntil',
          cond: this.bool(block, 'CONDITION', depth),
          body: this.body(block, 'DO', depth),
          blockId: id,
        };
      case BLOCK.if:
        return {
          k: 'if',
          cond: this.bool(block, 'CONDITION', depth),
          then: this.body(block, 'DO', depth),
          else: null,
          blockId: id,
        };
      case BLOCK.ifElse:
        return {
          k: 'if',
          cond: this.bool(block, 'CONDITION', depth),
          then: this.body(block, 'DO', depth),
          else: this.body(block, 'ELSE', depth),
          blockId: id,
        };
      case BLOCK.stop:
        return { k: 'stop', blockId: id };
      default:
        if (HAT_TYPES.has(block.type)) {
          this.diags.error(
            'hat-in-stack',
            'A "when" block can only go at the top of a script.',
            id,
          );
        } else {
          this.diags.error('unknown-block', `Fabric doesn't know the block "${block.type}".`, id);
        }
        return null;
    }
  }

  message(block: SerializedBlock): string {
    const name = this.stringField(block, 'MESSAGE', '').trim();
    if (!name) {
      this.diags.warning(
        'empty-message',
        'This message has no name, so it is called "message1".',
        block.id,
      );
      return 'message1';
    }
    return name;
  }

  script(block: SerializedBlock): Script | null {
    this.count(block);
    const x = Number(block.x ?? 0) || 0;
    const y = Number(block.y ?? 0) || 0;
    const body = this.stack(block.next?.block, 1);
    switch (block.type) {
      case BLOCK.whenFlag:
        return { hat: { kind: 'flag' }, blockId: block.id, body, x, y };
      case BLOCK.whenButton:
        return {
          hat: {
            kind: 'button',
            index: this.indexField(block, 'BUTTON', BOARD_IO.buttons, 'Button'),
          },
          blockId: block.id,
          body,
          x,
          y,
        };
      case BLOCK.whenReceive:
        return {
          hat: { kind: 'receive', message: this.message(block) },
          blockId: block.id,
          body,
          x,
          y,
        };
      default:
        return null;
    }
  }
}

/** Parses a project's Blockly workspace into a {@link Program}, reporting problems to `diags`. */
export function parseProgram(project: FabricProject, diags: DiagnosticBag): Program {
  const all = project.workspace.variables ?? [];
  const variables: Variable[] = all
    .filter((v) => v.type !== 'list')
    .map((v) => ({
      id: v.id,
      name: v.name,
      bits: project.variableBits[v.id] ?? DEFAULT_VARIABLE_BITS,
    }));
  const lists: ListDecl[] = all
    .filter((v) => v.type === 'list')
    .map((v) => ({
      id: v.id,
      name: v.name,
      length: project.lists[v.id]?.length ?? DEFAULT_LIST_LENGTH,
      bits: project.lists[v.id]?.bits ?? DEFAULT_VARIABLE_BITS,
    }));
  const parser = new Parser(diags, variables, lists);
  const scripts: Script[] = [];
  for (const top of project.workspace.blocks?.blocks ?? []) {
    if (!isEnabled(top)) continue;
    if (HAT_TYPES.has(top.type)) {
      const script = parser.script(top);
      if (script) scripts.push(script);
    } else if (STATEMENT_TYPES.has(top.type)) {
      diags.warning(
        'no-hat',
        'These blocks are not under a "when" block, so they will not run.',
        top.id,
      );
    }
  }
  // Scripts run in screen order (top to bottom, then left to right). When two scripts
  // change the same thing on the same clock tick, the later one wins.
  scripts.sort((a, b) => a.y - b.y || a.x - b.x);
  return { variables, lists, scripts };
}
