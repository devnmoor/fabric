import { useEffect, useMemo, useRef, useState } from 'react';
import type { YosysBit } from '@fabric/core';
import type { DpGraph, DpLayout, DpNode } from './datapath';

interface Props {
  graph: DpGraph;
  layout: DpLayout;
  /** Live bit values (0, 1, 2 = unknown), or null when there's no simulation. */
  bitValue: ((bit: YosysBit) => number) | null;
  /** Changes whenever values may have changed (forces a redraw). */
  version: number;
  onNodeClick?(node: DpNode): void;
  height?: number;
}

function value(bits: YosysBit[], bitValue: (bit: YosysBit) => number): string {
  let v = 0n;
  for (let i = bits.length - 1; i >= 0; i--) {
    const b = bitValue(bits[i]!);
    if (b === 2) return 'x';
    v = (v << 1n) | BigInt(b);
  }
  return bits.length > 4 ? `0x${v.toString(16)}` : v.toString();
}

/** Draws a datapath with live values on the wires. Pan by dragging, zoom with the wheel. */
export function DatapathDiagram({
  graph,
  layout,
  bitValue,
  version,
  onNodeClick,
  height = 480,
}: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState({ x: -20, y: -20, scale: 1 });
  const [hover, setHover] = useState<string | null>(null);
  const pan = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  useEffect(() => setView({ x: -20, y: -20, scale: 1 }), [graph]);
  const vw = (layout.width + 40) / view.scale;
  const vh = (layout.height + 40) / view.scale;

  const values = useMemo(() => {
    if (!bitValue) return null;
    const map = new Map<string, string>();
    for (const e of graph.edges) map.set(e.id, value(e.bits, bitValue));
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, bitValue, version]);

  const hoverNode = hover?.startsWith('n:') ? hover.slice(2) : null;

  return (
    <svg
      ref={svg}
      className="dp-diagram"
      viewBox={`${view.x} ${view.y} ${vw} ${vh}`}
      style={{ height }}
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture?.(e.pointerId);
        pan.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
      }}
      onPointerMove={(e) => {
        const p = pan.current;
        if (!p) return;
        const r = svg.current!.getBoundingClientRect();
        const k = Math.max(vw / r.width, vh / r.height);
        setView((v) => ({
          ...v,
          x: p.vx - (e.clientX - p.x) * k,
          y: p.vy - (e.clientY - p.y) * k,
        }));
      }}
      onPointerUp={() => (pan.current = null)}
      onWheel={(e) => {
        const scale = Math.max(0.15, Math.min(4, view.scale * (e.deltaY < 0 ? 1.15 : 0.87)));
        setView((v) => ({ ...v, scale }));
      }}
      role="img"
      aria-label="Datapath diagram"
    >
      <defs>
        <marker
          id="dp-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#8a88a0" />
        </marker>
      </defs>
      {graph.edges.map((e) => {
        const geo = layout.edges.get(e.id);
        if (!geo) return null;
        const pts = geo.points.map((p) => `${p.x},${p.y}`).join(' ');
        const v = values?.get(e.id);
        const on = e.bits.length === 1 && v === '1';
        const hot = hover === `e:${e.id}` || hoverNode === e.source || hoverNode === e.target;
        const mid = geo.points[Math.floor(geo.points.length / 2)]!;
        const prev = geo.points[Math.floor(geo.points.length / 2) - 1] ?? mid;
        const lx = (mid.x + prev.x) / 2;
        const ly = (mid.y + prev.y) / 2;
        const text = [e.label, v !== undefined ? `= ${v}` : ''].filter(Boolean).join(' ');
        return (
          <g
            key={e.id}
            className={`dp-edge ${on ? 'on' : ''} ${hot ? 'hot' : ''} ${e.bits.length > 1 ? 'bus' : ''}`}
            onPointerEnter={() => setHover(`e:${e.id}`)}
            onPointerLeave={() => setHover(null)}
          >
            <polyline points={pts} className="dp-wire-hit" />
            <polyline points={pts} className="dp-wire" markerEnd="url(#dp-arrow)" />
            {text && (hot || e.label) && (
              <text x={lx} y={ly - 4} className="dp-wire-label" textAnchor="middle">
                {text.length > 28 && !hot ? `${text.slice(0, 26)}…` : text}
              </text>
            )}
            <title>{text || `${e.bits.length} bit${e.bits.length > 1 ? 's' : ''}`}</title>
          </g>
        );
      })}
      {graph.nodes.map((n) => {
        const p = layout.nodes.get(n.id);
        if (!p) return null;
        const { width: w, height: h } = n;
        const shape =
          n.shape === 'mux' ? (
            <path d={`M 0 0 L ${w} ${h * 0.2} L ${w} ${h * 0.8} L 0 ${h} Z`} />
          ) : n.shape === 'op' ? (
            <rect width={w} height={h} rx={h / 2} />
          ) : n.shape === 'port' ? (
            <path
              d={
                n.kind === 'input'
                  ? `M 0 0 L ${w - 10} 0 L ${w} ${h / 2} L ${w - 10} ${h} L 0 ${h} Z`
                  : `M 10 0 L ${w} 0 L ${w} ${h} L 10 ${h} L 0 ${h / 2} Z`
              }
            />
          ) : (
            <rect width={w} height={h} rx={4} />
          );
        return (
          <g
            key={n.id}
            transform={`translate(${p.x} ${p.y})`}
            className={`dp-node dp-${n.shape} ${hoverNode === n.id ? 'hot' : ''}`}
            onPointerEnter={() => setHover(`n:${n.id}`)}
            onPointerLeave={() => setHover(null)}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onNodeClick?.(n)}
          >
            <title>{`${n.detail}${n.src ? `\n${n.src.file}:${n.src.line}` : ''}`}</title>
            {shape}
            {n.shape === 'reg' && (
              <path
                d={`M ${w / 2 - 7} ${h} L ${w / 2} ${h - 8} L ${w / 2 + 7} ${h}`}
                className="dp-clock"
              />
            )}
            <text
              x={w / 2}
              y={h / 2}
              textAnchor="middle"
              dominantBaseline="central"
              className="dp-node-label"
            >
              {n.label}
            </text>
            {n.ports
              .filter((port) => port.name && n.shape !== 'op')
              .map((port) => {
                const pp = p.ports.get(port.id);
                if (!pp) return null;
                const x = pp.x - p.x;
                const y = pp.y - p.y;
                return (
                  <text
                    key={port.id}
                    x={port.side === 'WEST' ? x + 4 : x - 4}
                    y={y}
                    className="dp-port-label"
                    textAnchor={port.side === 'WEST' ? 'start' : 'end'}
                    dominantBaseline="central"
                  >
                    {port.name}
                  </text>
                );
              })}
            {n.ports
              .filter((port) => port.constant !== undefined)
              .map((port) => {
                const pp = p.ports.get(port.id);
                if (!pp) return null;
                return (
                  <text
                    key={`${port.id}-c`}
                    x={pp.x - p.x - 4}
                    y={pp.y - p.y}
                    className="dp-const"
                    textAnchor="end"
                    dominantBaseline="central"
                  >
                    {port.constant}
                  </text>
                );
              })}
          </g>
        );
      })}
    </svg>
  );
}
