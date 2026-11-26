import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  checkDatapathDesign,
  componentKind,
  componentName,
  COMPONENTS,
  generateDatapathModule,
  type DatapathComponent,
  type DatapathDesign,
  type Diagnostic,
} from '@fabric/core';

let counter = 0;
const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;

const BOX_W = 120;
const PORT_GAP = 22;
const boxHeight = (c: DatapathComponent) =>
  Math.max(44, 26 + (componentKind(c.kind)?.inputs.length ?? 0) * PORT_GAP);
const inPort = (c: DatapathComponent, i: number) => ({ x: c.x, y: c.y + 30 + i * PORT_GAP });
const outPort = (c: DatapathComponent) => ({ x: c.x + BOX_W, y: c.y + boxHeight(c) / 2 });

const PARAMS: Record<string, { key: string; label: string; type: 'number' | 'text' }[]> = {
  input: [{ key: 'width', label: 'Width (bits)', type: 'number' }],
  output: [{ key: 'width', label: 'Width (bits)', type: 'number' }],
  const: [
    { key: 'value', label: 'Value', type: 'number' },
    { key: 'width', label: 'Width (bits)', type: 'number' },
  ],
  reg: [
    { key: 'width', label: 'Width (bits)', type: 'number' },
    { key: 'init', label: 'Value at power-on', type: 'number' },
  ],
  shl: [
    { key: 'amount', label: 'Shift by', type: 'number' },
    { key: 'width', label: 'Width (bits)', type: 'number' },
  ],
  shr: [
    { key: 'amount', label: 'Shift by', type: 'number' },
    { key: 'width', label: 'Width (bits)', type: 'number' },
  ],
  slice: [
    { key: 'hi', label: 'High bit', type: 'number' },
    { key: 'lo', label: 'Low bit', type: 'number' },
  ],
};

/**
 * Draw a datapath: add components from the palette, drag from an output (right) to an input
 * (left) to wire them, click to edit. Fabric generates `<name>.sv`; values show on the wires
 * while it runs.
 */
export function DatapathDesigner({
  design,
  onChange,
  readOnly,
  valueOf,
  diagnostics,
  nameTaken,
}: {
  design: DatapathDesign;
  onChange(design: DatapathDesign): void;
  readOnly: boolean;
  /** Live value of a component's output signal (when this design is running). */
  valueOf: ((signal: string) => string | null) | null;
  diagnostics: Diagnostic[];
  nameTaken: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [dragWire, setDragWire] = useState<{ from: string; x: number; y: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const code = useMemo(() => generateDatapathModule(design), [design]);
  const problems = useMemo(() => {
    const list = checkDatapathDesign(design);
    if (nameTaken)
      list.push({
        severity: 'error',
        message: `Another file already defines ${design.name}. Rename this design.`,
      });
    return list;
  }, [design, nameTaken]);
  const set = (patch: Partial<DatapathDesign>) => !readOnly && onChange({ ...design, ...patch });
  const comp = design.components.find((c) => c.id === selected);
  const byId = new Map(design.components.map((c) => [c.id, c]));

  const toWorld = (e: { clientX: number; clientY: number }) => {
    const pt = svg.current!.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  };
  const width = Math.max(800, ...design.components.map((c) => c.x + BOX_W + 80));
  const height = Math.max(480, ...design.components.map((c) => c.y + boxHeight(c) + 60));

  const add = (kind: string) => {
    const k = componentKind(kind)!;
    let n = 1;
    const base = kind === 'input' ? 'in' : kind === 'output' ? 'out' : kind;
    while (design.components.some((c) => componentName(c) === `${base}${n}`)) n++;
    const id = newId('c');
    const params: Record<string, string | number> = { name: `${base}${n}`, width: 8 };
    if (kind === 'slice') Object.assign(params, { hi: 0, lo: 0 });
    if (kind === 'shl' || kind === 'shr') params.amount = 1;
    if (kind === 'const') params.value = 1;
    if (kind === 'reg') params.init = 0;
    void k;
    set({
      components: [
        ...design.components,
        {
          id,
          kind,
          x: 40 + (design.components.length % 5) * 30,
          y: 40 + (design.components.length % 7) * 30,
          params,
        },
      ],
    });
    setSelected(id);
  };

  const remove = () => {
    if (!selected) return;
    set({
      components: design.components.filter((c) => c.id !== selected),
      wires: design.wires.filter(
        (w) => w.id !== selected && w.from.component !== selected && w.to.component !== selected,
      ),
    });
    setSelected(null);
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const w = toWorld(e);
    if (drag.current) {
      const { id, dx, dy } = drag.current;
      set({
        components: design.components.map((c) =>
          c.id === id ? { ...c, x: Math.round(w.x - dx), y: Math.round(w.y - dy) } : c,
        ),
      });
    } else if (dragWire) setDragWire({ ...dragWire, ...w });
  };

  const onPointerUp = (e: ReactPointerEvent) => {
    drag.current = null;
    if (!dragWire) return;
    const w = toWorld(e);
    setDragWire(null);
    for (const c of design.components) {
      const k = componentKind(c.kind);
      if (!k) continue;
      const i = k.inputs.findIndex(
        (_, j) => Math.hypot(inPort(c, j).x - w.x, inPort(c, j).y - w.y) < 14,
      );
      if (i >= 0 && c.id !== dragWire.from) {
        const port = k.inputs[i]!;
        set({
          wires: [
            ...design.wires.filter((x) => !(x.to.component === c.id && x.to.port === port)),
            {
              id: newId('w'),
              from: {
                component: dragWire.from,
                port: componentKind(byId.get(dragWire.from)!.kind)!.output,
              },
              to: { component: c.id, port },
            },
          ],
        });
        return;
      }
    }
  };

  return (
    <div className="designer">
      <div className="designer-toolbar">
        <label>
          Module{' '}
          <input
            className="input input-small"
            value={design.name}
            readOnly={readOnly}
            onChange={(e) => set({ name: e.target.value.replace(/[^A-Za-z0-9_]/g, '') })}
          />
        </label>
        <select
          className="select select-small"
          value=""
          disabled={readOnly}
          onChange={(e) => e.target.value && add(e.target.value)}
          aria-label="Add a component"
        >
          <option value="">+ Add component…</option>
          {COMPONENTS.map((k) => (
            <option key={k.kind} value={k.kind} title={k.description}>
              {k.label}
            </option>
          ))}
        </select>
        <button
          className="btn btn-small btn-ghost"
          disabled={readOnly || !selected}
          onClick={remove}
        >
          Delete selected
        </button>
        <button className="btn btn-small btn-ghost" onClick={() => setShowCode((s) => !s)}>
          {showCode ? 'Hide code' : `Show ${design.name}.sv`}
        </button>
      </div>
      <div className="designer-body">
        <div className="designer-canvas">
          <svg
            ref={svg}
            className="dp-designer"
            viewBox={`0 0 ${width} ${height}`}
            style={{ height: Math.min(560, height) }}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerDown={() => setSelected(null)}
          >
            {design.wires.map((w) => {
              const a = byId.get(w.from.component);
              const b = byId.get(w.to.component);
              const kb = b && componentKind(b.kind);
              if (!a || !b || !kb) return null;
              const p0 = outPort(a);
              const p1 = inPort(b, Math.max(0, kb.inputs.indexOf(w.to.port)));
              const mid = (p0.x + p1.x) / 2;
              const value = valueOf?.(componentName(a)) ?? null;
              return (
                <g
                  key={w.id}
                  className={`dpd-wire ${selected === w.id ? 'selected' : ''}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelected(w.id);
                  }}
                >
                  <path
                    d={`M ${p0.x} ${p0.y} C ${mid} ${p0.y}, ${mid} ${p1.y}, ${p1.x} ${p1.y}`}
                    className="dpd-wire-hit"
                  />
                  <path
                    d={`M ${p0.x} ${p0.y} C ${mid} ${p0.y}, ${mid} ${p1.y}, ${p1.x} ${p1.y}`}
                    className="dpd-wire-line"
                  />
                  {value !== null && (
                    <text x={p1.x - 8} y={p1.y - 5} textAnchor="end" className="dp-wire-label">
                      {value}
                    </text>
                  )}
                </g>
              );
            })}
            {design.components.map((c) => {
              const k = componentKind(c.kind);
              if (!k) return null;
              const h = boxHeight(c);
              const name = componentName(c);
              const outW = k.outWidth(c.params);
              return (
                <g
                  key={c.id}
                  className={`dpd-comp dpd-${c.kind} ${selected === c.id ? 'selected' : ''}`}
                  transform={`translate(${c.x} ${c.y})`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelected(c.id);
                    if (readOnly) return;
                    (e.currentTarget.ownerSVGElement as SVGSVGElement | null)?.setPointerCapture?.(
                      e.pointerId,
                    );
                    const w = toWorld(e);
                    drag.current = { id: c.id, dx: w.x - c.x, dy: w.y - c.y };
                  }}
                >
                  <title>{k.description}</title>
                  <rect width={BOX_W} height={h} rx={6} />
                  <text x={BOX_W / 2} y={15} textAnchor="middle" className="dpd-kind">
                    {k.label}
                    {c.kind === 'const' ? ` ${c.params.value}` : ''}
                  </text>
                  <text x={BOX_W / 2} y={h - 8} textAnchor="middle" className="dpd-name">
                    {name}
                    {k.output || c.kind === 'output' ? ` [${outW}]` : ''}
                  </text>
                  {k.inputs.map((port, i) => (
                    <g key={port}>
                      <circle cx={0} cy={30 + i * PORT_GAP} r={5} className="dpd-port in" />
                      <text x={9} y={30 + i * PORT_GAP + 3} className="dpd-port-label">
                        {port}
                      </text>
                    </g>
                  ))}
                  {k.output && (
                    <circle
                      cx={BOX_W}
                      cy={h / 2}
                      r={6}
                      className="dpd-port out"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (readOnly) return;
                        (
                          e.currentTarget.ownerSVGElement as SVGSVGElement | null
                        )?.setPointerCapture?.(e.pointerId);
                        setDragWire({ from: c.id, ...toWorld(e) });
                      }}
                    />
                  )}
                  {c.kind === 'reg' && (
                    <path
                      d={`M ${BOX_W / 2 - 7} ${h} L ${BOX_W / 2} ${h - 8} L ${BOX_W / 2 + 7} ${h}`}
                      className="dp-clock"
                    />
                  )}
                </g>
              );
            })}
            {dragWire && byId.get(dragWire.from) && (
              <line
                x1={outPort(byId.get(dragWire.from)!).x}
                y1={outPort(byId.get(dragWire.from)!).y}
                x2={dragWire.x}
                y2={dragWire.y}
                className="dpd-wire-line dragging"
              />
            )}
          </svg>
          <p className="muted small">
            Drag from a component's right-hand dot to another's left-hand dot to wire them · drag
            components to move them · registers update on every clock tick.
          </p>
          {showCode && <pre className="code-preview">{code}</pre>}
        </div>
        <aside className="designer-props">
          {comp ? (
            <>
              <h3>{componentKind(comp.kind)?.label}</h3>
              <p className="muted small">{componentKind(comp.kind)?.description}</p>
              <label className="field">
                <span>Name</span>
                <input
                  className="input"
                  value={String(comp.params.name ?? '')}
                  readOnly={readOnly}
                  onChange={(e) =>
                    set({
                      components: design.components.map((c) =>
                        c.id === comp.id
                          ? {
                              ...c,
                              params: {
                                ...c.params,
                                name: e.target.value.replace(/[^A-Za-z0-9_]/g, ''),
                              },
                            }
                          : c,
                      ),
                    })
                  }
                />
              </label>
              {(
                PARAMS[comp.kind] ?? [
                  { key: 'width', label: 'Width (bits)', type: 'number' as const },
                ]
              )
                .filter((p) => !(['eq', 'lt', 'gt'].includes(comp.kind) && p.key === 'width'))
                .map((p) => (
                  <label key={p.key} className="field">
                    <span>{p.label}</span>
                    <input
                      className="input"
                      type={p.type}
                      value={String(comp.params[p.key] ?? '')}
                      readOnly={readOnly}
                      onChange={(e) =>
                        set({
                          components: design.components.map((c) =>
                            c.id === comp.id
                              ? {
                                  ...c,
                                  params: {
                                    ...c.params,
                                    [p.key]:
                                      p.type === 'number' ? Number(e.target.value) : e.target.value,
                                  },
                                }
                              : c,
                          ),
                        })
                      }
                    />
                  </label>
                ))}
              {valueOf && (
                <p className="mono-input">
                  value now: <strong>{valueOf(componentName(comp)) ?? '–'}</strong>
                </p>
              )}
            </>
          ) : (
            <p className="muted small">
              Click a component to edit it. Name inputs btn/sw and outputs led/display_value and
              pick “{design.name}” under “Runs on the board” to run it. The starter design adds the
              switches to a total while button 0 is held.
            </p>
          )}
          {(problems.length > 0 || diagnostics.length > 0) && (
            <ul className="problems designer-problems">
              {problems.map((p, i) => (
                <li key={`p${i}`} className={`problem problem-${p.severity}`}>
                  {p.message}
                </li>
              ))}
              {diagnostics.map((d, i) => (
                <li key={`d${i}`} className={`problem problem-${d.severity}`}>
                  {d.line ? `line ${d.line}: ` : ''}
                  {d.message}
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
