import type { Diagnostic } from '../compiler/diagnostics.js';
import type { FsmProgram } from '../compiler/fsm.js';
import type { BoardId } from '../project.js';

export type FpgaFamily = 'ice40' | 'gowin';

export interface BoardPin {
  pin: string;
  activeLow: boolean;
  label: string;
}

export interface Board {
  id: BoardId;
  name: string;
  vendor: string;
  family: FpgaFamily;
  /** Chip name shown to students. */
  chip: string;
  clockHz: number;
  clockPin: string;
  /** Fabric LED n is driven onto `leds[n]` (if it exists). */
  leds: BoardPin[];
  buttons: BoardPin[];
  switches: BoardPin[];
  hasDisplay: boolean;
  /** Logic cells available, for the chip meter. */
  logicCells: number;
  /** Extra arguments for nextpnr (device and package). */
  nextpnrArgs: string[];
  /** For Gowin: the `gowin_pack` device name. */
  packDevice?: string;
  bitstreamExtension: '.bin' | '.fs';
  /** Command that programs the board from a terminal. `{file}` is replaced with the bitstream name. */
  flashCommands: { tool: string; command: string; url: string }[];
  /** Price and where to buy, for the board picker. */
  approxPriceUsd: number;
  infoUrl: string;
  experimental?: boolean;
  notes?: string;
}

export const BOARDS: Record<BoardId, Board> = {
  icebreaker: {
    id: 'icebreaker',
    name: 'iCEBreaker',
    vendor: '1BitSquared',
    family: 'ice40',
    chip: 'Lattice iCE40UP5K',
    clockHz: 12_000_000,
    clockPin: '35',
    leds: [
      { pin: '37', activeLow: true, label: 'green LED (main board)' },
      { pin: '11', activeLow: true, label: 'red LED (main board)' },
      { pin: '26', activeLow: false, label: 'break-off LED1 (red, center)' },
      { pin: '27', activeLow: false, label: 'break-off LED2' },
      { pin: '25', activeLow: false, label: 'break-off LED3' },
      { pin: '23', activeLow: false, label: 'break-off LED4' },
      { pin: '21', activeLow: false, label: 'break-off LED5' },
    ],
    buttons: [
      { pin: '10', activeLow: true, label: 'user button (main board)' },
      { pin: '20', activeLow: false, label: 'break-off BTN1' },
      { pin: '19', activeLow: false, label: 'break-off BTN2' },
      { pin: '18', activeLow: false, label: 'break-off BTN3' },
    ],
    switches: [],
    hasDisplay: false,
    logicCells: 5280,
    nextpnrArgs: ['--up5k', '--package', 'sg48'],
    bitstreamExtension: '.bin',
    flashCommands: [
      { tool: 'iceprog', command: 'iceprog {file}', url: 'https://github.com/YosysHQ/icestorm' },
      {
        tool: 'openFPGALoader',
        command: 'openFPGALoader -b ice40_generic {file}',
        url: 'https://github.com/trabucayre/openFPGALoader',
      },
    ],
    approxPriceUsd: 69,
    infoUrl: 'https://github.com/icebreaker-fpga/icebreaker',
    notes: 'LEDs 2–6 and buttons 1–3 are on the break-off PMOD, which ships attached.',
  },
  icestick: {
    id: 'icestick',
    name: 'iCEstick',
    vendor: 'Lattice',
    family: 'ice40',
    chip: 'Lattice iCE40HX1K',
    clockHz: 12_000_000,
    clockPin: '21',
    leds: [
      { pin: '99', activeLow: false, label: 'D1' },
      { pin: '98', activeLow: false, label: 'D2' },
      { pin: '97', activeLow: false, label: 'D3' },
      { pin: '96', activeLow: false, label: 'D4' },
      { pin: '95', activeLow: false, label: 'D5 (green, center)' },
    ],
    buttons: [],
    switches: [],
    hasDisplay: false,
    logicCells: 1280,
    nextpnrArgs: ['--hx1k', '--package', 'tq144'],
    bitstreamExtension: '.bin',
    flashCommands: [
      { tool: 'iceprog', command: 'iceprog {file}', url: 'https://github.com/YosysHQ/icestorm' },
      {
        tool: 'openFPGALoader',
        command: 'openFPGALoader -b ice40_generic {file}',
        url: 'https://github.com/trabucayre/openFPGALoader',
      },
    ],
    approxPriceUsd: 49,
    infoUrl: 'https://www.latticesemi.com/icestick',
    notes: 'Small chip with 5 LEDs and no buttons.',
  },
  tangnano9k: {
    id: 'tangnano9k',
    name: 'Tang Nano 9K',
    vendor: 'Sipeed',
    family: 'gowin',
    chip: 'Gowin GW1NR-9',
    clockHz: 27_000_000,
    clockPin: '52',
    leds: ['10', '11', '13', '14', '15', '16'].map((pin, i) => ({
      pin,
      activeLow: true,
      label: `LED${i}`,
    })),
    buttons: [
      { pin: '3', activeLow: true, label: 'S1' },
      { pin: '4', activeLow: true, label: 'S2' },
    ],
    switches: [],
    hasDisplay: false,
    logicCells: 8640,
    nextpnrArgs: ['--device', 'GW1NR-LV9QN88PC6/I5', '--vopt', 'family=GW1N-9C'],
    packDevice: 'GW1N-9C',
    bitstreamExtension: '.fs',
    flashCommands: [
      {
        tool: 'openFPGALoader',
        command: 'openFPGALoader -b tangnano9k {file}',
        url: 'https://github.com/trabucayre/openFPGALoader',
      },
    ],
    approxPriceUsd: 25,
    infoUrl: 'https://wiki.sipeed.com/hardware/en/tang/Tang-Nano-9K/Nano-9K.html',
    experimental: true,
    notes:
      'Experimental: place-and-route is tested, but packing the bitstream downloads extra Python packages on first use.',
  },
};

export function getBoard(id: BoardId): Board {
  return BOARDS[id];
}

/** Problems that only show up on a particular board (missing LEDs, buttons, ...). */
export function boardDiagnostics(program: FsmProgram, board: Board): Diagnostic[] {
  const out: Diagnostic[] = [];
  const missing = (used: boolean[], have: number, what: string) => {
    const list = used.map((u, i) => (u && i >= have ? i : -1)).filter((i) => i >= 0);
    if (list.length === 0) return;
    out.push({
      severity: 'warning',
      code: 'board-missing-io',
      message:
        have === 0
          ? `The ${board.name} has no ${what}s, so ${what}s ${list.join(', ')} won't do anything on the real board.`
          : `The ${board.name} only has ${what}s 0–${have - 1}, so ${what} ${list.join(', ')} won't do anything on the real board.`,
    });
  };
  missing(program.uses.leds, board.leds.length, 'LED');
  missing(program.uses.buttons, board.buttons.length, 'button');
  missing(program.uses.switches, board.switches.length, 'switch');
  if (program.uses.display && !board.hasDisplay) {
    out.push({
      severity: 'warning',
      code: 'board-no-display',
      message: `The ${board.name} has no 4-digit display, so display blocks only work in the simulator.`,
    });
  }
  return out;
}

/** Name of the generated board wrapper module (and its file, `fabric_board.v`). */
export const BOARD_TOP = 'fabric_board';

/** The design the board wrapper instantiates: the block program, or an HDL top module. */
export interface WrappedDesign {
  module: string;
  /** Ports the module declares (by name, see `BOARD_PORTS`) and their widths. */
  ports: { name: string; direction: 'input' | 'output'; width: number }[];
  /** Whether to set the module's `CLK_HZ` parameter to the board clock. */
  clockParam: boolean;
}

const FABRIC_CORE: WrappedDesign = {
  module: 'fabric_core',
  ports: [
    { name: 'clk', direction: 'input', width: 1 },
    { name: 'btn', direction: 'input', width: 4 },
    { name: 'sw', direction: 'input', width: 4 },
    { name: 'led', direction: 'output', width: 8 },
    { name: 'display_value', direction: 'output', width: 32 },
    { name: 'display_on', direction: 'output', width: 1 },
  ],
  clockParam: false,
};

/** The `fabric_board` Verilog module that connects a design to the board's pins. */
export function boardTopVerilog(board: Board, design: WrappedDesign = FABRIC_CORE): string {
  const ports: { decl: string; comment: string }[] = [
    { decl: 'input  wire CLK', comment: `${board.clockHz / 1e6} MHz clock` },
  ];
  board.buttons.forEach((b, i) => ports.push({ decl: `input  wire BTN${i}`, comment: b.label }));
  board.switches.forEach((s, i) => ports.push({ decl: `input  wire SW${i}`, comment: s.label }));
  board.leds.forEach((l, i) => ports.push({ decl: `output wire LED${i}`, comment: l.label }));

  const bit = (pins: BoardPin[], prefix: string, i: number) => {
    const p = pins[i];
    if (!p) return "1'b0";
    return p.activeLow ? `~${prefix}${i}` : `${prefix}${i}`;
  };
  const btn = [3, 2, 1, 0].map((i) => bit(board.buttons, 'BTN', i)).join(', ');
  const sw = [3, 2, 1, 0].map((i) => bit(board.switches, 'SW', i)).join(', ');
  const has = (name: string) => design.ports.find((p) => p.name === name);
  const connect = (name: string, full: number, expr: string) => {
    const p = has(name);
    if (!p) return null;
    return `    .${name}(${p.width === full ? expr : `${expr}[${p.width - 1}:0]`})`;
  };
  const connections = [
    has('clk') ? '    .clk(CLK)' : null,
    connect('btn', 4, 'btn'),
    connect('sw', 4, 'sw'),
    connect('led', 8, 'led'),
    has('display_value') ? '    .display_value()' : null,
    has('display_on') ? '    .display_on()' : null,
  ].filter((c): c is string => c !== null);
  const params = design.clockParam ? ` #(.CLK_HZ(${board.clockHz}))` : '';

  const lines = [
    `// Board wrapper for the ${board.name} (${board.chip}, ${(board.clockHz / 1e6).toString()} MHz clock).`,
    '// Generated by Fabric.',
    '`default_nettype none',
    '',
    `module ${BOARD_TOP} (`,
    ports
      .map((p, i) => `  ${p.decl}${i < ports.length - 1 ? ',' : ''}  // ${p.comment}`)
      .join('\n'),
    ');',
    `  wire [3:0] btn = {${btn}};`,
    `  wire [3:0] sw = {${sw}};`,
    '  wire [7:0] led;',
    ...(has('led') && has('led')!.width < 8
      ? [`  assign led[7:${has('led')!.width}] = 0;`]
      : has('led')
        ? []
        : ['  assign led = 0;']),
    `  ${design.module}${params} u_design (`,
    connections.join(',\n'),
    '  );',
    ...board.leds.map((l, i) => `  assign LED${i} = ${l.activeLow ? '~' : ''}led[${i}];`),
    'endmodule',
    '',
    '`default_nettype wire',
    '',
  ];
  return lines.join('\n');
}

/** Pin constraints (`.pcf` for iCE40, `.cst` for Gowin). */
export function boardConstraints(board: Board): { filename: string; text: string } {
  const pins: [string, string, boolean][] = [['CLK', board.clockPin, true]];
  board.buttons.forEach((b, i) => pins.push([`BTN${i}`, b.pin, true]));
  board.switches.forEach((s, i) => pins.push([`SW${i}`, s.pin, true]));
  board.leds.forEach((l, i) => pins.push([`LED${i}`, l.pin, false]));
  if (board.family === 'ice40') {
    return {
      filename: 'board.pcf',
      text: `# ${board.name} pins (generated by Fabric)\n${pins
        .map(([name, pin]) => `set_io -nowarn ${name} ${pin}`)
        .join('\n')}\n`,
    };
  }
  return {
    filename: 'board.cst',
    text: `// ${board.name} pins (generated by Fabric)\n${pins
      .map(([name, pin, isInput]) => {
        const type = name === 'CLK' ? 'LVCMOS33' : 'LVCMOS18';
        const extra = isInput ? 'PULL_MODE=UP' : 'PULL_MODE=UP DRIVE=8';
        return `IO_LOC "${name}" ${pin};\nIO_PORT "${name}" IO_TYPE=${type} ${extra};`;
      })
      .join('\n')}\n`,
  };
}
