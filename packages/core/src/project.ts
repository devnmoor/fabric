import { z } from 'zod';

/** Allowed variable sizes, in bits. Each size is shown to students as a range (e.g. 8 bits = 0–255). */
export const VARIABLE_BITS = [1, 2, 4, 8, 16, 32] as const;
export type VariableBits = (typeof VARIABLE_BITS)[number];
export const DEFAULT_VARIABLE_BITS: VariableBits = 16;

export const BOARD_IDS = ['icebreaker', 'icestick', 'tangnano9k'] as const;
export type BoardId = (typeof BOARD_IDS)[number];
export const DEFAULT_BOARD: BoardId = 'icebreaker';

/** A serialized Blockly block (subset of Blockly's JSON serialization format we rely on). */
export interface SerializedBlock {
  type: string;
  id: string;
  x?: number;
  y?: number;
  fields?: Record<string, unknown>;
  inputs?: Record<string, { block?: SerializedBlock; shadow?: SerializedBlock }>;
  next?: { block?: SerializedBlock; shadow?: SerializedBlock };
  enabled?: boolean;
  disabledReasons?: string[];
  [key: string]: unknown;
}

export interface SerializedWorkspace {
  blocks?: { languageVersion?: number; blocks?: SerializedBlock[] };
  variables?: { id: string; name: string; type?: string }[];
  [key: string]: unknown;
}

/** An HDL source file. `.sv` is parsed as SystemVerilog, `.v` as Verilog-2005. */
export interface HdlFile {
  name: string;
  content: string;
}

/** What runs on the board: the block program, or a module from the project's HDL. */
export type ProjectTop = { kind: 'blocks' } | { kind: 'hdl'; module: string };

export interface FsmDesignState {
  id: string;
  name: string;
  x: number;
  y: number;
  /** Moore outputs: output name → SystemVerilog expression (usually a constant). */
  outputs: Record<string, string>;
}

export interface FsmDesignTransition {
  id: string;
  from: string;
  to: string;
  /** SystemVerilog condition over the machine's inputs; empty means "always". */
  condition: string;
}

export interface PortSpec {
  name: string;
  width: number;
}

/** A state machine drawn in the FSM designer. Generates a SystemVerilog module. */
export interface FsmDesign {
  id: string;
  /** Module name. */
  name: string;
  inputs: PortSpec[];
  outputs: PortSpec[];
  states: FsmDesignState[];
  transitions: FsmDesignTransition[];
  /** State entered on reset (and at power-on). */
  resetState: string | null;
  /** Synchronous reset condition, e.g. `btn[3]`; empty or missing = no reset input. */
  reset?: string;
}

export interface DatapathComponent {
  id: string;
  kind: string;
  x: number;
  y: number;
  params: Record<string, string | number>;
}

export interface DatapathWire {
  id: string;
  from: { component: string; port: string };
  to: { component: string; port: string };
}

/** A datapath drawn in the datapath designer. Generates a SystemVerilog module. */
export interface DatapathDesign {
  id: string;
  name: string;
  components: DatapathComponent[];
  wires: DatapathWire[];
}

/** A Scratch-style list: a memory with a fixed number of items of a fixed size. */
export interface ListSpec {
  length: number;
  bits: VariableBits;
}

export interface FabricProject {
  /** Format version. Bump and migrate (see {@link migrateProject}) when the shape changes. */
  version: 2;
  /** Blockly workspace JSON (Blockly.serialization.workspaces.save). */
  workspace: SerializedWorkspace;
  /** Size of each variable in bits, keyed by Blockly variable id. */
  variableBits: Record<string, VariableBits>;
  /** Length and item size of each list, keyed by Blockly variable id (type "list"). */
  lists: Record<string, ListSpec>;
  /** Board selected for hardware builds. */
  board: BoardId;
  /** What runs on the board and in the simulator. */
  top: ProjectTop;
  /** HDL source files. */
  files: HdlFile[];
  /** State machines from the FSM designer. */
  fsms: FsmDesign[];
  /** Datapaths from the datapath designer. */
  datapaths: DatapathDesign[];
  /** Positions of diagram nodes the user dragged: diagram id → node id → position. */
  layouts: Record<string, Record<string, { x: number; y: number }>>;
}

const variableBitsSchema = z
  .number()
  .int()
  .refine((v): v is VariableBits => (VARIABLE_BITS as readonly number[]).includes(v), {
    message: `Variable size must be one of ${VARIABLE_BITS.join(', ')} bits`,
  });

export const MAX_VARIABLES = 200;
export const MAX_FILES = 30;
export const MAX_FILE_BYTES = 200 * 1024;
export const MAX_LIST_LENGTH = 1024;
/** Items in a new list. */
export const DEFAULT_LIST_LENGTH = 16;
/** File names: letters, digits, `_` and `-`, ending in `.sv` or `.v`. */
export const HDL_FILE_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}\.(sv|v)$/;
/** SystemVerilog identifiers we accept for modules, ports and states. */
export const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

const id = z.string().min(1).max(100);
const identifier = z.string().regex(IDENTIFIER, 'Use letters, digits and _ (not first).');
const coord = z.number().finite().min(-1e6).max(1e6);
const portSpec = z.object({ name: identifier, width: z.number().int().min(1).max(64) });

const workspaceSchema = z.looseObject({
  blocks: z
    .looseObject({
      languageVersion: z.number().optional(),
      blocks: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
    })
    .optional(),
  variables: z
    .array(
      z.looseObject({
        id: z.string().max(200),
        name: z.string().max(100),
        type: z.string().max(100).optional(),
      }),
    )
    .max(MAX_VARIABLES)
    .optional(),
});

const fsmDesignSchema = z.object({
  id,
  name: identifier,
  inputs: z.array(portSpec).max(32),
  outputs: z.array(portSpec).max(32),
  states: z
    .array(
      z.object({
        id,
        name: identifier,
        x: coord,
        y: coord,
        outputs: z.record(z.string().max(64), z.string().max(200)),
      }),
    )
    .max(64),
  transitions: z.array(z.object({ id, from: id, to: id, condition: z.string().max(500) })).max(256),
  resetState: id.nullable(),
  reset: z.string().max(200).optional(),
});

const datapathDesignSchema = z.object({
  id,
  name: identifier,
  components: z
    .array(
      z.object({
        id,
        kind: z.string().max(40),
        x: coord,
        y: coord,
        params: z.record(z.string().max(40), z.union([z.string().max(200), z.number()])),
      }),
    )
    .max(300),
  wires: z
    .array(
      z.object({
        id,
        from: z.object({ component: id, port: z.string().max(40) }),
        to: z.object({ component: id, port: z.string().max(40) }),
      }),
    )
    .max(600),
});

const v2Schema = z.object({
  version: z.literal(2),
  workspace: workspaceSchema,
  variableBits: z.record(z.string().max(200), variableBitsSchema),
  lists: z.record(
    z.string().max(200),
    z.object({ length: z.number().int().min(1).max(MAX_LIST_LENGTH), bits: variableBitsSchema }),
  ),
  board: z.enum(BOARD_IDS),
  top: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('blocks') }),
    z.object({ kind: z.literal('hdl'), module: identifier }),
  ]),
  files: z
    .array(
      z.object({
        name: z.string().regex(HDL_FILE_NAME, 'File names end in .sv or .v'),
        content: z.string().max(MAX_FILE_BYTES),
      }),
    )
    .max(MAX_FILES)
    .refine((files) => new Set(files.map((f) => f.name.toLowerCase())).size === files.length, {
      message: 'Two files have the same name.',
    }),
  fsms: z.array(fsmDesignSchema).max(20),
  datapaths: z.array(datapathDesignSchema).max(20),
  layouts: z.record(
    z.string().max(200),
    z.record(z.string().max(200), z.object({ x: coord, y: coord })),
  ),
});

const v1Schema = z.object({
  version: z.literal(1),
  workspace: workspaceSchema,
  variableBits: z.record(z.string().max(200), variableBitsSchema),
  board: z.enum(BOARD_IDS),
});

/** Accepts every saved format (v1 and v2) and validates it. */
export const fabricProjectSchema = z.union([v2Schema, v1Schema]);

/** Maximum serialized size of a project, in bytes (protects the server and the compiler). */
export const MAX_PROJECT_BYTES = 1024 * 1024;

export function createEmptyProject(board: BoardId = DEFAULT_BOARD): FabricProject {
  return {
    version: 2,
    workspace: { blocks: { languageVersion: 0, blocks: [] }, variables: [] },
    variableBits: {},
    lists: {},
    board,
    top: { kind: 'blocks' },
    files: [],
    fsms: [],
    datapaths: [],
    layouts: {},
  };
}

/**
 * Brings a stored project up to the current format without validating it. Use for data that
 * was validated when it was saved (e.g. read back from the database).
 */
export function migrateProject(data: unknown): FabricProject {
  const p = (data ?? {}) as Partial<FabricProject> & { version?: number };
  if (p.version === 2) return p as FabricProject;
  return {
    ...createEmptyProject(p.board ?? DEFAULT_BOARD),
    workspace: p.workspace ?? createEmptyProject().workspace,
    variableBits: p.variableBits ?? {},
  };
}

/** Parses untrusted input (any saved format) into a current project, or throws a ZodError. */
export function parseProject(input: unknown): FabricProject {
  return migrateProject(fabricProjectSchema.parse(input));
}

export function variableRange(bits: number): string {
  const max = bits >= 32 ? 4294967295 : 2 ** bits - 1;
  return `0–${max.toLocaleString('en-US')}`;
}
