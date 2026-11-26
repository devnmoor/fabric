# Architecture

Fabric is an npm-workspaces monorepo with two libraries and two apps:

```
            ┌──────────────── packages/core ────────────────┐
 blocks ──▶ │ parse ──▶ AST ──▶ lower ──▶ FSM IR ─┬─▶ simulator │ ◀── apps/web (browser)
 (JSON)     │                                     └─▶ Verilog   │ ◀── apps/server
            └───────────────────────────────────────────────────┘
                                                         │
                                       packages/toolchain ▼
                          Yosys ─▶ nextpnr ─▶ icepack / gowin_pack ─▶ bitstream
```

`@fabric/core` has no dependencies besides zod and runs unchanged in the browser and in
Node. The editor uses it to simulate and show Verilog instantly; the server uses the same code
to validate projects, check tutorials and prepare builds. There is one source of truth for what
a program means.

## packages/core

| Folder        | Contents                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| `blocks/`     | Block definitions (Blockly JSON), toolbox, colors, and a small builder DSL used by tests and tutorials |
| `project.ts`  | The saved project format (`FabricProject`, version 1) and its zod schema                               |
| `compiler/`   | `parse.ts` (Blockly JSON → AST), `lower.ts` (AST → FSM), diagnostics, descriptions                     |
| `sim/`        | The cycle-accurate simulator                                                                           |
| `verilog/`    | The Verilog generator                                                                                  |
| `boards/`     | Board pinouts, constraint files, top-level wrappers, flash commands                                    |
| `hardware.ts` | `prepareHardware(project, board)`: everything a build needs, or the reasons it can't build             |
| `tutorials/`  | Tutorial text, starter projects, solutions and automatic checks                                        |

### From blocks to a state machine

`parse` walks the Blockly workspace JSON. Only scripts under a hat block (`when ⚑ clicked`,
`when button … pressed`, `when I receive …`) count; loose blocks produce a warning. Problems
(an empty input, a variable that doesn't exist, a value that doesn't fit) become diagnostics
attached to the offending block, so the editor can put a warning on it.

`lower` turns each script into a finite-state machine, **one state per block**. It works in
continuation style: each statement is lowered knowing which state comes after it, so `forever`
is a jump back to its first state, `repeat 10` is a state that loads a down-counter followed by
a head state that tests it, and `if/else` is a branch state. States are then renumbered
depth-first so the generated Verilog reads top to bottom.

State kinds: `act` (do things, move on), `wait` (count clock cycles), `waitUntil`, `branch`,
`repeatInit`, `repeatHead`, `goto`, and `seq` (multi-cycle arithmetic, below).

### Timing rules

The simulator and the Verilog implement exactly the same rules:

- Every script advances one state per clock tick. All scripts run in parallel.
- Within a tick, every script reads the values from the start of the tick and all writes land
  together at the end (non-blocking assignment). If two scripts write the same variable or LED
  in the same tick, the later script in the workspace wins, and the compiler warns about it.
- Numbers are unsigned. Expressions are computed in 32 bits and truncated to the variable's
  width (1–32 bits, 16 by default) when stored. Division or modulo by zero gives 0.
- `wait S seconds` takes `max(1, round(S × clock))` ticks.
- `broadcast` is a one-tick pulse. `when I receive` scripts restart when it arrives, even if
  they are running. `when button pressed` scripts start only when they are idle.
- Buttons and switches pass through a two-flop synchronizer and a 10 ms debouncer on real
  hardware.
- `timer` counts milliseconds from a prescaler; `pick random` uses a 16-bit LFSR (seed
  `0xACE1`).

### Expensive arithmetic

A 32-bit divider or multiplier built from logic is huge and slow, and on a small iCE40 it can
drag the whole design below its clock speed. So the compiler picks the cheapest circuit:

- Multiplying by a constant, or dividing/modulo by a constant power of two, is a one-tick
  shift, mask or constant multiply.
- `pick random A to B` with constant bounds is `A + ((lfsr × span) >> 16)`, one tick.
- Anything else (`a × b`, `a / b`, `a mod b`, a random range with variable bounds) becomes a
  `seq` state that runs a shift-and-add multiplier or a restoring divider for 33 ticks. Large
  expressions are split into temporaries so each operator gets its own state.

The simulator models the same 33-tick sequence, so step-by-step simulation shows exactly what
the chip does.

### Verilog output

`emitVerilog` writes a module `fabric_core` with ports `clk`, `btn[3:0]`, `sw[3:0]`,
`led[7:0]`, `display_value[31:0]` and `display_on`. Each script is a state register and a
`case` statement; the module also contains the LFSR, millisecond timer, synchronizers and
debouncers, but only when the program uses them. The emitter returns a map from block id to
line ranges, which the editor uses to highlight the hardware for the selected block.

`boardTopVerilog` wraps `fabric_core` for a board: it maps LEDs and buttons to pins
(inverting active-low ones) and ties off unused inputs. `boardConstraints` writes the `.pcf`
(iCE40) or `.cst` (Gowin) pin file.

## HDL: SystemVerilog and Verilog

```
 .sv/.v files ──▶ POST /api/hdl/analyze ──▶ Yosys (WebAssembly, worker pool)
                  read_verilog [-sv]; hierarchy -top T [-chparam CLK_HZ 1000];
                  proc; flatten; opt; memory -nomap; write_json
                                         │  flattened coarse-grain netlist (JSON)
                                         ▼
 browser: NetlistSimulator (core/hdl/sim.ts) ─┬─▶ virtual board, debugger
                                              ├─▶ FSM extraction (core/hdl/fsm-extract.ts)
                                              └─▶ datapath diagram (web/diagrams/datapath.ts)
```

- `core/hdl/sim.ts` simulates Yosys's coarse-grain cells (`$add`, `$mux`, `$pmux`, `$eq`,
  shifts, `$dff`/`$dffe`/`$sdff*`/`$adff*`/`$dffsr*`/`$aldff*`, `$mem_v2`, …) with three-valued
  bits (0, 1, X). Combinational cells are sorted topologically once; each tick settles them,
  computes every register's next value, then updates all registers and memory writes together.
  It refuses latches, clocks other than the top `clk`, falling-edge clocks and combinational
  loops with explanations. `packages/toolchain/test/hdl.test.ts` compares it with Icarus
  Verilog cycle by cycle on sample designs.
- `core/hdl/fsm-extract.ts` finds a register's state machine: for each reachable state value it
  fixes the register, makes all inputs and other registers X, evaluates the next-state logic,
  and branches on the nearest unknown multiplexer select (or, for enables, the nearest unknown
  input bit). Paths become conditions rendered from the netlist (`NetlistNamer`), simplified
  (`a && b` + `a && !b` → `a`). Enum names come from Yosys's `enum_value_*` attributes.
- `core/hdl/board-ports.ts` defines the board port contract, finds module names without
  elaborating, and detects a `CLK_HZ` parameter; `boardTopVerilog(board, design)` wraps either
  `fabric_core` (blocks) or an HDL top in the `fabric_board` module.
- `core/hdl/generate.ts` turns FSM and datapath designs into SystemVerilog; those files are
  included wherever the project's HDL is used (`projectHdlFiles`).

## packages/toolchain

`buildBitstream(input)` runs, in memory:

1. **Yosys** `synth_ice40` or `synth_gowin` → JSON netlist
2. **nextpnr** (`nextpnr-ice40` or `nextpnr-himbaechel` for Gowin) with `--freq` set to the
   board clock and `--report` for utilization and Fmax
3. **icepack** (iCE40) or **gowin_pack** (Gowin) → bitstream

The tools are YoWASP's WebAssembly builds, so the server needs nothing installed. The result
reports logic used and available, Fmax, whether timing was met, warnings and the full log.
Designs that don't fit get a plain-language explanation.

`analyzeHdl(input)` runs the HDL analysis script above and parses Yosys's errors into
file/line messages. Analysis jobs share the worker pool with builds.

`BuildPool` runs builds on worker threads (`BUILD_CONCURRENCY`, default 1), with a queue limit,
a per-build timeout that kills stuck workers, and an idle timeout that stops a quiet worker to
return its memory. A warm worker builds an iCE40 design in about 3 seconds; a cold one in about 9. Peak memory is about 1.7 GB per running build.

## apps/server

Fastify 5 with Drizzle ORM. It runs on PostgreSQL (`DATABASE_URL`) or, when that is unset, on
an embedded PGlite database stored in `DATA_DIR`, which is what development and tests use.
Migrations live in `apps/server/drizzle` and run at startup.

**Tables**: `users` (with `managed_by_id` for teacher-created accounts), `sessions`,
`projects` (with `remix_of_id` and `revision`), `classes`, `class_members`,
`tutorial_progress`.

**Saving**: every content change increments `projects.revision`. The editor sends the revision
its copy is based on (`baseRevision`); if someone saved in between, the server answers 409 with
the current project and the editor asks which version to keep. Saves from one editor never
overlap.

**API** (all under `/api`, JSON in and out):

| Route                                                           | Purpose                                            |
| --------------------------------------------------------------- | -------------------------------------------------- |
| `GET /health`                                                   | Liveness and database check                        |
| `POST /auth/signup`, `/auth/login`, `/auth/logout`              | Accounts and sessions                              |
| `GET`, `PATCH`, `DELETE /auth/me`                               | Current user, profile and password, delete account |
| `GET`, `POST /projects`; `GET`, `PATCH`, `DELETE /projects/:id` | Own projects                                       |
| `POST /projects/:id/remix`                                      | Copy a shared project                              |
| `GET /gallery`, `GET /users/:username`                          | Shared projects (search, cursor paging), profiles  |
| `POST /classes`, `GET /classes`, `POST /classes/join`           | Classes and join codes                             |
| `GET /classes/:id`, `GET /classes/:id/members/:userId/projects` | Roster, progress and student work                  |
| `DELETE /classes/:id/members/:userId`, `DELETE /classes/:id`    | Remove a student or leave; delete a class          |
| `GET /progress`, `POST /progress/:tutorialId`                   | Tutorial progress, checked on the server           |
| `POST /build`, `GET /build/status`                              | FPGA builds                                        |

**Security**

- Passwords are hashed with scrypt. Sessions are random tokens stored as SHA-256 hashes, sent
  in an `httpOnly`, `SameSite=Lax` cookie (`Secure` in production).
- State-changing requests must come from an allowed `Origin` and use a JSON body (anything else
  gets 415), which blocks cross-site form posts.
- Helmet sets a strict Content Security Policy and other headers. Rate limits apply globally
  and more tightly to sign-up, login, joining classes, tutorial checks and builds.
- Every input is validated with zod. Projects are validated with the same compiler the editor
  uses and are limited to 512 KB.
- Project visibility: owners see their own; anyone sees shared ones; teachers see the projects
  of students in their classes.

**Builds**: `POST /api/build` compiles the project with `@fabric/core`, returns 422 with
diagnostics if it can't be built, and otherwise queues it on the `BuildPool`. Identical builds
are cached (32 most recent). The response carries the bitstream as base64, utilization,
timing and the flash commands for the board.

The server also serves the built web app with long-lived caching for hashed assets and an SPA
fallback for page routes.

## apps/web

React 19, React Router 7 and Vite. The editor (`src/editor`) wraps Blockly 12 with the Zelos
renderer and the shared block definitions from `@fabric/core`. Blockly's alert/confirm/prompt
dialogs are replaced with the app's own.

- `sim/engine.ts` puts the block simulator and the netlist simulator behind one `Engine`
  interface (board view, signals, samples, checkpoints).
- `useSimulation` compiles blocks or analyzes HDL (debounced), drives the engine from
  `requestAnimationFrame` (10×, real time, ¼ or 1/20 speed), records a 5,000-tick history with
  checkpoints every 32 ticks for waveforms and time travel, and checks breakpoints and
  watchpoints after every tick.
- `DebugPanel` + `debug/Waveform.tsx` (canvas), `FsmPanel` + `diagrams/FsmDiagram.tsx` (dagre
  layout, SVG), `DatapathPanel` + `diagrams/datapath.ts` (ELK layout, SVG),
  `designers/FsmDesigner.tsx` and `designers/DatapathDesigner.tsx`, and `CodeEditor.tsx`
  (CodeMirror 6).
- `Stage` is the virtual board (keyboard keys 1–4 press the buttons).
- `VerilogPanel`, `ProblemsPanel`, `BuildPanel` and `TutorialPanel` are the side tabs.
- `EditorPage` handles three modes: a signed-out draft (kept in `localStorage`), a saved
  project (autosaved 1.2 s after the last change), and a tutorial.

Simulation runs at 1 tick = 1 ms so it can be watched; the hardware runs at the board clock
(12 MHz or 27 MHz), and `wait` blocks are scaled accordingly, so timing looks the same.

## Testing

- `packages/core`: compiler and simulator unit tests, tutorial solutions, and a Verilog
  cross-check that runs each sample program in Icarus Verilog and compares every LED, display
  and variable value with the simulator, tick by tick.
- `packages/toolchain`: real bitstream builds for each board, pool queueing, timeouts and idle
  shutdown.
- `apps/server`: route tests through Fastify's `inject` on PGlite, and on PostgreSQL when
  `TEST_DATABASE_URL` is set.
- `scripts/e2e.mjs`: drives Chrome through the main flows (tutorial, Verilog, sign-up,
  autosave, a real build, sharing, classes) and fails on any console error.
- `scripts/e2e-hdl.mjs`: HDL files, running SystemVerilog on the board, the debugger
  (watchpoint, rewind), FSM and datapath diagrams for HDL and blocks, and both designers.
