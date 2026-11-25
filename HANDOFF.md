# Handoff

Working notes so the next work session can pick up exactly where the last one stopped. Update
this file after every significant change.

_Last updated: 2026-11-25 16:30 ET_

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
5. **Latest: "Users can't log in or sign up. Answer briefly what needs to be done."** See
   _Current work_ below. Keep the answer to her short.
6. Keep this HANDOFF.md checkpoint file current and save work incrementally.

## Current work: login/sign-up bug (2026-11-25)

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
