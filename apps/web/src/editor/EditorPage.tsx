import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import {
  build,
  getTutorial,
  parseProject,
  ProjectBuilder,
  type BoardId,
  type FabricProject,
  type SerializedBlock,
  type SerializedWorkspace,
  type Tutorial,
  type VariableBits,
} from '@fabric/core';
import {
  findModules,
  HDL_FILE_NAME,
  newDatapathDesign,
  newFsmDesign,
  MAX_FILE_BYTES,
  projectHdlFiles,
  RESERVED_FILE_NAMES,
} from '@fabric/core';
import { api, ApiError, errorMessage } from '../api/client';
import type { ProjectDetails } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dialogs } from '../components/dialogs';
import { UserMenu, Spinner, ErrorNote } from '../components/Layout';
import { LogoMark } from '../components/Logo';
import { downloadBlob, slug } from '../lib/format';
import { storage } from '../lib/storage';
import { BlocklyWorkspace, type WorkspaceHandle } from './BlocklyWorkspace';
import { CodeEditor, SV_TEMPLATE, V_TEMPLATE } from './CodeEditor';
import { DatapathPanel } from './DatapathPanel';
import { DebugPanel } from './DebugPanel';
import { FsmPanel } from './FsmPanel';
import { DatapathDesigner } from '../designers/DatapathDesigner';
import { FsmDesigner } from '../designers/FsmDesigner';
import { HdlEngine } from '../sim/engine';
import { BuildPanel } from './BuildPanel';
import { ProblemsPanel } from './ProblemsPanel';
import { Stage } from './Stage';
import { TutorialPanel } from './TutorialPanel';
import { useSimulation } from './useSimulation';
import { VariableDialog } from './VariableDialog';
import { VerilogPanel } from './VerilogPanel';

type Mode =
  { kind: 'draft' } | { kind: 'project'; id: string } | { kind: 'tutorial'; tutorial: Tutorial };
type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error' | 'local' | 'readonly' | 'conflict';
type Tab = 'problems' | 'verilog' | 'build' | 'tutorial' | 'debug' | 'fsm' | 'datapath';
/** What the main area shows: the block workspace or one HDL file. */
type Doc = 'blocks' | `file:${string}` | `fsm:${string}` | `dp:${string}`;

const DRAFT_KEY = 'fabric:draft';
const tutorialKey = (id: string) => `fabric:tutorial:${id}`;

interface Loaded {
  /** Which page this data belongs to (so we never show one project's data on another's page). */
  key: string;
  project: FabricProject;
  title: string;
  meta: ProjectDetails | null;
}

const modeKey = (mode: Mode) =>
  mode.kind === 'project' ? mode.id : mode.kind === 'tutorial' ? `t:${mode.tutorial.id}` : 'draft';

function starterProject(): FabricProject {
  return new ProjectBuilder().script(build.whenFlag()).build();
}

/** Maps every block to its parent (the block it is plugged into or attached under). */
function parentMap(workspace: SerializedWorkspace): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (block: SerializedBlock, parent: string | null) => {
    if (parent) map.set(block.id, parent);
    for (const input of Object.values(block.inputs ?? {})) {
      if (input.block) walk(input.block, block.id);
      if (input.shadow) walk(input.shadow, block.id);
    }
    if (block.next?.block) walk(block.next.block, block.id);
  };
  for (const top of workspace.blocks?.blocks ?? []) walk(top, null);
  return map;
}

export function EditorPage() {
  const params = useParams();
  const location = useLocation();
  const mode: Mode = useMemo(() => {
    if (params.tutorialId) {
      const tutorial = getTutorial(params.tutorialId);
      if (tutorial) return { kind: 'tutorial', tutorial };
    }
    if (params.id) return { kind: 'project', id: params.id };
    return { kind: 'draft' };
  }, [params.id, params.tutorialId]);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const key = modeKey(mode);
    setLoaded(null);
    setLoadError(null);
    if (mode.kind === 'draft') {
      const draft = storage.get<{ project: FabricProject; title: string }>(DRAFT_KEY);
      let project = starterProject();
      try {
        if (draft) project = parseProject(draft.project);
      } catch {
        // ignore a broken draft
      }
      setLoaded({ key, project, title: draft?.title ?? 'Untitled project', meta: null });
    } else if (mode.kind === 'tutorial') {
      const saved = storage.get<FabricProject>(tutorialKey(mode.tutorial.id));
      let project = mode.tutorial.starter();
      try {
        if (saved) project = parseProject(saved);
      } catch {
        // ignore
      }
      setLoaded({ key, project, title: mode.tutorial.title, meta: null });
    } else {
      const fresh = (location.state as { fresh?: ProjectDetails } | null)?.fresh;
      if (fresh && fresh.id === mode.id) {
        setLoaded({ key, project: fresh.data, title: fresh.title, meta: fresh });
        return;
      }
      api
        .get<{ project: ProjectDetails }>(`/api/projects/${mode.id}`)
        .then(({ project }) =>
          setLoaded({ key, project: project.data, title: project.title, meta: project }),
        )
        .catch((e) => setLoadError(errorMessage(e)));
    }
    // location.state is only read on first load of a project.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  if (loadError) {
    return (
      <div className="page narrow">
        <ErrorNote message={loadError} />
        <Link to="/">Go home</Link>
      </div>
    );
  }
  const key = modeKey(mode);
  if (!loaded || loaded.key !== key) return <Spinner label="Opening the editor…" />;
  return <Editor key={key} mode={mode} initial={loaded} />;
}

function Editor({ mode, initial }: { mode: Mode; initial: Loaded }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const ws = useRef<WorkspaceHandle>(null);
  const [project, setProject] = useState<FabricProject>(initial.project);
  const [title, setTitle] = useState(initial.title);
  const [meta, setMeta] = useState<ProjectDetails | null>(initial.meta);
  const [status, setStatus] = useState<SaveStatus>(() =>
    initial.meta
      ? initial.meta.canEdit
        ? 'saved'
        : 'readonly'
      : mode.kind === 'draft' && !user
        ? 'local'
        : 'saved',
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(mode.kind === 'tutorial' ? 'tutorial' : 'problems');
  const [varDialog, setVarDialog] = useState<false | 'variable' | 'list'>(false);
  const [doc, setDoc] = useState<Doc>(() =>
    initial.project.top.kind === 'hdl' && initial.project.files[0]
      ? `file:${initial.project.files[0].name}`
      : 'blocks',
  );
  const [reveal, setReveal] = useState<{ file: string; line: number; nonce: number } | null>(null);
  const [wide, setWide] = useState(false);
  const hdlInput = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const creating = useRef(false);

  const sim = useSimulation(project);
  const diagnostics = sim.diagnostics;
  const problemCount = diagnostics.filter((d) => d.severity !== 'info').length;
  const readOnly = !!meta && !meta.canEdit;

  // ------------------------------------------------------------------ workspace ↔ project
  const onWorkspaceChange = useCallback((workspace: SerializedWorkspace) => {
    setProject((p) => {
      const ids = new Set((workspace.variables ?? []).map((v) => v.id));
      const variableBits = Object.fromEntries(
        Object.entries(p.variableBits).filter(([id]) => ids.has(id)),
      );
      const lists = Object.fromEntries(Object.entries(p.lists).filter(([id]) => ids.has(id)));
      return { ...p, workspace, variableBits, lists };
    });
  }, []);

  const parents = useMemo(() => parentMap(project.workspace), [project.workspace]);
  const parentOf = useCallback((id: string) => parents.get(id) ?? null, [parents]);

  useEffect(() => {
    ws.current?.highlight(sim.running ? sim.snapshot.activeBlocks : []);
  }, [sim.snapshot, sim.running]);

  useEffect(() => {
    ws.current?.setProblems(diagnostics);
  }, [diagnostics]);

  useEffect(() => {
    ws.current?.setBreakpoints(sim.debug.blockBreakpoints);
  }, [sim.debug.blockBreakpoints, project.workspace]);

  const modules = useMemo(() => findModules(projectHdlFiles(project)), [project]);
  const currentFile = doc.startsWith('file:')
    ? project.files.find((f) => f.name === doc.slice(5))
    : undefined;
  const currentFsm = doc.startsWith('fsm:')
    ? project.fsms.find((d) => d.id === doc.slice(4))
    : undefined;
  const currentDp = doc.startsWith('dp:')
    ? project.datapaths.find((d) => d.id === doc.slice(3))
    : undefined;
  useEffect(() => {
    if (doc !== 'blocks' && !currentFile && !currentFsm && !currentDp) setDoc('blocks');
  }, [doc, currentFile, currentFsm, currentDp]);
  const moduleCount = (name: string) => modules.filter((m) => m.name === name).length;
  const runningModule = project.top.kind === 'hdl' ? project.top.module : null;
  const hdlSim = sim.engine instanceof HdlEngine ? sim.engine.sim : null;

  // ------------------------------------------------------------------ saving
  // Saves never overlap: a change made while a save is in flight queues one more save, which
  // reads the latest project from `latest` (not from a stale closure) and the newest revision.
  const latest = useRef({ project, title, meta });
  latest.current = { project, title, meta };
  const inFlight = useRef<Promise<void> | null>(null);
  const saveAgain = useRef(false);
  const skipNextSave = useRef(false);
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (skipNextSave.current) {
      skipNextSave.current = false;
      return;
    }
    if (mode.kind === 'tutorial') {
      storage.set(tutorialKey(mode.tutorial.id), project);
      return;
    }
    if (readOnly) return;
    if (!meta) {
      storage.set(DRAFT_KEY, { project, title });
      if (!user) {
        setStatus('local');
        return;
      }
    }
    setStatus((s) => (s === 'conflict' ? s : 'unsaved'));
    const timer = setTimeout(() => void save(), 1200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, title]);

  // A draft made while signed out becomes a real project as soon as you're signed in.
  useEffect(() => {
    if (mode.kind === 'draft' && user && storage.get(DRAFT_KEY)) void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  async function save(force = false): Promise<void> {
    if (readOnly || mode.kind === 'tutorial') return;
    if (!user) {
      setStatus('local');
      return;
    }
    if (inFlight.current) {
      saveAgain.current = true;
      return;
    }
    inFlight.current = saveOnce(force);
    try {
      await inFlight.current;
    } finally {
      inFlight.current = null;
    }
    if (saveAgain.current) {
      saveAgain.current = false;
      await save();
    }
  }

  async function saveOnce(force: boolean): Promise<void> {
    const { project, title, meta } = latest.current;
    setStatus('saving');
    try {
      if (meta) {
        const res = await api.patch<{ project: ProjectDetails }>(`/api/projects/${meta.id}`, {
          title,
          data: project,
          ...(force ? {} : { baseRevision: meta.revision }),
        });
        latest.current.meta = res.project;
        setMeta(res.project);
      } else {
        if (creating.current) return;
        creating.current = true;
        const res = await api.post<{ project: ProjectDetails }>('/api/projects', {
          title,
          data: project,
        });
        storage.remove(DRAFT_KEY);
        navigate(`/projects/${res.project.id}/edit`, {
          replace: true,
          state: { fresh: res.project },
        });
        return;
      }
      setStatus('saved');
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setStatus('conflict');
        void resolveConflict(e);
        return;
      }
      setStatus('error');
      console.error(e);
    }
  }

  /** Someone saved this project elsewhere since we loaded it: let the user pick a version. */
  async function resolveConflict(error: ApiError) {
    const theirs = (error.body as { error?: { details?: { project?: ProjectDetails } } })?.error
      ?.details?.project;
    const keepMine = await dialogs.confirm(
      'This project was changed in another tab or on another device since you opened it. ' +
        'Keep your version here (replacing those changes), or load the other version?',
      { confirmLabel: 'Keep my version', cancelLabel: 'Load the other version' },
    );
    if (keepMine || !theirs) {
      await save(true);
      return;
    }
    skipNextSave.current = true;
    latest.current.meta = theirs;
    setMeta(theirs);
    setTitle(theirs.title);
    loadProject(theirs.data);
    setStatus('saved');
  }

  // Ctrl+S / Cmd+S saves right away.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (status === 'unsaved' || status === 'saving' || status === 'conflict') e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [status]);

  // ------------------------------------------------------------------ actions
  function createVariable(name: string, bits: VariableBits, length: number) {
    const list = varDialog === 'list';
    const id = ws.current?.createVariable(name, list ? 'list' : '');
    setVarDialog(false);
    if (!id) return;
    setProject((p) =>
      list
        ? { ...p, lists: { ...p.lists, [id]: { length, bits } } }
        : { ...p, variableBits: { ...p.variableBits, [id]: bits } },
    );
  }

  function setBoard(board: BoardId) {
    setProject((p) => ({ ...p, board }));
  }

  /** Replaces everything in the editor with `next` (the workspace reloads through Blockly). */
  function loadProject(next: FabricProject) {
    setProject((p) => ({ ...next, workspace: p.workspace }));
    ws.current?.load(next.workspace);
  }

  // ------------------------------------------------------------------ HDL files
  function setTop(value: string) {
    setProject((p) => ({
      ...p,
      top: value === '' ? { kind: 'blocks' } : { kind: 'hdl', module: value },
    }));
  }

  function updateFile(name: string, content: string) {
    setProject((p) => ({
      ...p,
      files: p.files.map((f) => (f.name === name ? { ...f, content } : f)),
    }));
  }

  function checkFileName(name: string, except?: string): string | null {
    if (!HDL_FILE_NAME.test(name))
      return 'Use letters, digits, _ or -, ending in .sv (SystemVerilog) or .v (Verilog).';
    if (RESERVED_FILE_NAMES.includes(name)) return 'Fabric uses that name itself.';
    if (project.files.some((f) => f.name.toLowerCase() === name.toLowerCase() && f.name !== except))
      return 'There is already a file with that name.';
    return null;
  }

  async function newFile(ext: 'sv' | 'v') {
    setMenuOpen(false);
    const taken = new Set(project.files.map((f) => f.name));
    let n = 1;
    let suggestion = project.files.length === 0 ? `main.${ext}` : `module${n}.${ext}`;
    while (taken.has(suggestion)) suggestion = `module${++n}.${ext}`;
    const name = (await dialogs.prompt('File name', suggestion))?.trim();
    if (!name) return;
    const problem = checkFileName(name);
    if (problem) return void (await dialogs.alert(problem));
    const module = name.replace(/\.s?v$/, '').replace(/[^A-Za-z0-9_]/g, '_');
    const content = name.endsWith('.sv') ? SV_TEMPLATE(module) : V_TEMPLATE(module);
    const firstFile = project.files.length === 0;
    const noBlocks = !(project.workspace.blocks?.blocks?.length ?? 0);
    setProject((p) => ({
      ...p,
      files: [...p.files, { name, content }],
      top: firstFile && noBlocks ? { kind: 'hdl', module } : p.top,
    }));
    setDoc(`file:${name}`);
  }

  async function renameFile(name: string) {
    const next = (await dialogs.prompt('Rename file', name))?.trim();
    if (!next || next === name) return;
    const problem = checkFileName(next, name);
    if (problem) return void (await dialogs.alert(problem));
    setProject((p) => ({
      ...p,
      files: p.files.map((f) => (f.name === name ? { ...f, name: next } : f)),
    }));
    setDoc(`file:${next}`);
  }

  async function deleteFile(name: string) {
    if (
      !(await dialogs.confirm(`Delete ${name}? This can't be undone.`, {
        confirmLabel: 'Delete',
        danger: true,
      }))
    )
      return;
    setProject((p) => ({ ...p, files: p.files.filter((f) => f.name !== name) }));
    setDoc('blocks');
  }

  async function importHdl(list: FileList) {
    const added: { name: string; content: string }[] = [];
    for (const file of Array.from(list)) {
      const name = file.name.replace(/[^A-Za-z0-9_.-]/g, '_');
      const problem = checkFileName(name);
      if (problem) {
        await dialogs.alert(`${file.name}: ${problem}`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        await dialogs.alert(`${file.name} is too big (over ${MAX_FILE_BYTES / 1024} KB).`);
        continue;
      }
      added.push({ name, content: await file.text() });
    }
    if (added.length === 0) return;
    setProject((p) => ({ ...p, files: [...p.files, ...added] }));
    setDoc(`file:${added[0]!.name}`);
  }

  async function copyToFile(name: string, content: string) {
    let fileName = name;
    let n = 2;
    while (project.files.some((f) => f.name === fileName))
      fileName = name.replace(/\.(s?v)$/, `_${n++}.$1`);
    const module = /\bmodule\s+(\w+)/.exec(content)?.[1];
    setProject((p) => ({ ...p, files: [...p.files, { name: fileName, content }] }));
    setDoc(`file:${fileName}`);
    if (
      module &&
      (await dialogs.confirm(
        `Added ${fileName}. Run module ${module} on the board instead of the blocks?`,
        { confirmLabel: 'Run the code', cancelLabel: 'Keep running the blocks' },
      ))
    )
      setTop(module);
  }

  function uniqueModuleName(base: string) {
    let n = 1;
    while (modules.some((m) => m.name === `${base}${n}`)) n++;
    return `${base}${n}`;
  }

  function newDesign(kind: 'fsm' | 'dp') {
    setMenuOpen(false);
    const id = `${kind}${Date.now().toString(36)}`;
    if (kind === 'fsm') {
      const design = newFsmDesign(uniqueModuleName('fsm'), id);
      setProject((p) => ({ ...p, fsms: [...p.fsms, design] }));
      setDoc(`fsm:${id}`);
    } else {
      const design = newDatapathDesign(uniqueModuleName('datapath'), id);
      setProject((p) => ({ ...p, datapaths: [...p.datapaths, design] }));
      setDoc(`dp:${id}`);
    }
  }

  async function deleteDesign(kind: 'fsm' | 'dp', id: string, name: string) {
    if (
      !(await dialogs.confirm(`Delete the design ${name}? This can't be undone.`, {
        confirmLabel: 'Delete',
        danger: true,
      }))
    )
      return;
    setProject((p) =>
      kind === 'fsm'
        ? { ...p, fsms: p.fsms.filter((d) => d.id !== id) }
        : { ...p, datapaths: p.datapaths.filter((d) => d.id !== id) },
    );
    setDoc('blocks');
  }

  function openLine(file: string, line: number) {
    const fsm = project.fsms.find((d) => `${d.name}.sv` === file);
    if (fsm) return setDoc(`fsm:${fsm.id}`);
    const dp = project.datapaths.find((d) => `${d.name}.sv` === file);
    if (dp) return setDoc(`dp:${dp.id}`);
    if (!project.files.some((f) => f.name === file)) return;
    setDoc(`file:${file}`);
    setReveal({ file, line, nonce: Date.now() });
  }

  async function duplicate() {
    setMenuOpen(false);
    if (!meta) return;
    try {
      await save();
      const res = await api.post<{ project: ProjectDetails }>(`/api/projects/${meta.id}/duplicate`);
      navigate(`/projects/${res.project.id}/edit`, { state: { fresh: res.project } });
    } catch (e) {
      await dialogs.alert(errorMessage(e));
    }
  }

  async function remix() {
    if (!meta) return;
    if (!user) {
      navigate('/login', { state: { from: `/projects/${meta.id}/edit` } });
      return;
    }
    try {
      const res = await api.post<{ project: ProjectDetails }>(`/api/projects/${meta.id}/remix`);
      const updated = await api.patch<{ project: ProjectDetails }>(
        `/api/projects/${res.project.id}`,
        { data: project },
      );
      navigate(`/projects/${updated.project.id}/edit`, { state: { fresh: updated.project } });
    } catch (e) {
      await dialogs.alert(errorMessage(e));
    }
  }

  async function toggleShare() {
    if (!meta) return;
    try {
      const res = await api.patch<{ project: ProjectDetails }>(`/api/projects/${meta.id}`, {
        isPublic: !meta.isPublic,
      });
      setMeta(res.project);
      if (res.project.isPublic) {
        await dialogs.alert(
          `Shared! Anyone can now see it at ${window.location.origin}/projects/${meta.id}`,
        );
      }
    } catch (e) {
      await dialogs.alert(errorMessage(e));
    }
  }

  function downloadProject() {
    downloadBlob(
      `${slug(title)}.fabric.json`,
      JSON.stringify({ fabric: 1, title, project }, null, 2),
      'application/json',
    );
  }

  async function uploadProject(file: File) {
    try {
      const json = JSON.parse(await file.text()) as { project?: unknown; title?: unknown };
      const next = parseProject(json.project ?? json);
      if (
        !(await dialogs.confirm('Replace the blocks in this project with the file?', {
          confirmLabel: 'Replace',
        }))
      )
        return;
      loadProject(next);
      if (typeof json.title === 'string' && !readOnly) setTitle(json.title.slice(0, 80));
    } catch {
      await dialogs.alert("That file isn't a Fabric project.");
    }
  }

  async function newProject() {
    setMenuOpen(false);
    if (
      mode.kind === 'draft' &&
      !(await dialogs.confirm('Start over with an empty project? This draft will be cleared.'))
    )
      return;
    storage.remove(DRAFT_KEY);
    if (mode.kind === 'draft') {
      loadProject(starterProject());
      setTitle('Untitled project');
    } else {
      navigate('/editor');
    }
  }

  const statusText: Record<SaveStatus, string> = {
    saved: meta ? 'All changes saved' : '',
    saving: 'Saving…',
    unsaved: 'Unsaved changes',
    error: "Couldn't save. Retrying when you make a change.",
    local: 'Saved in this browser. Log in to keep it.',
    readonly: '',
    conflict: 'Changed elsewhere: choose a version',
  };

  return (
    <div className="editor">
      <header className="editor-bar">
        <Link to="/" className="editor-logo" aria-label="Fabric home">
          <LogoMark size={26} />
        </Link>
        <div
          className="file-menu"
          onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setMenuOpen(false)}
        >
          <button
            className="bar-button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-expanded={menuOpen}
          >
            File ▾
          </button>
          {menuOpen && (
            <div className="menu" role="menu">
              <button role="menuitem" onClick={newProject}>
                New project
              </button>
              {user && !readOnly && mode.kind !== 'tutorial' && (
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void save();
                  }}
                >
                  Save now <kbd>Ctrl/⌘ S</kbd>
                </button>
              )}
              {meta?.canEdit && (
                <button role="menuitem" onClick={duplicate}>
                  Duplicate
                </button>
              )}
              <button role="menuitem" onClick={() => newFile('sv')}>
                New SystemVerilog file (.sv)
              </button>
              <button role="menuitem" onClick={() => newFile('v')}>
                New Verilog file (.v)
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  hdlInput.current?.click();
                }}
              >
                Import .sv / .v files
              </button>
              <button role="menuitem" onClick={() => newDesign('fsm')}>
                New FSM design (draw states)
              </button>
              <button role="menuitem" onClick={() => newDesign('dp')}>
                New datapath design (draw components)
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  downloadProject();
                }}
              >
                Download to your computer
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  fileInput.current?.click();
                }}
              >
                Load from your computer
              </button>
              {user && (
                <Link role="menuitem" to="/mystuff">
                  My Stuff
                </Link>
              )}
            </div>
          )}
          <input
            ref={hdlInput}
            type="file"
            accept=".sv,.v"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) void importHdl(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void uploadProject(file);
              e.target.value = '';
            }}
          />
        </div>
        <Link to="/tutorials" className="bar-button">
          Tutorials
        </Link>
        {mode.kind === 'tutorial' ? (
          <span className="editor-title-text">Tutorial: {mode.tutorial.title}</span>
        ) : (
          <input
            className="title-input"
            value={title}
            maxLength={80}
            readOnly={readOnly}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => !title.trim() && setTitle('Untitled project')}
            aria-label="Project title"
          />
        )}
        <span className={`save-status ${status}`} aria-live="polite">
          {statusText[status]}
        </span>
        <div className="nav-spacer" />
        <label className="top-picker" title="What runs on the virtual board and on the FPGA">
          <span>Runs on the board</span>
          <select
            className="select select-small"
            value={project.top.kind === 'hdl' ? project.top.module : ''}
            onChange={(e) => setTop(e.target.value)}
            disabled={readOnly}
          >
            <option value="">Blocks</option>
            {modules.map((m) => (
              <option key={`${m.file}:${m.name}`} value={m.name}>
                module {m.name} ({m.file})
              </option>
            ))}
            {project.top.kind === 'hdl' &&
              !modules.some((m) => m.name === (project.top as { module: string }).module) && (
                <option value={project.top.module}>module {project.top.module} (missing)</option>
              )}
          </select>
        </label>
        {meta?.canEdit && (
          <>
            <Link className="bar-button" to={`/projects/${meta.id}`}>
              Project page
            </Link>
            <button
              className={`btn btn-small ${meta.isPublic ? 'btn-ghost-light' : 'btn-share'}`}
              onClick={toggleShare}
            >
              {meta.isPublic ? 'Unshare' : 'Share'}
            </button>
          </>
        )}
        {readOnly && (
          <button className="btn btn-small btn-share" onClick={remix}>
            Remix
          </button>
        )}
        <UserMenu />
      </header>

      {readOnly && meta && (
        <div className="readonly-banner">
          You're looking inside <strong>{meta.title}</strong> by {meta.owner.displayName}. Try
          anything, but changes aren't saved.{' '}
          <button className="btn btn-link" onClick={remix}>
            Remix
          </button>{' '}
          to make your own copy.
        </div>
      )}

      <div className="editor-body">
        <div className={`workspace-pane ${wide ? 'hidden-by-wide' : ''}`}>
          <div className="doc-tabs" role="tablist" aria-label="Open documents">
            <button
              role="tab"
              aria-selected={doc === 'blocks'}
              className={project.top.kind === 'blocks' ? 'is-top' : ''}
              onClick={() => setDoc('blocks')}
              title={project.top.kind === 'blocks' ? 'Runs on the board' : undefined}
            >
              Blocks
            </button>
            {project.files.map((f) => {
              const isTop = modules.some(
                (m) =>
                  m.file === f.name && project.top.kind === 'hdl' && m.name === project.top.module,
              );
              const errors = diagnostics.filter(
                (d) => d.file === f.name && d.severity === 'error',
              ).length;
              return (
                <span
                  key={f.name}
                  className={`doc-tab ${doc === `file:${f.name}` ? 'active' : ''}`}
                >
                  <button
                    role="tab"
                    aria-selected={doc === `file:${f.name}`}
                    className={isTop ? 'is-top' : ''}
                    onClick={() => setDoc(`file:${f.name}`)}
                    onDoubleClick={() => !readOnly && void renameFile(f.name)}
                    title={`${isTop ? 'Runs on the board. ' : ''}Double-click to rename`}
                  >
                    {f.name}
                    {errors > 0 && <span className="count">{errors}</span>}
                  </button>
                  {!readOnly && (
                    <button
                      className="doc-close"
                      aria-label={`Delete ${f.name}`}
                      onClick={() => void deleteFile(f.name)}
                    >
                      ×
                    </button>
                  )}
                </span>
              );
            })}
            {[
              ...project.fsms.map((d) => ({ kind: 'fsm' as const, d, icon: '◇' })),
              ...project.datapaths.map((d) => ({ kind: 'dp' as const, d, icon: '▦' })),
            ].map(({ kind, d, icon }) => {
              const key: Doc = `${kind}:${d.id}`;
              return (
                <span key={key} className={`doc-tab ${doc === key ? 'active' : ''}`}>
                  <button
                    role="tab"
                    aria-selected={doc === key}
                    className={runningModule === d.name ? 'is-top' : ''}
                    onClick={() => setDoc(key)}
                    title={kind === 'fsm' ? 'FSM design' : 'Datapath design'}
                  >
                    {icon} {d.name}
                  </button>
                  {!readOnly && (
                    <button
                      className="doc-close"
                      aria-label={`Delete ${d.name}`}
                      onClick={() => void deleteDesign(kind, d.id, d.name)}
                    >
                      ×
                    </button>
                  )}
                </span>
              );
            })}
            {!readOnly && (
              <button
                className="doc-add"
                onClick={() => void newFile('sv')}
                title="New SystemVerilog file"
              >
                + File
              </button>
            )}
            {currentFile && (
              <button
                className="doc-add doc-download"
                onClick={() => downloadBlob(currentFile.name, currentFile.content, 'text/plain')}
              >
                Download {currentFile.name}
              </button>
            )}
          </div>
          <div className="doc-body" hidden={doc !== 'blocks'}>
            <BlocklyWorkspace
              ref={ws}
              initial={initial.project.workspace}
              variableBits={project.variableBits}
              onChange={onWorkspaceChange}
              onSelect={setSelected}
              onCreateVariableClicked={() => setVarDialog('variable')}
              onCreateListClicked={() => setVarDialog('list')}
              lists={project.lists}
              onToggleBreakpoint={sim.debug.toggleBlockBreakpoint}
            />
          </div>
          {currentFsm && (
            <div className="doc-body doc-scroll">
              <FsmDesigner
                design={currentFsm}
                readOnly={readOnly}
                onChange={(d) =>
                  setProject((p) => ({ ...p, fsms: p.fsms.map((x) => (x.id === d.id ? d : x)) }))
                }
                active={(() => {
                  if (!hdlSim || runningModule !== currentFsm.name) return null;
                  const v = hdlSim.signal('state') ? hdlSim.get('state') : null;
                  return v === null ? null : (currentFsm.states[Number(v)]?.id ?? null);
                })()}
                diagnostics={diagnostics.filter((d) => d.file === `${currentFsm.name}.sv`)}
                nameTaken={moduleCount(currentFsm.name) > 1}
              />
            </div>
          )}
          {currentDp && (
            <div className="doc-body doc-scroll">
              <DatapathDesigner
                design={currentDp}
                readOnly={readOnly}
                onChange={(d) =>
                  setProject((p) => ({
                    ...p,
                    datapaths: p.datapaths.map((x) => (x.id === d.id ? d : x)),
                  }))
                }
                valueOf={
                  hdlSim && runningModule === currentDp.name
                    ? (name) => {
                        if (!hdlSim.signal(name)) return null;
                        const v = hdlSim.get(name);
                        return v === null ? 'x' : v.toString();
                      }
                    : null
                }
                diagnostics={diagnostics.filter((d) => d.file === `${currentDp.name}.sv`)}
                nameTaken={moduleCount(currentDp.name) > 1}
              />
            </div>
          )}
          {currentFile && (
            <div className="doc-body">
              <CodeEditor
                value={currentFile.content}
                onChange={(text) => updateFile(currentFile.name, text)}
                readOnly={readOnly}
                problems={diagnostics
                  .filter((d) => d.file === currentFile.name && d.line)
                  .map((d) => ({ line: d.line!, severity: d.severity, message: d.message }))}
                reveal={reveal && reveal.file === currentFile.name ? reveal : null}
              />
            </div>
          )}
        </div>
        <aside className={`side-pane ${wide ? 'wide' : ''}`}>
          <Stage sim={sim} />
          <div className="tabs" role="tablist">
            <button
              className="tab-expand"
              onClick={() => setWide((w) => !w)}
              title={
                wide
                  ? 'Make the panel narrow again'
                  : 'Make the panel wide (for waveforms and diagrams)'
              }
              aria-pressed={wide}
            >
              {wide ? '⇥' : '⇤'}
            </button>
            {mode.kind === 'tutorial' && (
              <button
                role="tab"
                aria-selected={tab === 'tutorial'}
                onClick={() => setTab('tutorial')}
              >
                Tutorial
              </button>
            )}
            <button
              role="tab"
              aria-selected={tab === 'problems'}
              onClick={() => setTab('problems')}
            >
              Problems {problemCount > 0 && <span className="count">{problemCount}</span>}
            </button>
            <button role="tab" aria-selected={tab === 'debug'} onClick={() => setTab('debug')}>
              Debug
            </button>
            <button role="tab" aria-selected={tab === 'fsm'} onClick={() => setTab('fsm')}>
              FSM
            </button>
            <button
              role="tab"
              aria-selected={tab === 'datapath'}
              onClick={() => setTab('datapath')}
            >
              Datapath
            </button>
            <button role="tab" aria-selected={tab === 'verilog'} onClick={() => setTab('verilog')}>
              Code
            </button>
            <button role="tab" aria-selected={tab === 'build'} onClick={() => setTab('build')}>
              Build
            </button>
          </div>
          <div className="tab-panel" role="tabpanel">
            {tab === 'tutorial' && mode.kind === 'tutorial' && (
              <TutorialPanel
                tutorial={mode.tutorial}
                project={project}
                onLoadSolution={() => loadProject(mode.tutorial.solution())}
              />
            )}
            {tab === 'problems' && (
              <ProblemsPanel
                diagnostics={diagnostics}
                onSelect={(id) => {
                  setDoc('blocks');
                  ws.current?.selectBlock(id);
                }}
                onOpenLine={openLine}
                analyzing={sim.hdl.state === 'analyzing'}
                kind={sim.kind}
              />
            )}
            {tab === 'debug' && (
              <DebugPanel
                sim={sim}
                onSelectBlock={(id) => {
                  setDoc('blocks');
                  ws.current?.selectBlock(id);
                }}
                selectedBlockId={selected}
                onOpenLine={openLine}
              />
            )}
            {tab === 'fsm' && (
              <FsmPanel
                sim={sim}
                layouts={project.layouts}
                onLayoutChange={(id, positions) =>
                  setProject((p) => ({ ...p, layouts: { ...p.layouts, [id]: positions } }))
                }
                onSelectBlock={(id) => {
                  setDoc('blocks');
                  ws.current?.selectBlock(id);
                }}
                onOpenLine={openLine}
              />
            )}
            {tab === 'datapath' && (
              <DatapathPanel
                sim={sim}
                project={project}
                onOpenLine={openLine}
                onSelectBlock={(id) => {
                  setDoc('blocks');
                  ws.current?.selectBlock(id);
                }}
              />
            )}
            {tab === 'verilog' && (
              <VerilogPanel
                hdlModule={sim.hdl.module}
                onCopyToFile={
                  readOnly ? undefined : (name, content) => void copyToFile(name, content)
                }
                project={project}
                board={project.board}
                selectedBlockId={selected}
                parentOf={parentOf}
              />
            )}
            {tab === 'build' && (
              <BuildPanel
                project={project}
                title={title}
                board={project.board}
                onBoardChange={setBoard}
              />
            )}
          </div>
        </aside>
      </div>

      {varDialog && (
        <VariableDialog
          existing={ws.current?.variableNames() ?? []}
          onCreate={createVariable}
          list={varDialog === 'list'}
          onClose={() => setVarDialog(false)}
        />
      )}
    </div>
  );
}
