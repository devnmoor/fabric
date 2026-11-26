import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import dagre from '@dagrejs/dagre';
import type { FsmGraph, FsmGraphState } from '@fabric/core';

export type Positions = Record<string, { x: number; y: number }>;

interface Props {
  graph: FsmGraph;
  /** State to highlight (the one the machine is in now). */
  active?: string | null;
  /** Saved positions (from dragging). */
  positions?: Positions;
  onPositionsChange?(positions: Positions): void;
  onStateClick?(state: FsmGraphState): void;
  onTransitionClick?(id: string): void;
  onBackgroundDoubleClick?(at: { x: number; y: number }): void;
  /** Drag from a state with Shift held (or in connect mode) to make a transition. */
  onConnect?(from: string, to: string): void;
  connectMode?: boolean;
  selected?: string | null;
  height?: number;
}

const NODE_H = 44;
const nodeWidth = (label: string) => Math.min(240, Math.max(70, label.length * 7.2 + 28));

/** Lays out states with dagre (top to bottom), then applies dragged positions. */
function layout(graph: FsmGraph, saved: Positions | undefined): Positions {
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: 'TB', nodesep: 50, ranksep: 70, marginx: 30, marginy: 30 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const s of graph.states) g.setNode(s.id, { width: nodeWidth(s.label), height: NODE_H });
  for (const t of graph.transitions)
    if (t.from !== t.to && g.hasNode(t.from) && g.hasNode(t.to))
      g.setEdge(
        t.from,
        t.to,
        { label: t.label, width: Math.min(160, t.label.length * 6), height: 14 },
        t.id,
      );
  dagre.layout(g);
  const out: Positions = {};
  for (const s of graph.states) {
    const n = g.node(s.id);
    out[s.id] = saved?.[s.id] ?? { x: n?.x ?? 0, y: n?.y ?? 0 };
  }
  return out;
}

/** Point where the line from the ellipse center toward (tx, ty) leaves the ellipse. */
function clip(cx: number, cy: number, rx: number, ry: number, tx: number, ty: number) {
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const k = 1 / Math.sqrt((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry));
  return { x: cx + dx * k, y: cy + dy * k };
}

/** An interactive state-transition diagram (pan, zoom, drag states, click to inspect). */
export function FsmDiagram({
  graph,
  active = null,
  positions: saved,
  onPositionsChange,
  onStateClick,
  onTransitionClick,
  onBackgroundDoubleClick,
  onConnect,
  connectMode = false,
  selected = null,
  height = 420,
}: Props) {
  const base = useMemo(() => layout(graph, saved), [graph, saved]);
  const [pos, setPos] = useState<Positions>(base);
  useEffect(() => setPos(base), [base]);
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<{ x: number; y: number; scale: number } | null>(null);
  const drag = useRef<
    | { kind: 'node'; id: string; dx: number; dy: number; moved: boolean }
    | { kind: 'pan'; x: number; y: number; vx: number; vy: number }
    | { kind: 'connect'; from: string }
    | null
  >(null);
  const [connecting, setConnecting] = useState<{ from: string; x: number; y: number } | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  // Fit the diagram when the graph changes.
  const bounds = useMemo(() => {
    const xs = graph.states.map((s) => pos[s.id]?.x ?? 0);
    const ys = graph.states.map((s) => pos[s.id]?.y ?? 0);
    if (!xs.length) return { x: 0, y: 0, w: 400, h: 300 };
    const minX = Math.min(...xs) - 140;
    const minY = Math.min(...ys) - 80;
    return { x: minX, y: minY, w: Math.max(...xs) - minX + 140, h: Math.max(...ys) - minY + 80 };
  }, [graph, pos]);
  useEffect(() => setView(null), [graph.id]);
  const vb = view
    ? { x: view.x, y: view.y, w: bounds.w / view.scale, h: bounds.h / view.scale }
    : bounds;

  const toWorld = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    const scale = Math.min(r.width / vb.w, r.height / vb.h);
    const ox = (r.width - vb.w * scale) / 2;
    const oy = (r.height - vb.h * scale) / 2;
    return {
      x: vb.x + (e.clientX - r.left - ox) / scale,
      y: vb.y + (e.clientY - r.top - oy) / scale,
    };
  };

  const byId = new Map(graph.states.map((s) => [s.id, s]));
  // Merge parallel transitions with the same direction into one arrow.
  const edges = useMemo(() => {
    const map = new Map<
      string,
      { id: string; from: string; to: string; labels: string[]; ids: string[] }
    >();
    for (const t of graph.transitions) {
      const key = `${t.from}>${t.to}`;
      const e = map.get(key) ?? { id: t.id, from: t.from, to: t.to, labels: [], ids: [] };
      if (t.label) e.labels.push(t.label);
      e.ids.push(t.id);
      map.set(key, e);
    }
    return [...map.values()];
  }, [graph]);
  const hasReverse = (from: string, to: string) =>
    edges.some((e) => e.from === to && e.to === from);

  const onPointerDownNode = (e: ReactPointerEvent, id: string) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    if (onConnect && (connectMode || e.shiftKey)) {
      drag.current = { kind: 'connect', from: id };
      const w = toWorld(e);
      setConnecting({ from: id, ...w });
      return;
    }
    const w = toWorld(e);
    const p = pos[id]!;
    drag.current = { kind: 'node', id, dx: w.x - p.x, dy: w.y - p.y, moved: false };
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'node') {
      const w = toWorld(e);
      d.moved = true;
      setPos((p) => ({ ...p, [d.id]: { x: w.x - d.dx, y: w.y - d.dy } }));
    } else if (d.kind === 'pan') {
      const r = svg.current!.getBoundingClientRect();
      const scale = Math.min(r.width / vb.w, r.height / vb.h);
      setView({
        x: d.vx - (e.clientX - d.x) / scale,
        y: d.vy - (e.clientY - d.y) / scale,
        scale: view?.scale ?? 1,
      });
    } else {
      setConnecting((c) => (c ? { ...c, ...toWorld(e) } : c));
    }
  };

  const onPointerUp = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'node') {
      if (d.moved) onPositionsChange?.(pos);
      else {
        const s = byId.get(d.id);
        if (s) onStateClick?.(s);
      }
    } else if (d.kind === 'connect') {
      setConnecting(null);
      const w = toWorld(e);
      const target = graph.states.find((s) => {
        const p = pos[s.id]!;
        const rx = nodeWidth(s.label) / 2;
        return ((w.x - p.x) / rx) ** 2 + ((w.y - p.y) / (NODE_H / 2)) ** 2 <= 1.3;
      });
      if (target) onConnect?.(d.from, target.id);
    }
  };

  const edgeGeometry = (from: string, to: string) => {
    const a = pos[from];
    const b = pos[to];
    const sa = byId.get(from);
    const sb = byId.get(to);
    if (!a || !b || !sa || !sb) return null;
    const ra = nodeWidth(sa.label) / 2;
    const rb = nodeWidth(sb.label) / 2;
    if (from === to) {
      // Self loop on the left side of the state, with its label further left.
      const x = a.x - ra;
      const y = a.y;
      return {
        d: `M ${x + 4} ${y - 10} C ${x - 46} ${y - 40}, ${x - 46} ${y + 40}, ${x + 4} ${y + 10}`,
        label: {
          x:
            x -
            40 -
            Math.min(
              150,
              (graph.transitions.find((t) => t.from === from && t.to === from)?.label.length ?? 0) *
                3.1,
            ),
          y,
        },
      };
    }
    const bend = hasReverse(from, to) ? 28 : 0;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    const cx = mx + nx * bend;
    const cy = my + ny * bend;
    const p0 = clip(a.x, a.y, ra, NODE_H / 2, cx, cy);
    const p1 = clip(b.x, b.y, rb + 3, NODE_H / 2 + 3, cx, cy);
    return {
      d: `M ${p0.x} ${p0.y} Q ${cx} ${cy} ${p1.x} ${p1.y}`,
      label: { x: (p0.x + 2 * cx + p1.x) / 4, y: (p0.y + 2 * cy + p1.y) / 4 },
    };
  };

  const initial = graph.initial ? pos[graph.initial] : null;
  const initialState = graph.initial ? byId.get(graph.initial) : null;

  return (
    <svg
      ref={svg}
      className={`fsm-diagram ${connectMode ? 'connect-mode' : ''}`}
      viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
      style={{ height }}
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture?.(e.pointerId);
        drag.current = { kind: 'pan', x: e.clientX, y: e.clientY, vx: vb.x, vy: vb.y };
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onDoubleClick={(e) => onBackgroundDoubleClick?.(toWorld(e))}
      onWheel={(e) => {
        const scale = Math.max(0.3, Math.min(4, (view?.scale ?? 1) * (e.deltaY < 0 ? 1.15 : 0.87)));
        const w = toWorld(e);
        const nw = bounds.w / scale;
        const nh = bounds.h / scale;
        setView({
          x: w.x - (w.x - vb.x) * (nw / vb.w),
          y: w.y - (w.y - vb.y) * (nh / vb.h),
          scale,
        });
      }}
      role="img"
      aria-label={`State diagram: ${graph.title}`}
    >
      <defs>
        <marker
          id="fsm-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#6b6a80" />
        </marker>
        <marker
          id="fsm-arrow-hot"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#5b3cc4" />
        </marker>
      </defs>
      {initial && initialState && (
        <path
          d={`M ${initial.x + nodeWidth(initialState.label) / 2 + 36} ${initial.y - 26} L ${initial.x + nodeWidth(initialState.label) / 2 - 2} ${initial.y - 6}`}
          className="fsm-edge"
          markerEnd="url(#fsm-arrow)"
        />
      )}
      {edges.map((e) => {
        const geo = edgeGeometry(e.from, e.to);
        if (!geo) return null;
        const hot = hover === e.id || selected === e.id || e.ids.includes(selected ?? '');
        const fromActive = active === e.from;
        const label = e.labels.join('  |  ');
        const short = label.length > 46 ? `${label.slice(0, 44)}…` : label;
        return (
          <g
            key={`${e.from}>${e.to}`}
            className={`fsm-edge-group ${hot ? 'hot' : ''} ${fromActive ? 'from-active' : ''}`}
            onPointerEnter={() => setHover(e.id)}
            onPointerLeave={() => setHover(null)}
            onPointerDown={(ev) => ev.stopPropagation()}
            onClick={() => onTransitionClick?.(e.ids[0]!)}
          >
            <path d={geo.d} className="fsm-edge-hit" />
            <path
              d={geo.d}
              className="fsm-edge"
              markerEnd={`url(#${hot || fromActive ? 'fsm-arrow-hot' : 'fsm-arrow'})`}
            />
            {short && (
              <g transform={`translate(${geo.label.x} ${geo.label.y})`}>
                <title>{label}</title>
                <rect
                  x={-short.length * 3.1 - 4}
                  y={-9}
                  width={short.length * 6.2 + 8}
                  height={18}
                  rx={4}
                  className="fsm-label-bg"
                />
                <text className="fsm-label" textAnchor="middle" dominantBaseline="central">
                  {short}
                </text>
              </g>
            )}
          </g>
        );
      })}
      {graph.states.map((s) => {
        const p = pos[s.id];
        if (!p) return null;
        const w = nodeWidth(s.label);
        const label = s.label.length > 32 ? `${s.label.slice(0, 31)}…` : s.label;
        return (
          <g
            key={s.id}
            transform={`translate(${p.x} ${p.y})`}
            className={`fsm-node ${active === s.id ? 'active' : ''} ${s.unreachable ? 'unreachable' : ''} ${selected === s.id ? 'selected' : ''}`}
            onPointerDown={(e) => onPointerDownNode(e, s.id)}
          >
            <title>
              {[s.label, s.detail, s.unreachable ? 'Never reached' : ''].filter(Boolean).join('\n')}
            </title>
            <ellipse rx={w / 2} ry={NODE_H / 2} />
            {s.id === graph.initial && (
              <ellipse rx={w / 2 - 4} ry={NODE_H / 2 - 4} className="fsm-initial-ring" />
            )}
            <text textAnchor="middle" dominantBaseline="central">
              {label}
            </text>
          </g>
        );
      })}
      {connecting && pos[connecting.from] && (
        <line
          x1={pos[connecting.from]!.x}
          y1={pos[connecting.from]!.y}
          x2={connecting.x}
          y2={connecting.y}
          className="fsm-edge connecting"
          markerEnd="url(#fsm-arrow-hot)"
        />
      )}
    </svg>
  );
}
