/**
 * Block definitions for Fabric's Scratch-style language.
 *
 * These are plain Blockly JSON definitions with no dependency on Blockly itself,
 * so the compiler (which runs in Node and in the browser) and the editor share
 * one source of truth for block types, field names and input names.
 */

export const BLOCK = {
  // Events
  whenFlag: 'fabric_when_flag',
  whenButton: 'fabric_when_button',
  whenReceive: 'fabric_when_receive',
  broadcast: 'fabric_broadcast',
  // Control
  wait: 'fabric_wait',
  repeat: 'fabric_repeat',
  forever: 'fabric_forever',
  if: 'fabric_if',
  ifElse: 'fabric_if_else',
  waitUntil: 'fabric_wait_until',
  repeatUntil: 'fabric_repeat_until',
  stop: 'fabric_stop',
  // Lights
  ledOnOff: 'fabric_led_on_off',
  ledToggle: 'fabric_led_toggle',
  ledSet: 'fabric_led_set',
  ledsShow: 'fabric_leds_show',
  ledsOff: 'fabric_leds_off',
  // Display
  displayShow: 'fabric_display_show',
  displayClear: 'fabric_display_clear',
  // Sensing
  buttonPressed: 'fabric_button_pressed',
  switchOn: 'fabric_switch_on',
  ledIsOn: 'fabric_led_is_on',
  timer: 'fabric_timer',
  resetTimer: 'fabric_reset_timer',
  // Operators
  add: 'fabric_add',
  subtract: 'fabric_subtract',
  multiply: 'fabric_multiply',
  divide: 'fabric_divide',
  mod: 'fabric_mod',
  lt: 'fabric_lt',
  eq: 'fabric_eq',
  gt: 'fabric_gt',
  le: 'fabric_le',
  ne: 'fabric_ne',
  ge: 'fabric_ge',
  bitAnd: 'fabric_bit_and',
  bitOr: 'fabric_bit_or',
  bitXor: 'fabric_bit_xor',
  bitNot: 'fabric_bit_not',
  shiftLeft: 'fabric_shift_left',
  shiftRight: 'fabric_shift_right',
  bitsOf: 'fabric_bits_of',
  bitOf: 'fabric_bit_of',
  and: 'fabric_and',
  or: 'fabric_or',
  not: 'fabric_not',
  random: 'fabric_random',
  number: 'fabric_number',
  decimal: 'fabric_decimal',
  // Variables
  varGet: 'fabric_var_get',
  varSet: 'fabric_var_set',
  varChange: 'fabric_var_change',
  // Lists (memories)
  listReplace: 'fabric_list_replace',
  listItem: 'fabric_list_item',
  listLength: 'fabric_list_length',
} as const;

export type BlockType = (typeof BLOCK)[keyof typeof BLOCK];

/** Number of each kind of I/O on Fabric's virtual board. */
export const BOARD_IO = {
  leds: 8,
  buttons: 4,
  switches: 4,
} as const;

const range = (n: number): [string, string][] =>
  Array.from({ length: n }, (_, i) => [String(i), String(i)]);

const LED_OPTIONS = range(BOARD_IO.leds);
const BUTTON_OPTIONS = range(BOARD_IO.buttons);
const SWITCH_OPTIONS = range(BOARD_IO.switches);

/** Category colours (Scratch-like, but Fabric's own palette and names). */
export const CATEGORY_COLOURS = {
  events: { primary: '#FFBF00', secondary: '#E6AC00', tertiary: '#CC9900' },
  control: { primary: '#FFAB19', secondary: '#EC9C13', tertiary: '#CF8B17' },
  lights: { primary: '#9966FF', secondary: '#855CD6', tertiary: '#774DCB' },
  display: { primary: '#4C97FF', secondary: '#4280D7', tertiary: '#3373CC' },
  sensing: { primary: '#5CB1D6', secondary: '#47A8D1', tertiary: '#2E8EB8' },
  operators: { primary: '#59C059', secondary: '#46B946', tertiary: '#389438' },
  variables: { primary: '#FF8C1A', secondary: '#FF8000', tertiary: '#DB6E00' },
} as const;

export type CategoryId = keyof typeof CATEGORY_COLOURS;

/** Block styles referenced by the definitions below (`style` property). */
export const BLOCK_STYLES: Record<
  string,
  { colourPrimary: string; colourSecondary: string; colourTertiary: string; hat?: string }
> = Object.fromEntries(
  Object.entries(CATEGORY_COLOURS).flatMap(([id, c]) => {
    const base = {
      colourPrimary: c.primary,
      colourSecondary: c.secondary,
      colourTertiary: c.tertiary,
    };
    const entries: [
      string,
      { colourPrimary: string; colourSecondary: string; colourTertiary: string; hat?: string },
    ][] = [[`${id}_blocks`, base]];
    if (id === 'events') entries.push(['events_hat', { ...base, hat: 'cap' }]);
    if (id === 'variables')
      entries.push([
        'list_blocks',
        { colourPrimary: '#FF661A', colourSecondary: '#FF5500', colourTertiary: '#E64D00' },
      ]);
    return entries;
  }),
);

type BlockJson = Record<string, unknown> & { type: string };

const hat = (type: string, message0: string, args0: unknown[] = []): BlockJson => ({
  type,
  message0,
  args0,
  nextStatement: null,
  style: 'events_hat',
});

const stack = (
  type: string,
  style: string,
  message0: string,
  args0: unknown[] = [],
  extra: Record<string, unknown> = {},
): BlockJson => ({
  type,
  message0,
  args0,
  previousStatement: null,
  nextStatement: null,
  style,
  inputsInline: true,
  ...extra,
});

const reporter = (
  type: string,
  style: string,
  message0: string,
  args0: unknown[],
  output: 'Number' | 'Boolean',
): BlockJson => ({
  type,
  message0,
  args0,
  output,
  style,
  inputsInline: true,
});

const num = (name: string) => ({ type: 'input_value', name, check: 'Number' });
const bool = (name: string) => ({ type: 'input_value', name, check: 'Boolean' });
const dropdown = (name: string, options: [string, string][]) => ({
  type: 'field_dropdown',
  name,
  options,
});

const binop = (type: string, symbol: string): BlockJson =>
  reporter(type, 'operators_blocks', `%1 ${symbol} %2`, [num('A'), num('B')], 'Number');
const cmpop = (type: string, symbol: string): BlockJson =>
  reporter(type, 'operators_blocks', `%1 ${symbol} %2`, [num('A'), num('B')], 'Boolean');

export const BLOCK_DEFINITIONS: BlockJson[] = [
  // ---------------------------------------------------------------- Events
  {
    ...hat(BLOCK.whenFlag, 'when %1 clicked', [
      { type: 'field_label_serializable', name: 'FLAG', text: '⚑' },
    ]),
    tooltip: 'Runs when the program starts (when the board powers on or you click the green flag).',
  },
  {
    ...hat(BLOCK.whenButton, 'when button %1 pressed', [dropdown('BUTTON', BUTTON_OPTIONS)]),
    tooltip:
      'Runs when this button is pressed. If the script is already running, the press is ignored.',
  },
  {
    ...hat(BLOCK.whenReceive, 'when I receive %1', [
      { type: 'field_input', name: 'MESSAGE', text: 'message1' },
    ]),
    tooltip:
      'Runs when another script broadcasts this message. Restarts the script if it is already running.',
  },
  stack(
    BLOCK.broadcast,
    'events_blocks',
    'broadcast %1',
    [{ type: 'field_input', name: 'MESSAGE', text: 'message1' }],
    { tooltip: 'Starts every "when I receive" script with this message on the next clock tick.' },
  ),

  // ---------------------------------------------------------------- Control
  stack(BLOCK.wait, 'control_blocks', 'wait %1 seconds', [num('SECONDS')], {
    tooltip: 'Pauses this script. In hardware the wait must be a fixed number.',
  }),
  {
    type: BLOCK.repeat,
    message0: 'repeat %1',
    args0: [num('TIMES')],
    message1: '%1',
    args1: [{ type: 'input_statement', name: 'DO' }],
    previousStatement: null,
    nextStatement: null,
    style: 'control_blocks',
    tooltip: 'Runs the blocks inside this many times.',
  },
  {
    type: BLOCK.forever,
    message0: 'forever',
    message1: '%1',
    args1: [{ type: 'input_statement', name: 'DO' }],
    previousStatement: null,
    style: 'control_blocks',
    tooltip: 'Runs the blocks inside over and over.',
  },
  {
    type: BLOCK.if,
    message0: 'if %1 then',
    args0: [bool('CONDITION')],
    message1: '%1',
    args1: [{ type: 'input_statement', name: 'DO' }],
    previousStatement: null,
    nextStatement: null,
    style: 'control_blocks',
  },
  {
    type: BLOCK.ifElse,
    message0: 'if %1 then',
    args0: [bool('CONDITION')],
    message1: '%1',
    args1: [{ type: 'input_statement', name: 'DO' }],
    message2: 'else',
    message3: '%1',
    args3: [{ type: 'input_statement', name: 'ELSE' }],
    previousStatement: null,
    nextStatement: null,
    style: 'control_blocks',
  },
  stack(BLOCK.waitUntil, 'control_blocks', 'wait until %1', [bool('CONDITION')]),
  {
    type: BLOCK.repeatUntil,
    message0: 'repeat until %1',
    args0: [bool('CONDITION')],
    message1: '%1',
    args1: [{ type: 'input_statement', name: 'DO' }],
    previousStatement: null,
    nextStatement: null,
    style: 'control_blocks',
  },
  {
    type: BLOCK.stop,
    message0: 'stop this script',
    previousStatement: null,
    style: 'control_blocks',
  },

  // ---------------------------------------------------------------- Lights
  stack(BLOCK.ledOnOff, 'lights_blocks', 'turn LED %1 %2', [
    dropdown('LED', LED_OPTIONS),
    dropdown('STATE', [
      ['on', 'ON'],
      ['off', 'OFF'],
    ]),
  ]),
  stack(BLOCK.ledToggle, 'lights_blocks', 'toggle LED %1', [dropdown('LED', LED_OPTIONS)]),
  stack(BLOCK.ledSet, 'lights_blocks', 'set LED %1 to %2', [
    dropdown('LED', LED_OPTIONS),
    bool('VALUE'),
  ]),
  stack(BLOCK.ledsShow, 'lights_blocks', 'show %1 on LEDs', [num('VALUE')], {
    tooltip: 'Shows a number in binary: LED 0 is the 1s place, LED 1 the 2s place, and so on.',
  }),
  stack(BLOCK.ledsOff, 'lights_blocks', 'turn all LEDs off'),

  // ---------------------------------------------------------------- Display
  stack(BLOCK.displayShow, 'display_blocks', 'show %1 on display', [num('VALUE')], {
    tooltip: 'Shows a number (0 to 9999) on the 4-digit display.',
  }),
  stack(BLOCK.displayClear, 'display_blocks', 'clear display'),

  // ---------------------------------------------------------------- Sensing
  reporter(
    BLOCK.buttonPressed,
    'sensing_blocks',
    'button %1 pressed?',
    [dropdown('BUTTON', BUTTON_OPTIONS)],
    'Boolean',
  ),
  reporter(
    BLOCK.switchOn,
    'sensing_blocks',
    'switch %1 on?',
    [dropdown('SWITCH', SWITCH_OPTIONS)],
    'Boolean',
  ),
  reporter(
    BLOCK.ledIsOn,
    'sensing_blocks',
    'LED %1 on?',
    [dropdown('LED', LED_OPTIONS)],
    'Boolean',
  ),
  {
    ...reporter(BLOCK.timer, 'sensing_blocks', 'timer (ms)', [], 'Number'),
    tooltip: 'Milliseconds since the program started or the timer was last reset.',
  },
  stack(BLOCK.resetTimer, 'sensing_blocks', 'reset timer'),

  // ---------------------------------------------------------------- Operators
  binop(BLOCK.add, '+'),
  binop(BLOCK.subtract, '−'),
  binop(BLOCK.multiply, '×'),
  binop(BLOCK.divide, '÷'),
  binop(BLOCK.mod, 'mod'),
  cmpop(BLOCK.lt, '<'),
  cmpop(BLOCK.eq, '='),
  cmpop(BLOCK.gt, '>'),
  cmpop(BLOCK.le, '≤'),
  cmpop(BLOCK.ne, '≠'),
  cmpop(BLOCK.ge, '≥'),
  {
    ...binop(BLOCK.bitAnd, 'AND'),
    tooltip: 'Bitwise AND: each bit is 1 only where both numbers have a 1 (& in Verilog).',
  },
  {
    ...binop(BLOCK.bitOr, 'OR'),
    tooltip: 'Bitwise OR: each bit is 1 where either number has a 1 (| in Verilog).',
  },
  {
    ...binop(BLOCK.bitXor, 'XOR'),
    tooltip: 'Bitwise XOR: each bit is 1 where the numbers differ (^ in Verilog).',
  },
  {
    ...reporter(BLOCK.bitNot, 'operators_blocks', 'flip bits of %1', [num('A')], 'Number'),
    tooltip:
      'Bitwise NOT: every 0 becomes 1 and every 1 becomes 0 (~ in Verilog). The result is cut to the size of the variable it goes into.',
  },
  {
    ...binop(BLOCK.shiftLeft, '<<'),
    tooltip: 'Shift left: moves the bits up (× 2 for each step).',
  },
  {
    ...binop(BLOCK.shiftRight, '>>'),
    tooltip: 'Shift right: moves the bits down (÷ 2 for each step).',
  },
  {
    ...reporter(
      BLOCK.bitsOf,
      'operators_blocks',
      'bits %1 to %2 of %3',
      [
        { type: 'field_number', name: 'HI', value: 3, min: 0, max: 31, precision: 1 },
        { type: 'field_number', name: 'LO', value: 0, min: 0, max: 31, precision: 1 },
        num('A'),
      ],
      'Number',
    ),
    tooltip: 'A slice of a number: bits HI down to LO, as a smaller number (a[HI:LO] in Verilog).',
  },
  {
    ...reporter(
      BLOCK.bitOf,
      'operators_blocks',
      'bit %1 of %2 is 1?',
      [num('BIT'), num('A')],
      'Boolean',
    ),
    tooltip: 'True when that bit of the number is 1 (bit 0 is the lowest).',
  },
  reporter(BLOCK.and, 'operators_blocks', '%1 and %2', [bool('A'), bool('B')], 'Boolean'),
  reporter(BLOCK.or, 'operators_blocks', '%1 or %2', [bool('A'), bool('B')], 'Boolean'),
  reporter(BLOCK.not, 'operators_blocks', 'not %1', [bool('A')], 'Boolean'),
  reporter(
    BLOCK.random,
    'operators_blocks',
    'pick random %1 to %2',
    [num('FROM'), num('TO')],
    'Number',
  ),
  {
    type: BLOCK.number,
    message0: '%1',
    args0: [{ type: 'field_number', name: 'NUM', value: 0, precision: 1 }],
    output: 'Number',
    style: 'operators_blocks',
  },
  {
    type: BLOCK.decimal,
    message0: '%1',
    args0: [{ type: 'field_number', name: 'NUM', value: 1, min: 0 }],
    output: 'Number',
    style: 'operators_blocks',
  },

  // ---------------------------------------------------------------- Variables
  reporter(
    BLOCK.varGet,
    'variables_blocks',
    '%1',
    [{ type: 'field_variable', name: 'VAR', variable: null }],
    'Number',
  ),
  stack(BLOCK.varSet, 'variables_blocks', 'set %1 to %2', [
    { type: 'field_variable', name: 'VAR', variable: null },
    num('VALUE'),
  ]),
  stack(BLOCK.varChange, 'variables_blocks', 'change %1 by %2', [
    { type: 'field_variable', name: 'VAR', variable: null },
    num('VALUE'),
  ]),
  {
    ...stack(BLOCK.listReplace, 'list_blocks', 'replace item %1 of %2 with %3', [
      num('INDEX'),
      {
        type: 'field_variable',
        name: 'LIST',
        variable: null,
        variableTypes: ['list'],
        defaultType: 'list',
      },
      num('VALUE'),
    ]),
    tooltip: 'Writes one item of the list (item 1 is the first). In hardware, a list is a memory.',
  },
  {
    ...reporter(
      BLOCK.listItem,
      'list_blocks',
      'item %1 of %2',
      [
        num('INDEX'),
        {
          type: 'field_variable',
          name: 'LIST',
          variable: null,
          variableTypes: ['list'],
          defaultType: 'list',
        },
      ],
      'Number',
    ),
    tooltip: 'Reads one item of the list (item 1 is the first). Items outside the list read as 0.',
  },
  {
    ...reporter(
      BLOCK.listLength,
      'list_blocks',
      'length of %1',
      [
        {
          type: 'field_variable',
          name: 'LIST',
          variable: null,
          variableTypes: ['list'],
          defaultType: 'list',
        },
      ],
      'Number',
    ),
    tooltip: 'How many items the list has (fixed when you make it).',
  },
];

const shadowNum = (value: number) => ({ shadow: { type: BLOCK.number, fields: { NUM: value } } });
const shadowDec = (value: number) => ({ shadow: { type: BLOCK.decimal, fields: { NUM: value } } });

/** Name of the toolbox category whose contents are generated from the project's variables. */
export const VARIABLES_CATEGORY_CALLBACK = 'FABRIC_VARIABLES';

/** Blockly toolbox (category style), in Scratch's order. */
export const TOOLBOX = {
  kind: 'categoryToolbox',
  contents: [
    {
      kind: 'category',
      name: 'Events',
      categorystyle: 'events_category',
      contents: [
        { kind: 'block', type: BLOCK.whenFlag },
        { kind: 'block', type: BLOCK.whenButton },
        { kind: 'block', type: BLOCK.whenReceive },
        { kind: 'block', type: BLOCK.broadcast },
      ],
    },
    {
      kind: 'category',
      name: 'Control',
      categorystyle: 'control_category',
      contents: [
        { kind: 'block', type: BLOCK.wait, inputs: { SECONDS: shadowDec(1) } },
        { kind: 'block', type: BLOCK.repeat, inputs: { TIMES: shadowNum(10) } },
        { kind: 'block', type: BLOCK.forever },
        { kind: 'block', type: BLOCK.if },
        { kind: 'block', type: BLOCK.ifElse },
        { kind: 'block', type: BLOCK.waitUntil },
        { kind: 'block', type: BLOCK.repeatUntil },
        { kind: 'block', type: BLOCK.stop },
      ],
    },
    {
      kind: 'category',
      name: 'Lights',
      categorystyle: 'lights_category',
      contents: [
        { kind: 'block', type: BLOCK.ledOnOff },
        { kind: 'block', type: BLOCK.ledToggle },
        { kind: 'block', type: BLOCK.ledSet },
        { kind: 'block', type: BLOCK.ledsShow, inputs: { VALUE: shadowNum(5) } },
        { kind: 'block', type: BLOCK.ledsOff },
      ],
    },
    {
      kind: 'category',
      name: 'Display',
      categorystyle: 'display_category',
      contents: [
        { kind: 'block', type: BLOCK.displayShow, inputs: { VALUE: shadowNum(42) } },
        { kind: 'block', type: BLOCK.displayClear },
      ],
    },
    {
      kind: 'category',
      name: 'Sensing',
      categorystyle: 'sensing_category',
      contents: [
        { kind: 'block', type: BLOCK.buttonPressed },
        { kind: 'block', type: BLOCK.switchOn },
        { kind: 'block', type: BLOCK.ledIsOn },
        { kind: 'block', type: BLOCK.timer },
        { kind: 'block', type: BLOCK.resetTimer },
      ],
    },
    {
      kind: 'category',
      name: 'Operators',
      categorystyle: 'operators_category',
      contents: [
        { kind: 'block', type: BLOCK.add, inputs: { A: shadowNum(0), B: shadowNum(0) } },
        { kind: 'block', type: BLOCK.subtract, inputs: { A: shadowNum(0), B: shadowNum(0) } },
        { kind: 'block', type: BLOCK.multiply, inputs: { A: shadowNum(0), B: shadowNum(0) } },
        { kind: 'block', type: BLOCK.divide, inputs: { A: shadowNum(0), B: shadowNum(1) } },
        { kind: 'block', type: BLOCK.mod, inputs: { A: shadowNum(0), B: shadowNum(2) } },
        { kind: 'block', type: BLOCK.random, inputs: { FROM: shadowNum(1), TO: shadowNum(10) } },
        { kind: 'block', type: BLOCK.lt, inputs: { A: shadowNum(0), B: shadowNum(50) } },
        { kind: 'block', type: BLOCK.eq, inputs: { A: shadowNum(0), B: shadowNum(50) } },
        { kind: 'block', type: BLOCK.gt, inputs: { A: shadowNum(0), B: shadowNum(50) } },
        { kind: 'block', type: BLOCK.le, inputs: { A: shadowNum(0), B: shadowNum(50) } },
        { kind: 'block', type: BLOCK.ne, inputs: { A: shadowNum(0), B: shadowNum(50) } },
        { kind: 'block', type: BLOCK.ge, inputs: { A: shadowNum(0), B: shadowNum(50) } },
        { kind: 'block', type: BLOCK.and },
        { kind: 'block', type: BLOCK.or },
        { kind: 'block', type: BLOCK.not },
        { kind: 'label', text: 'Bits (advanced)' },
        { kind: 'block', type: BLOCK.bitAnd, inputs: { A: shadowNum(0), B: shadowNum(15) } },
        { kind: 'block', type: BLOCK.bitOr, inputs: { A: shadowNum(0), B: shadowNum(1) } },
        { kind: 'block', type: BLOCK.bitXor, inputs: { A: shadowNum(0), B: shadowNum(255) } },
        { kind: 'block', type: BLOCK.bitNot, inputs: { A: shadowNum(0) } },
        { kind: 'block', type: BLOCK.shiftLeft, inputs: { A: shadowNum(1), B: shadowNum(1) } },
        { kind: 'block', type: BLOCK.shiftRight, inputs: { A: shadowNum(128), B: shadowNum(1) } },
        { kind: 'block', type: BLOCK.bitsOf, inputs: { A: shadowNum(0) } },
        { kind: 'block', type: BLOCK.bitOf, inputs: { BIT: shadowNum(0), A: shadowNum(1) } },
      ],
    },
    {
      kind: 'category',
      name: 'Variables',
      categorystyle: 'variables_category',
      custom: VARIABLES_CATEGORY_CALLBACK,
    },
  ],
} as const;

/** Toolbox entries shown in the Variables category for a given variable. */
/** Flyout blocks for one list (shown in the Variables category). */
export function listToolboxBlocks(listId: string) {
  return [
    {
      kind: 'block',
      type: BLOCK.listReplace,
      fields: { LIST: { id: listId } },
      inputs: { INDEX: shadowNum(1), VALUE: shadowNum(0) },
    },
    {
      kind: 'block',
      type: BLOCK.listItem,
      fields: { LIST: { id: listId } },
      inputs: { INDEX: shadowNum(1) },
    },
    { kind: 'block', type: BLOCK.listLength, fields: { LIST: { id: listId } } },
  ];
}

export function variableToolboxBlocks(varId: string) {
  return [
    {
      kind: 'block',
      type: BLOCK.varSet,
      fields: { VAR: { id: varId } },
      inputs: { VALUE: shadowNum(0) },
    },
    {
      kind: 'block',
      type: BLOCK.varChange,
      fields: { VAR: { id: varId } },
      inputs: { VALUE: shadowNum(1) },
    },
    { kind: 'block', type: BLOCK.varGet, fields: { VAR: { id: varId } } },
  ];
}

/** Category styles for a Blockly theme. */
export const CATEGORY_STYLES = Object.fromEntries(
  Object.entries(CATEGORY_COLOURS).map(([id, c]) => [`${id}_category`, { colour: c.primary }]),
);
