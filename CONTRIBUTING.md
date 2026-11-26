# Contributing to Fabric

Thanks for helping. Here is how to get going.

## Setup

```sh
npm install
npm run dev        # http://localhost:5173
```

Optional, for the full test suite:

- [Icarus Verilog](https://steveicarus.github.io/iverilog/) (`iverilog`) for the
  Verilog-versus-simulator checks
- PostgreSQL, with `TEST_DATABASE_URL=postgres://…` to run the server tests against it
- Google Chrome, for `node scripts/e2e.mjs` and `node scripts/e2e-hdl.mjs` (set `CHROME_PATH`
  if it isn't at `/usr/bin/google-chrome`)

## Before you open a pull request

```sh
npm run lint
npm run format:check   # or: npm run format
npm run typecheck
npm test
```

CI runs all of these, the server tests on PostgreSQL 16, the browser end-to-end test, and a
Docker build.

## Where things go

- **A new block**: add it to `packages/core/src/blocks/definitions.ts` (definition and
  toolbox), parse it in `compiler/parse.ts`, lower it in `compiler/lower.ts`, and handle any
  new state or write in both `sim/simulator.ts` and `verilog/emit.ts`. Add a sample program to
  `packages/core/test/programs.ts` so the Verilog cross-check covers it, and document it in
  `docs/LANGUAGE.md`.
- **A new board**: add it to `packages/core/src/boards/index.ts` (pins, clock, nextpnr
  arguments, flash commands), add it to `BOARD_IDS` in `project.ts`, and add a build test in
  `packages/toolchain/test`.
- **A new tutorial**: add it to `packages/core/src/tutorials/index.ts` with a starter project,
  a solution and a check. `tutorials.test.ts` makes sure the solution passes and the starter
  doesn't.
- **A database change**: edit `apps/server/src/db/schema.ts`, then run `npm run db:generate`
  and commit the new migration in `apps/server/drizzle`.

- **A simulator cell type** (HDL): add it to `combCell` or `addRegister` in
  `packages/core/src/hdl/sim.ts` and a design using it to `packages/toolchain/test/hdl.test.ts`
  so it's compared with Icarus Verilog.
- **A datapath designer component**: add it to `COMPONENTS` and `generateDatapathModule` in
  `packages/core/src/hdl/generate.ts`, and to `PARAMS` in `DatapathDesigner.tsx` if it has
  settings.

## Ground rules

- The simulator and the Verilog must agree tick for tick. If you change one, change the other,
  and keep the cross-check passing.
- Error messages are read by students. Say what's wrong and what to do, in plain words.
- Keep the editor usable without an account.
