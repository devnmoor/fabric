# Handoff

Working notes so the next work session can pick up exactly where the last one stopped. Update
this file after every significant change.

_Last updated: 2026-11-25 (session 2)_

## Current state (end of session 2) — read this first

All round 2 requirements are implemented, tested and pushed; CI is green on `main`
(lint, format, typecheck, unit/integration tests incl. PostgreSQL 16, `e2e.mjs`,
`e2e-hdl.mjs`, Docker build). Nothing is uncommitted. There is no outstanding task.

Known limits (documented in `docs/HDL.md`, `docs/LANGUAGE.md`, README):

- HDL simulator: one clock (`clk`, rising edge), no latches, no combinational loops; Yosys's
  synthesizable SystemVerilog subset (no classes/interfaces/assertions).
- Debugger history keeps the last 5,000 ticks; FSM extraction stops at 64 states and offers
  registers up to 10 bits; datapath diagrams show the first 250 cells unless "Show everything".
- HDL analysis needs the server (`/api/hdl/analyze`, 40 requests/minute per visitor).
- Password reset: teachers (for accounts they created) or the admin CLI; no email.
- Not deployed to a host; Tang Nano 9K builds need internet; no WebUSB flashing.

Ideas if the user asks for more: Scratch "add item / delete item" (dynamic list length),
multi-clock simulation, BRAM inference hints for big lists, collaborative editing, an
"explain this transition" hover in FSM diagrams, more tutorials covering HDL and designers.

### Session 3 (2026-11-25 22:02 ET): "for the datapath it says: yosys failed"

- Could not reproduce in the cloud workspace: every tutorial (solution and starter), the empty
  project and every sample program (incl. lists and bit operations) analyze fine, also 40 runs
  in one worker without memory growth. The exact text "yosys failed" (no exit code) only came
  from `run()` in `packages/toolchain/src/build.ts` when Yosys _crashed_ (WebAssembly trap or
  JS exception) instead of exiting, and that path discarded the reason. Likely specific to the
  user's Mac (Node version / memory) or a Yosys crash on her particular design.
- Fix: `run()` now throws `ToolError(..., crashed = true)` with the reason ("yosys crashed
  (RuntimeError: …)") and logs the stack; `analyzeHdl` retries with a lighter script (no
  `opt`/`check`) after a crash and marks `crashed: true` if both fail; `BuildPool` retries a
  crashed task once in a fresh worker (also when the worker thread dies);
  `/api/hdl/analyze` logs crashes with the Yosys log tail and returns `log` for crashes; the
  Datapath tab shows the reason, a "Try again" button and "Details". Test: `tool crashes` in
  `packages/toolchain/test/hdl.test.ts`.
- If she still sees it: ask for the message/Details text and `node -v` from her terminal.

## The user and what they asked for

The user (Nora) asked, in order:

1. Expand two app ideas in her Google Doc (Apple Pencil handwriting autocomplete "Ghost Ink";
   Scratch-style block programming for FPGAs "Fabric") and edit the doc. **Done.**
2. "When I say Scratch I am referring to scratch.mit.edu": Fabric must look and behave like
   Scratch (puzzle blocks, hat blocks, scripts run in parallel, green flag). **Done** in the doc
   and in the app.
3. Create a GitHub repo for Fabric and build the entire app: really organized, complete,
   deployment-level, ready for use, backend fully done. **Done**: private repo
   `devnmoor/fabric` (she chose private).
4. "How do I run it, do I need to clone in VS Code?" Answered: clone with VS Code's
   **Git: Clone**, `npm install`, `npm run dev`, open http://localhost:5173.
5. "Users can't log in or sign up. Answer briefly what needs to be done." Fixed (below).
6. Keep this HANDOFF.md checkpoint file current and save work incrementally.

## Round 2 requirements (2026-11-25 16:32 ET, verbatim intent)

The user asked to continue developing Fabric with:

1. Complete account creation, authentication, and persistent project saving.
2. Support both SystemVerilog (`.sv`) and Verilog (`.v`) files.
3. Expand the HDL blocks and components: easy for beginners, but don't oversimplify for
   advanced users.
4. A comprehensive debugging feature.
5. An interactive FSM state-transition diagram designer and visualizer.
6. An interactive datapath diagram designer and visualizer.
7. Where feasible, generate these diagrams automatically from the user's HDL and let users
   interact with them to understand hardware behavior.

Process rules: checkpoint here after every significant step, commit and push milestones,
document decisions, files, bugs and test status, and never break the auth fix from round 1.
Interpret incomplete wording in the most useful, technically sound way and record assumptions.

### Assumptions and interpretation

- **(1) Accounts/saving** already worked end to end (sign-up, login, sessions, autosave). "Complete"
  is read as closing the gaps: save-conflict detection between two tabs/devices (revision
  numbers, HTTP 409), an explicit Save button and Ctrl/Cmd+S, a warning before leaving with
  unsaved changes, saving every new kind of project content (HDL files, FSM and datapath
  designs, diagram layouts), keeping a signed-out draft when you sign up (offer to save it),
  duplicating projects, and a password reset path that needs no email service: teachers can
  reset passwords for students in their classes, and an admin CLI script can reset anyone's.
  Email-based reset is out of scope (no mail provider); documented.
- **(2) SV/Verilog**: projects gain HDL files (`.sv` parsed as SystemVerilog, `.v` as
  Verilog-2005) edited in a code editor with highlighting; import/export files; generated
  code downloadable as `.v` or `.sv`. A project's "top" is either the block program or an HDL
  module. HDL is parsed and elaborated by **Yosys** (already shipped as WebAssembly), which
  supports the synthesizable SystemVerilog subset (no classes/UVM/assertions/interfaces
  beyond basics). The HDL top module connects to the board by port name: any subset of
  `clk`, `btn[3:0]`, `sw[3:0]`, `led[7:0]`, `display_value[31:0]`, `display_on`. A parameter
  named `CLK_HZ`, if present, is set to 1000 in the simulator (1 tick = 1 ms, same as blocks)
  and to the board clock in hardware builds.
- **HDL simulation** runs in the browser on a cycle-based simulator for Yosys's coarse-grain
  netlist (`$add`, `$mux`, `$dff`, `$mem_v2`, ...), single clock domain `clk` (posedge),
  sync and async resets. The server runs Yosys (`POST /api/hdl/analyze`) and returns the
  netlist; the browser simulates it. Unsupported constructs (latches, multiple clocks) give
  clear errors.
- **(3) Blocks**: add advanced operators (bitwise and/or/xor/not, shifts, bit select, bit
  slice, concatenate, ≤ ≥ ≠), Scratch-style **lists** that become memories (RAM/register
  arrays), and edge/event sensing. Advanced users can also drop to HDL files at any time.
- **(4) Debugging**: one debugger for blocks and HDL: run/pause/step/step-N, breakpoints on
  blocks, conditional breakpoints on signals (equals, changes, rises), waveform viewer with
  cursor and zoom, watch values, history scrubbing (time travel), VCD export for GTKWave.
- **(5) FSM**: visualizer generated automatically (each block script is an FSM; for HDL,
  Yosys `fsm_detect`/`fsm_extract`, with SystemVerilog enum names; plus "observed FSM" built
  from simulation for any register), with live current-state highlighting, click-to-source,
  draggable layout. Designer: draw states and transitions with conditions and Moore outputs,
  generates SystemVerilog that can be simulated, used as top or instantiated.
- **(6) Datapath**: visualizer generated from the Yosys netlist of either the block program or
  HDL (cells as components, buses as wires, live values during simulation, click-to-source).
  Designer: place components (registers, adders, muxes, comparators, logic, constants,
  inputs/outputs), wire ports, set widths; generates SystemVerilog.

### Plan (milestones; tick when committed)

- [x] M1 Accounts/saving completion (revisions + 409, Save/Ctrl+S, unsaved warning, draft
      kept on sign-up, duplicate, teacher password reset, admin reset script)
- [x] M2 Project format v2 (HDL files, top selection, designs, layouts; v1 migrates) + code
      editor + import/export `.v`/`.sv`
- [x] M3 Yosys analysis endpoint + netlist simulator + HDL on the virtual board + HDL builds
- [x] M4 Advanced blocks (bitwise, shifts, slices, ≤≠≥, lists/memories)
- [x] M5 Debugger (breakpoints, waveforms, history, VCD)
- [x] M6 FSM visualizer (blocks, HDL, observed) + FSM designer
- [x] M7 Datapath visualizer + datapath designer
- [x] M8 Docs, e2e coverage (CI result: see progress log)

### Progress log (newest last)

- 16:40 Plan written. Starting M1.
- M1 done. Server: `projects.revision` + `users.managed_by_id` (migration
  `apps/server/drizzle/0001_accounts_and_revisions.sql`); `PATCH /api/projects/:id` takes
  `baseRevision` and answers 409 with `error.details.project`; `POST /api/projects/:id/duplicate`;
  `POST /api/classes/:id/students` (teacher bulk-creates accounts, returns passwords once);
  `POST /api/classes/:id/members/:userId/password` (only for accounts that teacher created);
  `apps/server/src/admin-cli.ts` (`npm run admin -w @fabric/server -- reset-password <user>`,
  `set-role`, `list-users`; prod: `node apps/server/dist/admin-cli.js ...`). Tests:
  `apps/server/test/accounts.test.ts`. Web: `EditorPage.tsx` saves are serialized (no overlapping
  PATCHes), send `baseRevision`, conflict dialog (keep mine = save with `force`, or load theirs),
  Ctrl/Cmd+S, signed-out draft is saved to the account on sign-in, File → Duplicate;
  `ClassPages.tsx` "Create student accounts" + "Reset password". `dialogs.confirm` gained
  `cancelLabel`.
- Project format v2 is ALREADY in place (done early, part of M2): `packages/core/src/project.ts`
  defines `version: 2` with `lists`, `top`, `files`, `fsms`, `datapaths`, `layouts`;
  `parseProject` accepts v1 or v2 and returns v2; `migrateProject` upgrades stored data (used by
  the server when reading). `MAX_PROJECT_BYTES` is now 1 MB.
- Browser-tested later in session 2 (`scripts/e2e.mjs`): the conflict dialog ("Load the other
  version") and creating student accounts + resetting a password from the class page.

### Session 2 progress (started 20:02 ET)

- Verified on resume: working tree clean, `main` == `origin/main` (2a37e74), CI green on all
  commits.
- DONE + tested: `packages/core/src/hdl/sim.ts` (`NetlistSimulator`, exported from core) and
  `packages/toolchain/src/analyze.ts` (`analyzeHdl`, `parseMessages`); `BuildPool.analyze()`
  runs analysis jobs on the same worker (`worker.ts` takes `{kind:'build'|'analyze'}` tasks).
  `packages/toolchain/test/hdl.test.ts`: 6 SV/Verilog designs (counter, enum FSM, memories with
  sync+async reads and init, signed arithmetic/shifts/div/mod, async reset, generate +
  hierarchy) match Icarus Verilog cycle by cycle for 300 random cycles; error tests (syntax
  error with file/line, missing module, latch, derived clock, comb loop), snapshot/restore.
- DONE: board wrapper renamed `top` → `fabric_board` (`BOARD_TOP`, file `fabric_board.v`);
  `boardTopVerilog(board, design?)` can wrap an HDL top (connects only declared ports, narrower
  widths, sets `CLK_HZ`). `buildBitstream` takes `top` (default `fabric_board`) and reads `.sv`
  with `-sv`.

- DONE + tested: FSM graphs. `packages/core/src/fsm-graph.ts` (`FsmGraph` model,
  `scriptFsmGraph`/`programFsmGraphs` for block scripts: idle + one state per block, readable
  conditions; `observedFsmGraph` from a value history). `packages/core/src/hdl/fsm-extract.ts`
  (`extractFsm(sim, signal)`, `fsmCandidates`, `NetlistNamer` for readable expressions,
  `negate`): partial 3-valued evaluation, branches on the nearest unknown mux select (following
  only active mux inputs) or on an input/register bit for enables; sync/async reset shown as a
  note; paths simplified (a&&b + a&&!b → a). Block simulator snapshot now has `scriptStates`.
  `NetlistSimulator.evaluate(forced)` supports forcing bits. Tests:
  `packages/toolchain/test/fsm.test.ts`, block graph test in `core/test/compiler.test.ts`.
- DONE + tested: server `POST /api/hdl/analyze` (`apps/server/src/routes/hdl.ts`; open to
  signed-out visitors, 40/min, 4 MB body; sets `CLK_HZ=1000` when the top declares it; cached
  in `CachedBuildService.analyze`). The worker pool is now always created; `BUILDS_ENABLED`
  only turns bitstream builds off. `POST /api/build` builds HDL-top projects
  (`prepareHdlHardware` in `routes/build.ts`: analyze → `checkTopPorts` → `boardTopVerilog`
  with `CLK_HZ` = board clock). Core: `projectHdlFiles`, `simParams`, `RESERVED_FILE_NAMES`
  (`hdl/project-hdl.ts`); `hdl/generate.ts` is a stub where designer-generated files will go.
  Global body limit 2 MB. Server tests: `apps/server/test/hdl.test.ts` (the test FakePool runs
  real Yosys for `analyze`).
- DONE (typechecks, e2e passes; HDL path not yet exercised in a browser): web simulation layer.
  `apps/web/src/sim/engine.ts` (`Engine` interface, `BlocksEngine`, `HdlEngine`,
  `formatValue`); `apps/web/src/editor/useSimulation.ts` rewritten: analyzes HDL through
  `/api/hdl/analyze` (debounced 600 ms, abortable) when `project.top.kind === 'hdl'`, builds
  the engine, reports HDL/sim problems as diagnostics (with file/line), and contains the
  debugger state: `History` (5000 ticks of samples + inputs, checkpoints every 32 ticks),
  block breakpoints, watchpoints (changes/rises/falls/==/!=/>/<), `seek(tick)` time travel
  (restore checkpoint + replay recorded inputs), `stepTicks(n)`, `setInput` for non-board HDL
  inputs, speed 10×. Block `Simulator` gained `checkpoint()/restore()/scriptRegisters()`.
  Deps added to web: CodeMirror 6 (+ legacy verilog mode), `@dagrejs/dagre`, `elkjs`.
- DONE + browser-tested (`scripts/e2e-hdl.mjs`, also in CI): HDL editing and the three
  visual tools.
  - Editor: document tabs over the main area (Blocks + one tab per HDL file, ▶ marks what runs,
    double-click renames, × deletes, "+ File", per-file download), File menu "New
    SystemVerilog/Verilog file" (templates in `CodeEditor.tsx`) and "Import .sv / .v files",
    "Runs on the board" picker (Blocks or any module found by `findModules`), problems with
    file:line jump to the line. `CodeEditor.tsx` = CodeMirror 6 + legacy verilog mode + lint
    markers. Side tabs: Problems, Debug, FSM, Datapath, Code (was "Verilog"), Build; ⇤ widens
    the side pane.
  - Debug tab (`DebugPanel.tsx`, `debug/Waveform.tsx`): Start/Continue/Pause, Step, +10, +100,
    ◀ Back (time travel), canvas waveforms (add/remove signals, dec/hex/bin, zoom, pan,
    follow, cursor, "Rewind to tick N"), VCD export, watchpoints, block breakpoints (Blockly
    right-click "Add breakpoint", red dashed outline), inputs for non-board HDL ports, table of
    all values at the cursor.
  - FSM tab (`FsmPanel.tsx`, `diagrams/FsmDiagram.tsx`): per block script, per HDL state
    register (auto candidates + any register ≤ 10 bits), and "observed" from history;
    dagre layout, drag (saved to `project.layouts`), pan/zoom, live current state, click → block
    or source line. Self loops on the left, initial arrow top-right.
  - Datapath tab (`DatapathPanel.tsx`, `diagrams/datapath.ts`, `DatapathDiagram.tsx`): ELK
    layered layout of the Yosys netlist (HDL top, or the Verilog generated from blocks via
    `/api/hdl/analyze` as `blocks.v`); live values on wires (HDL: live sim; blocks: shadow
    `NetlistSimulator` replaying recorded inputs); click → source line / block. >250 cells:
    partial with "Show everything".
  - Fixed: `negate()` no longer flips compound conditions.
- DONE + tested: designer code generators in `packages/core/src/hdl/generate.ts`
  (`generateFsmModule`/`checkFsmDesign`/`newFsmDesign`: enum state register, first matching
  transition wins, empty condition = always, Moore outputs, optional sync `reset` condition
  (new optional `FsmDesign.reset` field); `generateDatapathModule`/`checkDatapathDesign`/
  `newDatapathDesign`/`COMPONENTS` (input, output, const, reg (d, en), add, sub, mul, and, or,
  xor, not, eq, lt, gt, mux (s,a,b), shl, shr, slice, concat); `generatedDesignFiles` adds
  `<name>.sv` per design to `projectHdlFiles`). Tests: `packages/toolchain/test/designers.test.ts`.
- DONE + browser-tested: designer UIs. `apps/web/src/designers/FsmDesigner.tsx` (double-click
  adds a state, Shift-drag or "+ Transition" mode connects, properties panel for state name /
  Moore outputs / start state, transition condition + priority ↑, ports editor, reset
  condition, generated-code preview, live active state when the design runs as top) and
  `DatapathDesigner.tsx` (component palette, drag to move, drag output dot → input dot to wire,
  properties, live values on wires). Editor docs `fsm:<id>` / `dp:<id>` with ◇/▦ tabs; File menu
  "New FSM design" / "New datapath design"; problems in generated files jump to the design.
  `scripts/e2e-hdl.mjs` covers both designers running on the board.
- DONE: Code tab: "Download .sv", "Turn into an HDL file" (copies the generated Verilog as
  `blocks_design.v`, module `blocks_design`, offers to run it), and for HDL projects it shows
  the generated `fabric_board.v` wrapper for the chosen top. Fixed block-line lookup (1-based).
- DONE + tested (M4): advanced operator blocks in an "Bits (advanced)" toolbox section:
  bitwise AND/OR/XOR, "flip bits of", shift left/right, "bits HI to LO of", "bit N of X is 1?",
  and comparisons ≤ ≠ ≥. They reuse the existing IR (`ArithOp` gained & | ^ << >>, `CompareOp`
  gained <= >= !=; NOT/slice/bit-test are parsed into those ops), so simulator, Verilog and
  diagrams handle them. New sample program `bit-operations` passes the iverilog cross-check.
- DONE + tested (later in session 2): Scratch-style **lists** as memories. Blocks
  `fabric_list_replace` / `fabric_list_item` / `fabric_list_length` (style `list_blocks`,
  Blockly variable type `list`, sizes in `project.lists`); "Make a List" button + dialog
  (`VariableDialog` with `list` mode); parser (`ListDecl`, `listField`), AST (`item` NumExpr,
  `setItem` Stmt), lowering (target `{k:'item'}`, `FsmProgram.lists`), simulator
  (`Registers.lists`, `listContents()`), Verilog (`reg [b-1:0] listN_name [0:len-1]` with
  guarded 1-based read/write, initial-zero loop), descriptions, debugger signals (lists ≤ 32
  items). Sample `lists` passes the iverilog cross-check; a real iCEBreaker build with a list
  works; `e2e-hdl.mjs` step "lists" loads and runs a list program and checks the flyout.
- DONE: docs. New `docs/HDL.md` (HDL files, board port contract, `CLK_HZ`, supported subset,
  simulator rules, debugger, FSM/datapath diagrams, designers, blocks → code); README feature
  list + new screenshots (`docs/images/debugger.png`, `fsm.png`, `datapath.png`,
  `fsm-designer.png`, `datapath-designer.png`); LANGUAGE.md (≤≠≥, Bits (advanced), project
  format v2, lists not available); ARCHITECTURE.md (HDL pipeline, new routes, saving with
  revisions, web engine/debugger); DEPLOY.md (admin CLI); CONTRIBUTING.md.
- Fixed: `scripts/e2e.mjs` still clicked the old "Verilog" tab (renamed "Code"); this was why
  CI's end-to-end step failed on the previous pushes.
- Local test status (all green): lint, typecheck, format, core 43 tests, toolchain 31 (+1
  Gowin skipped), server 34 on PGlite and 34 on PostgreSQL 16, `e2e.mjs`, `e2e-hdl.mjs`.
  Note: the local PostgreSQL for `TEST_DATABASE_URL` must be started after a sandbox restart:
  `su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /tmp/pgdata -o '-p 5433 -k /tmp' -l /tmp/pg.log start"`.

### Earlier resume notes (session 1; steps 1 and 3 above are now done)

Committed but **unused and untested** (not exported from `packages/core/src/index.ts` yet):

- `packages/core/src/hdl/netlist.ts`: Yosys JSON types and helpers (`paramInt`, `parseSrc`,
  `enumLabels`, `isUserName`).
- `packages/core/src/hdl/board-ports.ts`: board port contract (`BOARD_PORTS`, `checkTopPorts`,
  `findModules`, `stripComments`, `declaresClockParam`, `CLOCK_PARAM = 'CLK_HZ'`,
  `SIM_CLOCK_HZ = 1000`).
- `Diagnostic` gained optional `file` and `line` (`compiler/diagnostics.ts`).

Verified Yosys facts (probe with `@yowasp/yosys` `runYosys`):

- Script that works: `read_verilog -sv main.sv; hierarchy -top main -chparam CLK_HZ 1000; proc;
flatten; opt; memory -nomap; opt_clean; write_json sim.json`. Cells seen: `$dffe $sdff $ne
$reduce_and $add $eq $mux $pmux $logic_not $mem_v2`. Use `read_verilog -sv` only for `.sv`.
- SystemVerilog enums survive: netnames get attributes `enum_value_00: "\IDLE"` etc.
  (`enumLabels()` reads them). Module has `parameter_default_values`.
- Yosys `fsm_detect` is unreliable (rejected a normal enum FSM as "self-resetting"), so **do not
  use it**. Planned instead: extract FSMs ourselves from the sim netlist by 3-valued evaluation:
  fix the state register to each value, set other inputs to X, walk the next-state mux tree,
  branch on X selects and label branches with the select net's description.
- Untested: whether `-chparam CLK_HZ` errors when the module has no such parameter (use
  `declaresClockParam` to decide whether to pass it).

Next steps, in order:

1. Write `packages/core/src/hdl/sim.ts` (`NetlistSimulator`): bits in a `Uint8Array` with values
   0/1/2(X); bit ids from Yosys map directly ('0'→0, '1'→1, 'x'/'z'→extra X slot); comb cells
   topologically sorted (error on loops), evaluated every tick; BigInt for arithmetic, per-bit
   3-valued logic for bitwise/mux/eq. Cells: unary/reduce/logic, bitwise, `$bwmux`, compares,
   add/sub/mul/div/mod/divfloor/modfloor/pow, shl/shr/sshl/sshr/shift/shiftx, mux/pmux/bmux/
   demux, concat/slice, lut; FFs `$dff $dffe $sdff $sdffe $sdffce $adff $adffe $dffsr $aldff`;
   `$mem_v2` (sync write, async or sync read). Errors with `src` for latches (`$dlatch`: explain
   "give it a default value"), negedge clocks, clocks other than top `clk`. Ignore `$print`,
   `$check`, `$scopeinfo`. Init FFs from netname `init` attribute, else 0 (matches iCE40).
   Tick = settle, compute all next states, apply, settle. API: `setInput`, `tick`, `get`,
   `signals`, `snapshot`/`restore`.
2. `packages/core/src/hdl/fsm-extract.ts` (above) and export everything from core index.
3. Toolchain `analyzeHdl({files, top, params})` running the Yosys script above in the existing
   worker pool (add a job type to `worker.ts`/`pool.ts`), parse errors
   (`file:line: ERROR: ...`). Tests in `packages/toolchain/test` cross-checking the simulator with
   iverilog on sample SV designs.
4. Server `POST /api/hdl/analyze` (rate limited, cached); HDL builds in `POST /api/build`
   (rename board wrapper module `top` → `fabric_board`, file `fabric_board.v`, update
   `build.ts -top`, `boards/index.ts`, tests, `VerilogPanel`); wrapper connects only the ports
   the HDL top declares and sets `CLK_HZ` to the board clock.
5. Web: code editor (CodeMirror 6 + `@codemirror/legacy-modes` verilog) for project files,
   import/export `.v`/`.sv`, top picker, run HDL on the virtual board, `.sv` export of generated
   code. Then M4–M8 as planned above.

## Round 1 bug fix: login/sign-up in development (2026-11-25, done)

**Cause.** In development (`npm run dev`), the browser talks to Vite on port 5173, which
proxies `/api` to the server on port 3000. Vite's string shorthand
`proxy: { '/api': 'http://localhost:3000' }` sets `changeOrigin: true`, which rewrites the
`Host` header to `localhost:3000`. The server's CSRF check (`apps/server/src/app.ts`, the
`onRequest` hook) compares the `Origin` header (`http://localhost:5173`) with `Host`, they
differ, and every POST (sign-up, login, saving) gets **403 "Requests from other websites are
not allowed."** Production (`npm start`, Docker, Render) was not affected: there the app and
API share one origin. The end-to-end test only ran against the production server, so it
missed this.

**Fix.** `apps/web/vite.config.ts`: the proxy is now
`{ '/api': { target: 'http://localhost:3000', changeOrigin: false } }` with a comment.

**Verified** (with curl through http://localhost:5173 while `npm run dev` ran): sign-up 201,
`/api/auth/me` returns the user, login 200, and a request with a foreign `Origin` is still
blocked with 403.

**Not done / optional:**

- The full browser test through the dev server (`node scripts/e2e.mjs http://localhost:5173`
  while `npm run dev` runs) was started and interrupted by the user. Optional.
- A CI regression check for the dev proxy (start `npm run dev`, POST a sign-up to port 5173,
  expect 201). Optional; not started.

**What the user must do:** `git pull`, then stop and restart `npm run dev` (Ctrl+C, then
`npm run dev`). If she deploys over plain HTTP (no HTTPS) with `NODE_ENV=production`, cookies
are `Secure` and won't stick: set `COOKIE_SECURE=false` or serve over HTTPS.

## Status of the commit for this fix

- [x] Fix written and verified with curl
- [x] Committed and pushed to `main` as `2c4ebc4` ("Fix sign-up and login in development")
- [ ] CI result for `2c4ebc4` not yet checked
- [x] User told what to do (`git pull`, restart `npm run dev`)

## Project state

Everything below is committed and pushed, and CI on GitHub is green (lint, format, typecheck,
all tests, PostgreSQL 16 tests, browser end-to-end test, Docker image build).

| Area                 | State                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/core`      | Done. Block language, FSM compiler, simulator, Verilog, boards, 5 tutorials. 41 tests                                                            |
| `packages/toolchain` | Done. YoWASP Yosys + nextpnr builds on a worker pool; idle workers stop after 1 min to free memory                                               |
| `apps/server`        | Done. Fastify 5, Drizzle, PostgreSQL or embedded PGlite; auth, projects, gallery, classes, progress, builds. 24 tests                            |
| `apps/web`           | Done. React 19 + Blockly 12 editor, virtual board, Verilog view, build panel, tutorials, explore, classes, settings                              |
| Deploy               | `Dockerfile`, `docker-compose.yml`, `render.yaml` (Render Standard 2 GB + Postgres), `.env.example`                                              |
| CI                   | `.github/workflows/ci.yml`                                                                                                                       |
| Docs                 | `README.md`, `docs/ARCHITECTURE.md`, `docs/LANGUAGE.md`, `docs/HARDWARE.md`, `docs/DEPLOY.md`, `CONTRIBUTING.md`, `SECURITY.md`, `LICENSE` (MIT) |

Known limits (already told to the user):

- Not deployed to a host yet; that needs her Render (or other) account.
- An FPGA build peaks at about 1.8 GB of server memory; plan for 2 GB.
- Tang Nano 9K is beta: its final packing step (Apicula in Pyodide) downloads Python packages
  and needs internet.
- No WebUSB flashing: students download the bitstream and run `iceprog` / `openFPGALoader`.
- The Docker image was built by CI but never run by us; the identical runtime file layout was
  run locally and passed the browser test.

## How to work on it

```sh
git clone https://github.com/devnmoor/fabric && cd fabric
npm install
npm run dev                      # web http://localhost:5173, API :3000
npm run lint && npm run format:check && npm run typecheck && npm test
npm run build && npm start       # production mode on :3000
node scripts/e2e.mjs [url]       # browser test; needs Chrome (CHROME_PATH)
```

Environment notes for a cloud workspace:

- Repo clone: `~/fabric`. Push with
  `git -C ~/fabric -c push.negotiate=true push origin main`.
- `gh api repos/devnmoor/fabric/actions/runs` works for checking CI (the runs list is under
  `workflow_runs`).
- Commit as Nora Moor, with no co-author or session trailer lines.
- Run `npx prettier --write HANDOFF.md` after editing this file, or CI's format check fails.
