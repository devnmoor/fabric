import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import {
  listToolboxBlocks,
  TOOLBOX,
  VARIABLES_CATEGORY_CALLBACK,
  variableRange,
  variableToolboxBlocks,
  type Diagnostic,
  type SerializedWorkspace,
} from '@fabric/core';
import { Blockly, fabricTheme, setupBlockly } from './blockly-setup';

export interface WorkspaceHandle {
  /** Replaces everything in the workspace. */
  load(json: SerializedWorkspace): void;
  save(): SerializedWorkspace;
  createVariable(name: string, type?: string): string | null;
  variableNames(): string[];
  /** Makes these blocks glow (the blocks each script is running). */
  highlight(blockIds: (string | null)[]): void;
  /** Shows warning icons on blocks with problems. */
  setProblems(diagnostics: Diagnostic[]): void;
  selectBlock(id: string): void;
  /** Marks blocks that have a debugger breakpoint. */
  setBreakpoints(ids: ReadonlySet<string>): void;
}

interface Props {
  initial: SerializedWorkspace;
  variableBits: Record<string, number>;
  onChange(json: SerializedWorkspace): void;
  onSelect(blockId: string | null): void;
  onCreateVariableClicked(): void;
  onCreateListClicked?(): void;
  /** Length and item size of each list, for the flyout labels. */
  lists?: Record<string, { length: number; bits: number }>;
  /** Right-click → "Add breakpoint" on a block. */
  onToggleBreakpoint?(blockId: string): void;
  ref?: Ref<WorkspaceHandle>;
}

const CREATE_VARIABLE = 'FABRIC_CREATE_VARIABLE';
const CREATE_LIST = 'FABRIC_CREATE_LIST';

/** The editor that currently handles "Add breakpoint" (Blockly's context menu is global). */
let breakpointHandler: { has(id: string): boolean; toggle(id: string): void } | null = null;
let breakpointMenuRegistered = false;

function registerBreakpointMenu() {
  if (breakpointMenuRegistered) return;
  breakpointMenuRegistered = true;
  Blockly.ContextMenuRegistry.registry.register({
    id: 'fabric_breakpoint',
    scopeType: Blockly.ContextMenuRegistry.ScopeType.BLOCK,
    weight: -10,
    displayText: (scope) =>
      scope.block && breakpointHandler?.has(scope.block.id)
        ? 'Remove breakpoint'
        : 'Add breakpoint (pause here)',
    preconditionFn: (scope) =>
      scope.block && !scope.block.isInFlyout && breakpointHandler ? 'enabled' : 'hidden',
    callback: (scope) => {
      if (scope.block) breakpointHandler?.toggle(scope.block.id);
    },
  });
}

export function BlocklyWorkspace({
  initial,
  variableBits,
  onChange,
  onSelect,
  onCreateVariableClicked,
  onCreateListClicked,
  lists,
  onToggleBreakpoint,
  ref,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const ws = useRef<Blockly.WorkspaceSvg | null>(null);
  const callbacks = useRef({
    onChange,
    onSelect,
    onCreateVariableClicked,
    onCreateListClicked,
    variableBits,
    lists,
  });
  callbacks.current = {
    onChange,
    onSelect,
    onCreateVariableClicked,
    onCreateListClicked,
    variableBits,
    lists,
  };
  const breakpoints = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    breakpointHandler = {
      has: (id) => breakpoints.current.has(id),
      toggle: (id) => onToggleBreakpoint?.(id),
    };
  }, [onToggleBreakpoint]);
  const glowing = useRef(new Set<string>());
  const warned = useRef(new Set<string>());
  const loading = useRef(false);
  /** Last JSON reported, so events that don't change anything (or arrive late after a load) are ignored. */
  const lastJson = useRef('');

  useEffect(() => {
    setupBlockly();
    registerBreakpointMenu();
    const workspace = Blockly.inject(host.current!, {
      toolbox: TOOLBOX as unknown as Blockly.utils.toolbox.ToolboxDefinition,
      renderer: 'zelos',
      theme: fabricTheme,
      media: '/blockly-media/',
      sounds: false,
      trashcan: true,
      zoom: {
        controls: true,
        wheel: false,
        startScale: 0.75,
        maxScale: 2,
        minScale: 0.3,
        scaleSpeed: 1.15,
      },
      move: { scrollbars: true, drag: true, wheel: true },
      grid: { spacing: 40, length: 2, colour: '#e2e2ea', snap: false },
    });
    ws.current = workspace;

    workspace.registerButtonCallback(CREATE_VARIABLE, () =>
      callbacks.current.onCreateVariableClicked(),
    );
    workspace.registerButtonCallback(CREATE_LIST, () => callbacks.current.onCreateListClicked?.());
    workspace.registerToolboxCategoryCallback(VARIABLES_CATEGORY_CALLBACK, (w) => {
      const all = w.getVariableMap().getAllVariables();
      const vars = all.filter((v) => v.getType() !== 'list');
      const listVars = all.filter((v) => v.getType() === 'list');
      const items: Blockly.utils.toolbox.FlyoutItemInfoArray = [
        { kind: 'button', text: 'Make a Variable', callbackkey: CREATE_VARIABLE },
      ];
      for (const v of vars) {
        const bits = callbacks.current.variableBits[v.getId()] ?? 16;
        items.push({
          kind: 'label',
          text: `${v.getName()}: ${bits} bits (${variableRange(bits)})`,
        });
        items.push(
          ...(variableToolboxBlocks(
            v.getId(),
          ) as unknown as Blockly.utils.toolbox.FlyoutItemInfoArray),
        );
      }
      if (callbacks.current.onCreateListClicked)
        items.push({ kind: 'button', text: 'Make a List', callbackkey: CREATE_LIST });
      for (const l of listVars) {
        const spec = callbacks.current.lists?.[l.getId()] ?? { length: 16, bits: 16 };
        items.push({
          kind: 'label',
          text: `${l.getName()}: ${spec.length} items × ${spec.bits} bits (a memory)`,
        });
        items.push(
          ...(listToolboxBlocks(l.getId()) as unknown as Blockly.utils.toolbox.FlyoutItemInfoArray),
        );
      }
      return items;
    });

    loading.current = true;
    Blockly.serialization.workspaces.load(initial, workspace);
    loading.current = false;
    lastJson.current = JSON.stringify(Blockly.serialization.workspaces.save(workspace));

    workspace.addChangeListener((event) => {
      if (event.type === Blockly.Events.SELECTED) {
        callbacks.current.onSelect((event as Blockly.Events.Selected).newElementId ?? null);
        return;
      }
      if (event.isUiEvent || loading.current) return;
      if (workspace.isDragging()) return;
      const json = Blockly.serialization.workspaces.save(workspace) as SerializedWorkspace;
      const text = JSON.stringify(json);
      if (text === lastJson.current) return;
      lastJson.current = text;
      callbacks.current.onChange(json);
    });

    const resize = new ResizeObserver(() => Blockly.svgResize(workspace));
    resize.observe(host.current!);
    return () => {
      resize.disconnect();
      workspace.dispose();
      ws.current = null;
    };
    // The workspace is created once; later loads go through the handle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      load(json) {
        const w = ws.current;
        if (!w) return;
        loading.current = true;
        glowing.current.clear();
        warned.current.clear();
        Blockly.serialization.workspaces.load(json, w);
        loading.current = false;
        const saved = Blockly.serialization.workspaces.save(w) as SerializedWorkspace;
        lastJson.current = JSON.stringify(saved);
        callbacks.current.onChange(saved);
      },
      save() {
        return Blockly.serialization.workspaces.save(ws.current!) as SerializedWorkspace;
      },
      createVariable(name, type = '') {
        const w = ws.current;
        if (!w) return null;
        const map = w.getVariableMap();
        if (map.getVariable(name, type)) return null;
        const v = map.createVariable(name, type);
        w.refreshToolboxSelection();
        return v.getId();
      },
      variableNames() {
        return (
          ws.current
            ?.getVariableMap()
            .getAllVariables()
            .map((v) => v.getName()) ?? []
        );
      },
      highlight(blockIds) {
        const w = ws.current;
        if (!w) return;
        const next = new Set(blockIds.filter((id): id is string => !!id));
        for (const id of glowing.current) {
          if (!next.has(id) && w.getBlockById(id)) w.highlightBlock(id, false);
        }
        for (const id of next) {
          if (!glowing.current.has(id) && w.getBlockById(id)) w.highlightBlock(id, true);
        }
        glowing.current = next;
      },
      setProblems(diagnostics) {
        const w = ws.current;
        if (!w) return;
        const byBlock = new Map<string, string[]>();
        for (const d of diagnostics) {
          if (!d.blockId || d.severity === 'info') continue;
          byBlock.set(d.blockId, [...(byBlock.get(d.blockId) ?? []), d.message]);
        }
        for (const id of warned.current) {
          if (!byBlock.has(id))
            (w.getBlockById(id) as Blockly.BlockSvg | null)?.setWarningText(null);
        }
        for (const [id, messages] of byBlock) {
          (w.getBlockById(id) as Blockly.BlockSvg | null)?.setWarningText(messages.join('\n'));
        }
        warned.current = new Set(byBlock.keys());
      },
      setBreakpoints(ids) {
        const w = ws.current;
        breakpoints.current = ids;
        if (!w) return;
        for (const block of w.getAllBlocks(false))
          block.getSvgRoot().classList.toggle('fabric-breakpoint', ids.has(block.id));
      },
      selectBlock(id) {
        const w = ws.current;
        const block = w?.getBlockById(id) as Blockly.BlockSvg | null | undefined;
        if (!w || !block) return;
        w.centerOnBlock(id);
        Blockly.common.setSelected(block);
      },
    }),
    [],
  );

  return <div className="blockly-host" ref={host} />;
}
