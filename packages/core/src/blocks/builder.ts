/**
 * A tiny DSL for writing Fabric programs in code. Used by tutorials (starter and
 * solution projects) and tests. It produces the same JSON Blockly saves.
 *
 * @example
 *   const p = new ProjectBuilder();
 *   p.script(whenFlag(), forever(ledOn(0), wait(0.5), ledOff(0), wait(0.5)));
 *   const project = p.build();
 */
import { BLOCK } from './definitions.js';
import {
  DEFAULT_BOARD,
  DEFAULT_VARIABLE_BITS,
  type BoardId,
  type FabricProject,
  type SerializedBlock,
  type VariableBits,
} from '../project.js';

/** A block before ids are assigned. */
export interface BlockSpec {
  type: string;
  id?: string;
  x?: number;
  y?: number;
  fields?: Record<string, unknown>;
  inputs?: Record<string, { block?: BlockSpec; shadow?: BlockSpec }>;
  next?: { block?: BlockSpec };
}
type NumArg = number | BlockSpec;
type Body = BlockSpec[];

const numShadow = (value: number): BlockSpec => ({ type: BLOCK.number, fields: { NUM: value } });
const decShadow = (value: number): BlockSpec => ({ type: BLOCK.decimal, fields: { NUM: value } });

function numInput(arg: NumArg, shadow = numShadow) {
  return typeof arg === 'number' ? { shadow: shadow(arg) } : { block: arg, shadow: shadow(0) };
}

function bodyInput(body: Body) {
  return body.length > 0 ? { block: chain(body) } : undefined;
}

/** Links statement blocks with `next`. */
function chain(blocks: Body): BlockSpec {
  const [first, ...rest] = blocks;
  if (!first) throw new Error('chain() needs at least one block');
  const head: BlockSpec = { ...first };
  let cur = head;
  for (const b of rest) {
    const copy: BlockSpec = { ...b };
    cur.next = { block: copy };
    cur = copy;
  }
  return head;
}

function inputs(entries: Record<string, unknown>): BlockSpec['inputs'] {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(entries)) if (v !== undefined) out[k] = v;
  return out as BlockSpec['inputs'];
}

// ------------------------------------------------------------------ hats
export const whenFlag = (): BlockSpec => ({ type: BLOCK.whenFlag, fields: { FLAG: '⚑' } });
export const whenButton = (button: number): BlockSpec => ({
  type: BLOCK.whenButton,
  fields: { BUTTON: String(button) },
});
export const whenReceive = (message: string): BlockSpec => ({
  type: BLOCK.whenReceive,
  fields: { MESSAGE: message },
});

// ------------------------------------------------------------------ statements
export const broadcast = (message: string): BlockSpec => ({
  type: BLOCK.broadcast,
  fields: { MESSAGE: message },
});
export const wait = (seconds: NumArg): BlockSpec => ({
  type: BLOCK.wait,
  inputs: inputs({ SECONDS: numInput(seconds, decShadow) }),
});
export const waitUntil = (cond: BlockSpec): BlockSpec => ({
  type: BLOCK.waitUntil,
  inputs: inputs({ CONDITION: { block: cond } }),
});
export const forever = (...body: Body): BlockSpec => ({
  type: BLOCK.forever,
  inputs: inputs({ DO: bodyInput(body) }),
});
export const repeat = (times: NumArg, ...body: Body): BlockSpec => ({
  type: BLOCK.repeat,
  inputs: inputs({ TIMES: numInput(times), DO: bodyInput(body) }),
});
export const repeatUntil = (cond: BlockSpec, ...body: Body): BlockSpec => ({
  type: BLOCK.repeatUntil,
  inputs: inputs({ CONDITION: { block: cond }, DO: bodyInput(body) }),
});
export const ifThen = (cond: BlockSpec, ...body: Body): BlockSpec => ({
  type: BLOCK.if,
  inputs: inputs({ CONDITION: { block: cond }, DO: bodyInput(body) }),
});
export const ifElse = (cond: BlockSpec, then: Body, otherwise: Body): BlockSpec => ({
  type: BLOCK.ifElse,
  inputs: inputs({ CONDITION: { block: cond }, DO: bodyInput(then), ELSE: bodyInput(otherwise) }),
});
export const stop = (): BlockSpec => ({ type: BLOCK.stop });
export const ledOn = (led: number): BlockSpec => ({
  type: BLOCK.ledOnOff,
  fields: { LED: String(led), STATE: 'ON' },
});
export const ledOff = (led: number): BlockSpec => ({
  type: BLOCK.ledOnOff,
  fields: { LED: String(led), STATE: 'OFF' },
});
export const toggleLed = (led: number): BlockSpec => ({
  type: BLOCK.ledToggle,
  fields: { LED: String(led) },
});
export const setLed = (led: number, value: BlockSpec): BlockSpec => ({
  type: BLOCK.ledSet,
  fields: { LED: String(led) },
  inputs: inputs({ VALUE: { block: value } }),
});
export const showOnLeds = (value: NumArg): BlockSpec => ({
  type: BLOCK.ledsShow,
  inputs: inputs({ VALUE: numInput(value) }),
});
export const ledsOff = (): BlockSpec => ({ type: BLOCK.ledsOff });
export const showOnDisplay = (value: NumArg): BlockSpec => ({
  type: BLOCK.displayShow,
  inputs: inputs({ VALUE: numInput(value) }),
});
export const clearDisplay = (): BlockSpec => ({ type: BLOCK.displayClear });
export const resetTimer = (): BlockSpec => ({ type: BLOCK.resetTimer });
export const setVar = (varId: string, value: NumArg): BlockSpec => ({
  type: BLOCK.varSet,
  fields: { VAR: { id: varId } },
  inputs: inputs({ VALUE: numInput(value) }),
});
export const changeVar = (varId: string, by: NumArg): BlockSpec => ({
  type: BLOCK.varChange,
  fields: { VAR: { id: varId } },
  inputs: inputs({ VALUE: numInput(by) }),
});

// ------------------------------------------------------------------ reporters
const binary =
  (type: string) =>
  (a: NumArg, b: NumArg): BlockSpec => ({
    type,
    inputs: inputs({ A: numInput(a), B: numInput(b) }),
  });
export const add = binary(BLOCK.add);
export const subtract = binary(BLOCK.subtract);
export const multiply = binary(BLOCK.multiply);
export const divide = binary(BLOCK.divide);
export const mod = binary(BLOCK.mod);
export const lt = binary(BLOCK.lt);
export const eq = binary(BLOCK.eq);
export const gt = binary(BLOCK.gt);
export const le = binary(BLOCK.le);
export const ne = binary(BLOCK.ne);
export const ge = binary(BLOCK.ge);
export const bitAnd = binary(BLOCK.bitAnd);
export const bitOr = binary(BLOCK.bitOr);
export const bitXor = binary(BLOCK.bitXor);
export const shiftLeft = binary(BLOCK.shiftLeft);
export const shiftRight = binary(BLOCK.shiftRight);
export const bitNot = (a: NumArg): BlockSpec => ({
  type: BLOCK.bitNot,
  inputs: inputs({ A: numInput(a) }),
});
export const bitsOf = (hi: number, lo: number, a: NumArg): BlockSpec => ({
  type: BLOCK.bitsOf,
  fields: { HI: hi, LO: lo },
  inputs: inputs({ A: numInput(a) }),
});
export const bitOf = (bit: NumArg, a: NumArg): BlockSpec => ({
  type: BLOCK.bitOf,
  inputs: inputs({ BIT: numInput(bit), A: numInput(a) }),
});
export const replaceItem = (listId: string, index: NumArg, value: NumArg): BlockSpec => ({
  type: BLOCK.listReplace,
  fields: { LIST: { id: listId } },
  inputs: inputs({ INDEX: numInput(index), VALUE: numInput(value) }),
});
export const itemOf = (listId: string, index: NumArg): BlockSpec => ({
  type: BLOCK.listItem,
  fields: { LIST: { id: listId } },
  inputs: inputs({ INDEX: numInput(index) }),
});
export const lengthOf = (listId: string): BlockSpec => ({
  type: BLOCK.listLength,
  fields: { LIST: { id: listId } },
});
export const and = (a: BlockSpec, b: BlockSpec): BlockSpec => ({
  type: BLOCK.and,
  inputs: inputs({ A: { block: a }, B: { block: b } }),
});
export const or = (a: BlockSpec, b: BlockSpec): BlockSpec => ({
  type: BLOCK.or,
  inputs: inputs({ A: { block: a }, B: { block: b } }),
});
export const not = (a: BlockSpec): BlockSpec => ({
  type: BLOCK.not,
  inputs: inputs({ A: { block: a } }),
});
export const random = (from: NumArg, to: NumArg): BlockSpec => ({
  type: BLOCK.random,
  inputs: inputs({ FROM: numInput(from), TO: numInput(to) }),
});
export const buttonPressed = (button: number): BlockSpec => ({
  type: BLOCK.buttonPressed,
  fields: { BUTTON: String(button) },
});
export const switchOn = (sw: number): BlockSpec => ({
  type: BLOCK.switchOn,
  fields: { SWITCH: String(sw) },
});
export const ledIsOn = (led: number): BlockSpec => ({
  type: BLOCK.ledIsOn,
  fields: { LED: String(led) },
});
export const timer = (): BlockSpec => ({ type: BLOCK.timer });
export const variable = (varId: string): BlockSpec => ({
  type: BLOCK.varGet,
  fields: { VAR: { id: varId } },
});

// ------------------------------------------------------------------ project

/** Assigns ids to every block in a tree, depth-first. */
function withIds(block: BlockSpec, prefix: string, counter: { n: number }): SerializedBlock {
  const { inputs: _inputs, next: _next, ...rest } = block;
  const out: SerializedBlock = { ...rest, id: block.id ?? `${prefix}${++counter.n}` };
  if (block.inputs) {
    out.inputs = Object.fromEntries(
      Object.entries(block.inputs).map(([name, input]) => [
        name,
        {
          ...(input.block ? { block: withIds(input.block, prefix, counter) } : {}),
          ...(input.shadow ? { shadow: withIds(input.shadow, prefix, counter) } : {}),
        },
      ]),
    );
  }
  if (block.next?.block) out.next = { block: withIds(block.next.block, prefix, counter) };
  return out;
}

export class ProjectBuilder {
  private readonly scripts: BlockSpec[] = [];
  private readonly variables: { id: string; name: string; bits: VariableBits }[] = [];
  private readonly lists: { id: string; name: string; length: number; bits: VariableBits }[] = [];

  constructor(private readonly board: BoardId = DEFAULT_BOARD) {}

  /** Declares a variable and returns its id. */
  variable(name: string, bits: VariableBits = DEFAULT_VARIABLE_BITS): string {
    const id = `var-${name.replace(/\W+/g, '-').toLowerCase()}-${this.variables.length + 1}`;
    this.variables.push({ id, name, bits });
    return id;
  }

  /** Declares a list (a memory) and returns its id. */
  list(name: string, length: number, bits: VariableBits = DEFAULT_VARIABLE_BITS): string {
    const id = `list-${name.replace(/\W+/g, '-').toLowerCase()}-${this.lists.length + 1}`;
    this.lists.push({ id, name, length, bits });
    return id;
  }

  /** Adds a script: a hat block followed by statements. Scripts are laid out top to bottom. */
  script(hat: BlockSpec, ...body: Body): this {
    const top: BlockSpec = { ...hat, x: 40, y: 40 + this.scripts.length * 320 };
    if (body.length > 0) top.next = { block: chain(body) };
    this.scripts.push(top);
    return this;
  }

  build(): FabricProject {
    const counter = { n: 0 };
    return {
      version: 2,
      workspace: {
        blocks: { languageVersion: 0, blocks: this.scripts.map((s) => withIds(s, 'b', counter)) },
        variables: [
          ...this.variables.map(({ id, name }) => ({ id, name })),
          ...this.lists.map(({ id, name }) => ({ id, name, type: 'list' })),
        ],
      },
      variableBits: Object.fromEntries(this.variables.map((v) => [v.id, v.bits])),
      lists: Object.fromEntries(this.lists.map((l) => [l.id, { length: l.length, bits: l.bits }])),
      board: this.board,
      top: { kind: 'blocks' },
      files: [],
      fsms: [],
      datapaths: [],
      layouts: {},
    };
  }
}
