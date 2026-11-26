/**
 * Turns a Yosys netlist into a block diagram: components (adders, comparators, multiplexers,
 * registers, memories) connected by buses, laid out left to right with ELK.
 */
import {
  isUserName,
  parseSrc,
  type YosysBit,
  type YosysCell,
  type YosysModule,
} from '@fabric/core';

export interface DpPort {
  id: string;
  name: string;
  side: 'WEST' | 'EAST' | 'SOUTH';
  /** Constant connected to this input, shown next to the port. */
  constant?: string;
}

export interface DpNode {
  id: string;
  kind: 'input' | 'output' | 'cell';
  /** Yosys cell type ($add, $dff...) or 'port'. */
  type: string;
  label: string;
  detail: string;
  ports: DpPort[];
  src: { file: string; line: number } | null;
  width: number;
  height: number;
  shape: 'box' | 'mux' | 'op' | 'reg' | 'mem' | 'port';
}

export interface DpEdge {
  id: string;
  source: string;
  sourcePort: string;
  target: string;
  targetPort: string;
  /** Bits carried, in the driver's numbering (for reading live values). */
  bits: YosysBit[];
  label: string;
}

export interface DpGraph {
  nodes: DpNode[];
  edges: DpEdge[];
  truncated: boolean;
}

const OP_LABEL: Record<string, string> = {
  $add: '+',
  $sub: '−',
  $mul: '×',
  $div: '÷',
  $mod: 'mod',
  $divfloor: '÷',
  $modfloor: 'mod',
  $pow: '**',
  $eq: '==',
  $eqx: '===',
  $ne: '!=',
  $nex: '!==',
  $lt: '<',
  $le: '≤',
  $gt: '>',
  $ge: '≥',
  $and: '&',
  $or: '|',
  $xor: '^',
  $xnor: '~^',
  $not: '~',
  $neg: '−',
  $pos: '+',
  $logic_not: '!',
  $logic_and: '&&',
  $logic_or: '||',
  $reduce_and: '&…',
  $reduce_or: '|…',
  $reduce_xor: '^…',
  $reduce_xnor: '~^…',
  $reduce_bool: '≠0',
  $shl: '<<',
  $shr: '>>',
  $sshl: '<<<',
  $sshr: '>>>',
  $shift: '>>',
  $shiftx: '[ ]',
  $bmux: 'MUX',
  $demux: 'DEMUX',
  $concat: '{ , }',
  $slice: '[:]',
  $bwmux: 'MUX',
};

const REG = /^\$(dff|dffe|sdff|sdffe|sdffce|adff|adffe|dffsr|dffsre|aldff|aldffe)$/;

function cellShape(type: string): DpNode['shape'] {
  if (type === '$mux' || type === '$pmux' || type === '$bmux' || type === '$bwmux') return 'mux';
  if (REG.test(type)) return 'reg';
  if (type === '$mem_v2' || type === '$mem') return 'mem';
  if (OP_LABEL[type]) return 'op';
  return 'box';
}

function describeConst(bits: YosysBit[]): string | null {
  if (!bits.every((b) => b === '0' || b === '1' || b === 'x' || b === 'z')) return null;
  if (bits.some((b) => b === 'x' || b === 'z')) return `${bits.length}'bx`;
  let v = 0n;
  for (let i = bits.length - 1; i >= 0; i--) v = (v << 1n) | (bits[i] === '1' ? 1n : 0n);
  return v.toString();
}

function isOutputPort(cell: YosysCell, port: string): boolean {
  const dir = cell.port_directions?.[port];
  if (dir) return dir === 'output';
  return port === 'Y' || port === 'Q' || port === 'RD_DATA';
}

/** Builds the diagram graph. Designs with more than `limit` cells are cut off. */
export function buildDatapath(module: YosysModule, limit = 250): DpGraph {
  const nodes: DpNode[] = [];
  const edges: DpEdge[] = [];
  /** bit → [node id, port id, bit index in that port] of its driver */
  const driver = new Map<number, { node: string; port: string; index: number; bits: YosysBit[] }>();
  const netName = new Map<number, { name: string; index: number; width: number }>();
  for (const [name, net] of Object.entries(module.netnames)) {
    if (!isUserName(name) || net.hide_name) continue;
    net.bits.forEach((b, i) => {
      if (typeof b === 'number' && !netName.has(b))
        netName.set(b, { name, index: i, width: net.bits.length });
    });
  }

  for (const [name, port] of Object.entries(module.ports)) {
    if (name === 'clk') continue; // registers show the clock with their ▲ symbol
    const id = `port:${name}`;
    const input = port.direction === 'input';
    nodes.push({
      id,
      kind: input ? 'input' : 'output',
      type: 'port',
      label: name,
      detail: `${port.direction} [${port.bits.length}]`,
      ports: [{ id: `${id}:p`, name: '', side: input ? 'EAST' : 'WEST' }],
      src: null,
      width: Math.max(60, name.length * 8 + 20),
      height: 28,
      shape: 'port',
    });
    if (input)
      port.bits.forEach((b, i) => {
        if (typeof b === 'number')
          driver.set(b, { node: id, port: `${id}:p`, index: i, bits: port.bits });
      });
  }

  const cells = Object.entries(module.cells).filter(
    ([, c]) => !['$print', '$check', '$scopeinfo'].includes(c.type),
  );
  const truncated = cells.length > limit;
  for (const [name, cell] of cells.slice(0, limit)) {
    const id = `cell:${name}`;
    const shape = cellShape(cell.type);
    const ports: DpPort[] = [];
    for (const [port, bits] of Object.entries(cell.connections)) {
      const out = isOutputPort(cell, port);
      if (!out && bits.length === 0) continue;
      const constant = out ? null : describeConst(bits);
      const side = out
        ? 'EAST'
        : port === 'CLK' || port === 'WR_CLK' || port === 'RD_CLK'
          ? 'SOUTH'
          : 'WEST';
      if (side === 'SOUTH') continue; // the clock is implied by the register symbol
      ports.push({
        id: `${id}:${port}`,
        name: port,
        side,
        ...(constant !== null ? { constant } : {}),
      });
      if (out)
        bits.forEach((b, i) => {
          if (typeof b === 'number')
            driver.set(b, { node: id, port: `${id}:${port}`, index: i, bits });
        });
    }
    const width =
      cell.connections.Y?.length ??
      cell.connections.Q?.length ??
      cell.connections.RD_DATA?.length ??
      1;
    const label =
      shape === 'reg'
        ? 'REG'
        : shape === 'mem'
          ? `RAM ${String(cell.parameters.MEMID ?? '').replace(/^\\/, '')}`
          : (OP_LABEL[cell.type] ?? cell.type.replace(/^\$/, ''));
    const inputs = ports.filter((p) => p.side === 'WEST').length;
    nodes.push({
      id,
      kind: 'cell',
      type: cell.type,
      label,
      detail: `${cell.type} · ${width} bit${width === 1 ? '' : 's'}${isUserName(name) ? ` · ${name}` : ''}`,
      ports,
      src: parseSrc(cell.attributes.src),
      width: shape === 'op' ? 56 : shape === 'mux' ? 44 : shape === 'mem' ? 110 : 80,
      height: Math.max(shape === 'op' ? 44 : 50, inputs * 18 + 12),
      shape,
    });
  }

  // Edges: for each input port (cells and module outputs), one edge per distinct driver.
  const addEdges = (target: string, targetPort: string, bits: YosysBit[]) => {
    const groups = new Map<string, { source: string; sourcePort: string; bits: YosysBit[] }>();
    for (const b of bits) {
      if (typeof b !== 'number') continue;
      const d = driver.get(b);
      if (!d) continue;
      const key = d.port;
      const g = groups.get(key) ?? { source: d.node, sourcePort: d.port, bits: [] };
      g.bits.push(b);
      groups.set(key, g);
    }
    for (const g of groups.values()) {
      const named = netName.get(g.bits[0] as number);
      let label = '';
      if (named) {
        const whole = g.bits.length === named.width;
        label = whole
          ? named.name
          : g.bits.length === 1
            ? `${named.name}[${named.index}]`
            : `${named.name}[${named.index + g.bits.length - 1}:${named.index}]`;
      } else if (g.bits.length > 1) label = `[${g.bits.length}]`;
      edges.push({
        id: `e${edges.length}`,
        source: g.source,
        sourcePort: g.sourcePort,
        target,
        targetPort,
        bits: g.bits,
        label,
      });
    }
  };
  for (const node of nodes) {
    if (node.kind === 'output') {
      const name = node.id.slice(5);
      addEdges(node.id, `${node.id}:p`, module.ports[name]!.bits);
    } else if (node.kind === 'cell') {
      const cell = module.cells[node.id.slice(5)]!;
      for (const p of node.ports)
        if (p.side === 'WEST' && !p.constant)
          addEdges(node.id, p.id, cell.connections[p.name] ?? []);
    }
  }
  const ids = new Set(nodes.map((n) => n.id));
  return { nodes, edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)), truncated };
}

export interface DpLayout {
  nodes: Map<string, { x: number; y: number; ports: Map<string, { x: number; y: number }> }>;
  edges: Map<string, { points: { x: number; y: number }[] }>;
  width: number;
  height: number;
}

interface ElkNode {
  id: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  ports?: { id: string; x?: number; y?: number }[];
  edges?: {
    id: string;
    sections?: {
      startPoint: { x: number; y: number };
      endPoint: { x: number; y: number };
      bendPoints?: { x: number; y: number }[];
    }[];
  }[];
  children?: ElkNode[];
}

/** Lays the graph out with ELK (layered, left to right, orthogonal wires). */
export async function layoutDatapath(graph: DpGraph): Promise<DpLayout> {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const elk = new ELK();
  const root = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.spacing.nodeNodeBetweenLayers': '50',
      'elk.spacing.nodeNode': '24',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.portConstraints': 'FIXED_SIDE',
    },
    children: graph.nodes.map((n) => ({
      id: n.id,
      width: n.width,
      height: n.height,
      layoutOptions: { 'elk.portConstraints': 'FIXED_SIDE' },
      ports: n.ports.map((p) => ({
        id: p.id,
        width: 4,
        height: 4,
        layoutOptions: { 'elk.port.side': p.side },
      })),
    })),
    edges: graph.edges.map((e) => ({ id: e.id, sources: [e.sourcePort], targets: [e.targetPort] })),
  };
  const out = (await elk.layout(root)) as ElkNode;
  const nodes: DpLayout['nodes'] = new Map();
  for (const c of out.children ?? []) {
    const ports = new Map<string, { x: number; y: number }>();
    for (const p of c.ports ?? [])
      ports.set(p.id, { x: (c.x ?? 0) + (p.x ?? 0) + 2, y: (c.y ?? 0) + (p.y ?? 0) + 2 });
    nodes.set(c.id, { x: c.x ?? 0, y: c.y ?? 0, ports });
  }
  const edges: DpLayout['edges'] = new Map();
  for (const e of out.edges ?? []) {
    const s = e.sections?.[0];
    if (!s) continue;
    edges.set(e.id, { points: [s.startPoint, ...(s.bendPoints ?? []), s.endPoint] });
  }
  return { nodes, edges, width: out.width ?? 800, height: out.height ?? 600 };
}
