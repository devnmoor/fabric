import { useEffect, useRef, useState } from 'react';
import { formatValue, type DebugSignal, type Value } from '../sim/engine';
import type { History } from '../editor/useSimulation';

export type Radix = 'dec' | 'hex' | 'bin';

interface Props {
  signals: DebugSignal[];
  /** Indexes into the engine's sample arrays, one per row. */
  rows: number[];
  history: History;
  version: number;
  radix: Radix;
  cursor: number | null;
  onCursor(tick: number): void;
  onRemove(index: number): void;
}

const ROW = 26;
const AXIS = 22;
const NAME_W = 150;
const VALUE_W = 96;

/** A logic-analyzer style waveform view of the recorded history (live while running). */
export function Waveform({
  signals,
  rows,
  history,
  version,
  radix,
  cursor,
  onCursor,
  onRemove,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(400);
  const [pxPerTick, setPxPerTick] = useState(6);
  /** Last visible tick; null = follow the newest tick. */
  const [viewEnd, setViewEnd] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(120, el.clientWidth - NAME_W - VALUE_W)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const end = viewEnd ?? history.end;
  const span = Math.max(1, Math.floor(width / pxPerTick));
  const first = Math.max(history.start, end - span + 1);
  const xOf = (tick: number) => (tick - first) * pxPerTick;

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const height = AXIS + rows.length * ROW;
    c.width = width * dpr;
    c.height = height * dpr;
    c.style.width = `${width}px`;
    c.style.height = `${height}px`;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    g.font = '11px ui-monospace, Menlo, monospace';
    g.textBaseline = 'middle';

    // Time axis.
    g.fillStyle = '#6b6a80';
    g.strokeStyle = '#e4e2ee';
    const step = niceStep(60 / pxPerTick);
    for (let t = Math.ceil(first / step) * step; t <= end; t += step) {
      const x = xOf(t);
      g.beginPath();
      g.moveTo(x + 0.5, AXIS - 6);
      g.lineTo(x + 0.5, height);
      g.stroke();
      g.fillText(String(t), x + 3, 9);
    }

    rows.forEach((index, row) => {
      const signal = signals[index];
      if (!signal) return;
      const top = AXIS + row * ROW + 4;
      const bottom = top + ROW - 8;
      const mid = (top + bottom) / 2;
      let prev: Value | undefined;
      let segStart = first;
      const flush = (from: number, to: number, value: Value | undefined) => {
        if (value === undefined) return;
        const x0 = xOf(from);
        const x1 = xOf(to + 1);
        if (value === null) {
          g.fillStyle = 'rgba(214, 51, 108, 0.25)';
          g.fillRect(x0, top, x1 - x0, bottom - top);
          return;
        }
        if (signal.width === 1 && !signal.labels) {
          g.strokeStyle = '#2f9e44';
          g.lineWidth = 1.5;
          g.beginPath();
          const y = Number(value) ? top : bottom;
          g.moveTo(x0, y);
          g.lineTo(x1, y);
          g.stroke();
          return;
        }
        // Bus: a hexagon per value, with the value written inside when it fits.
        g.strokeStyle = '#5b3cc4';
        g.fillStyle = '#ece7fb';
        g.lineWidth = 1;
        const s = Math.min(3, (x1 - x0) / 2);
        g.beginPath();
        g.moveTo(x0, mid);
        g.lineTo(x0 + s, top);
        g.lineTo(x1 - s, top);
        g.lineTo(x1, mid);
        g.lineTo(x1 - s, bottom);
        g.lineTo(x0 + s, bottom);
        g.closePath();
        g.fill();
        g.stroke();
        const text = formatValue(value, signal.width, radix, signal.labels);
        const w = g.measureText(text).width;
        if (w + 8 < x1 - x0) {
          g.fillStyle = '#24223a';
          g.fillText(text, x0 + 5, mid);
        }
      };
      for (let t = first; t <= end; t++) {
        const v = history.at(t)?.[index];
        if (t === first) prev = v;
        else if (v !== prev) {
          flush(segStart, t - 1, prev);
          segStart = t;
          prev = v;
        }
      }
      flush(segStart, end, prev);
      // Single-bit edges.
      if (signal.width === 1 && !signal.labels) {
        g.strokeStyle = '#2f9e44';
        for (let t = first + 1; t <= end; t++) {
          const a = history.at(t - 1)?.[index];
          const b = history.at(t)?.[index];
          if (a !== b && a !== null && b !== null && a !== undefined && b !== undefined) {
            g.beginPath();
            g.moveTo(xOf(t) + 0.5, top);
            g.lineTo(xOf(t) + 0.5, bottom);
            g.stroke();
          }
        }
      }
    });

    if (cursor !== null && cursor >= first && cursor <= end) {
      g.strokeStyle = '#ffbf00';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(xOf(cursor) + pxPerTick / 2, 0);
      g.lineTo(xOf(cursor) + pxPerTick / 2, height);
      g.stroke();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signals, rows, version, radix, cursor, width, pxPerTick, viewEnd, history.start]);

  const shown = cursor ?? history.end;
  const sample = history.at(shown);

  return (
    <div className="waveform" ref={box}>
      <div className="wave-toolbar">
        <button
          className="btn btn-ghost btn-small"
          onClick={() => setPxPerTick((p) => Math.min(40, p * 2))}
        >
          Zoom in
        </button>
        <button
          className="btn btn-ghost btn-small"
          onClick={() => setPxPerTick((p) => Math.max(0.05, p / 2))}
        >
          Zoom out
        </button>
        <button
          className="btn btn-ghost btn-small"
          onClick={() =>
            setViewEnd((v) =>
              Math.max(history.start + span, (v ?? history.end) - Math.floor(span / 2)),
            )
          }
        >
          ◀
        </button>
        <button
          className="btn btn-ghost btn-small"
          onClick={() => {
            const next = (viewEnd ?? history.end) + Math.floor(span / 2);
            setViewEnd(next >= history.end ? null : next);
          }}
        >
          ▶
        </button>
        <button
          className={`btn btn-small ${viewEnd === null ? 'btn-primary' : 'btn-ghost'}`}
          onClick={() => setViewEnd(null)}
          title="Keep showing the newest ticks"
        >
          Follow
        </button>
        <span className="muted small">
          ticks {first}–{end}
          {cursor !== null && ` · cursor ${cursor}`}
        </span>
      </div>
      <div className="wave-grid">
        <div className="wave-names" style={{ width: NAME_W, paddingTop: AXIS }}>
          {rows.map((index, i) => {
            const s = signals[index];
            return (
              <div
                key={`${index}-${i}`}
                className="wave-name"
                style={{ height: ROW }}
                title={s?.name}
              >
                <span>{s?.name}</span>
                <button aria-label={`Remove ${s?.name}`} onClick={() => onRemove(i)}>
                  ×
                </button>
              </div>
            );
          })}
        </div>
        <canvas
          ref={canvas}
          className="wave-canvas"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            onCursor(
              Math.min(
                end,
                Math.max(first, first + Math.floor((e.clientX - rect.left) / pxPerTick)),
              ),
            );
          }}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              setPxPerTick((p) => Math.max(0.05, Math.min(40, p * (e.deltaY < 0 ? 1.25 : 0.8))));
              return;
            }
            const delta = Math.round((e.deltaX || e.deltaY) / pxPerTick);
            if (!delta) return;
            const next = (viewEnd ?? history.end) + delta;
            setViewEnd(next >= history.end ? null : Math.max(history.start + span, next));
          }}
        />
        <div className="wave-values" style={{ width: VALUE_W, paddingTop: AXIS }}>
          {rows.map((index, i) => {
            const s = signals[index];
            return (
              <div key={`${index}-${i}`} className="wave-value" style={{ height: ROW }}>
                {s && sample ? formatValue(sample[index] ?? null, s.width, radix, s.labels) : ''}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function niceStep(raw: number): number {
  const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
  return steps.find((s) => s >= raw) ?? 10000;
}

/** Exports the recorded history as a VCD file (GTKWave, Surfer, ...). */
export function toVcd(signals: DebugSignal[], history: History): string {
  const ids = signals.map((_, i) => vcdId(i));
  const lines = [
    '$date ' + new Date().toISOString() + ' $end',
    '$version Fabric $end',
    '$timescale 1ms $end',
    '$scope module fabric $end',
    ...signals.map((s, i) => `$var wire ${s.width} ${ids[i]} ${s.name.replace(/\s+/g, '_')} $end`),
    '$upscope $end',
    '$enddefinitions $end',
  ];
  let prev: Value[] | null = null;
  for (let t = history.start; t <= history.end; t++) {
    const sample = history.at(t);
    if (!sample) continue;
    const changes: string[] = [];
    sample.forEach((v, i) => {
      if (prev && prev[i] === v) return;
      const s = signals[i]!;
      if (s.width === 1) changes.push(`${v === null ? 'x' : Number(v) ? '1' : '0'}${ids[i]}`);
      else changes.push(`b${v === null ? 'x' : BigInt(v).toString(2)} ${ids[i]}`);
    });
    if (changes.length) lines.push(`#${t}`, ...changes);
    prev = sample;
  }
  lines.push(`#${history.end + 1}`);
  return lines.join('\n') + '\n';
}

function vcdId(i: number): string {
  let s = '';
  let n = i;
  do {
    s += String.fromCharCode(33 + (n % 94));
    n = Math.floor(n / 94);
  } while (n > 0);
  return s;
}
