# Deploying Fabric

Fabric is one Node.js service (API, FPGA builds and the web app) plus a PostgreSQL database.

## Sizing

| Resource | Recommendation                                                                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Memory   | 2 GB for one build at a time. Measured with PostgreSQL: about 150 MB idle and 1.8 GB at the peak of an iCEBreaker build. Choose 4 GB for more headroom or two builds at once |
| CPU      | 1 vCPU is fine. An iCEBreaker build takes about 3 s on a warm worker, 9 s on a cold one                                                                                      |
| Disk     | Only what PostgreSQL needs. The app itself stores nothing on disk when `DATABASE_URL` is set                                                                                 |
| Database | PostgreSQL 14 or newer                                                                                                                                                       |

Each extra concurrent build (`BUILD_CONCURRENCY`) needs another ~1.7 GB. A build worker keeps
its compiled tools in memory (about 1 GB) so back-to-back builds are fast, and is stopped after
`BUILD_IDLE_TIMEOUT_MS` (1 minute) of quiet to give that memory back. The embedded PGlite
database adds a few hundred megabytes, another reason to use PostgreSQL in production. If memory is tight, set `BUILDS_ENABLED=false`; everything else (editor,
simulator, Verilog, tutorials, classes) keeps working.

## Option 1: Render

`render.yaml` is a [Render Blueprint](https://render.com/docs/infrastructure-as-code). It
creates:

- **fabric**: a Docker web service on the Standard plan (2 GB), health-checked at
  `/api/health`, with `TRUST_PROXY=true`
- **fabric-db**: a PostgreSQL database, connected through `DATABASE_URL`

Steps:

1. In Render, choose **New → Blueprint** and connect the GitHub repository. For a private
   repository, give Render's GitHub app access to it first.
2. Render reads `render.yaml` and shows the service and database. Click **Apply**.
3. When the deploy finishes, open the service URL. Migrations run on startup.

Render terminates HTTPS, so cookies are marked `Secure` automatically (`NODE_ENV=production`
is set in the Docker image). Add a custom domain in the service settings if you want one.

## Option 2: Docker Compose

```sh
docker compose up --build -d
```

This runs Fabric on <http://localhost:3000> with PostgreSQL 16 in a named volume. Compose sets
`COOKIE_SECURE=false` so you can log in over plain HTTP; set it to `true` (or remove it) once
you put Fabric behind HTTPS.

## Option 3: Any container host

```sh
docker build -t fabric .
docker run -p 3000:3000 \
  -e DATABASE_URL=postgres://user:password@host:5432/fabric \
  -e TRUST_PROXY=true \
  fabric
```

The image runs as the unprivileged `node` user, listens on `PORT` (3000), and has a
`HEALTHCHECK` on `/api/health`. Fly.io, Railway, Google Cloud Run, Azure Container Apps and
Kubernetes all work the same way.

Without `DATABASE_URL`, the container uses the embedded database in `/data`. That is fine for a
single-server trial if you mount a volume there, but use PostgreSQL for anything real.

## Option 4: Without Docker

```sh
npm ci
npm run build
DATABASE_URL=postgres://… NODE_ENV=production npm start
```

Run it under systemd, pm2 or similar, behind Nginx or Caddy for HTTPS, and set
`TRUST_PROXY=true`.

## Settings

All settings are environment variables, and all are optional. `.env.example` has the same list.

| Variable                | Default              | Meaning                                                                                          |
| ----------------------- | -------------------- | ------------------------------------------------------------------------------------------------ |
| `PORT`                  | `3000`               | Port to listen on                                                                                |
| `HOST`                  | `0.0.0.0`            | Address to listen on                                                                             |
| `NODE_ENV`              | `development`        | `production` in the Docker image                                                                 |
| `LOG_LEVEL`             | `info`               | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`                                   |
| `DATABASE_URL`          | (unset)              | PostgreSQL connection string. Unset: embedded PGlite database in `DATA_DIR`                      |
| `DATABASE_SSL`          | (driver default)     | `true` to require TLS to PostgreSQL                                                              |
| `DATA_DIR`              | `.data`              | Where the embedded database lives (`/data` in Docker)                                            |
| `MIGRATE_ON_START`      | `true`               | Apply database migrations at startup                                                             |
| `COOKIE_SECURE`         | `true` in production | Send the session cookie over HTTPS only                                                          |
| `TRUST_PROXY`           | `false`              | Trust `X-Forwarded-*` headers. Set `true` behind a load balancer or proxy                        |
| `ALLOWED_ORIGINS`       | (none)               | Extra origins allowed to call the API (comma-separated). The site's own origin is always allowed |
| `WEB_DIST`              | `apps/web/dist`      | Built web app to serve                                                                           |
| `BUILDS_ENABLED`        | `true`               | Turn FPGA builds on or off                                                                       |
| `BUILD_CONCURRENCY`     | `1`                  | Builds that may run at once                                                                      |
| `BUILD_TIMEOUT_MS`      | `180000`             | Stop a build after this long                                                                     |
| `BUILD_QUEUE`           | `20`                 | Builds that may wait in line                                                                     |
| `BUILD_IDLE_TIMEOUT_MS` | `60000`              | Stop an idle build worker after this long to free memory (0 = never)                             |
| `BUILDS_PER_MINUTE`     | `6`                  | Builds each visitor may start per minute                                                         |
| `SESSION_DAYS`          | `30`                 | How long a login lasts                                                                           |

## Account administration

There is no email service, so passwords are reset in one of two ways:

- Teachers reset passwords for student accounts they created (class page → **Reset password**).
- An administrator runs the admin script on the server:

```sh
npm run admin -w @fabric/server -- reset-password <username>   # prints a new password
npm run admin -w @fabric/server -- set-role <username> teacher
npm run admin -w @fabric/server -- list-users
# in the Docker image:
node apps/server/dist/admin-cli.js reset-password <username>
```

It uses the same `DATABASE_URL` / `DATA_DIR` as the server.

## Database migrations

Migrations are SQL files in `apps/server/drizzle` and run automatically at startup
(`MIGRATE_ON_START`). To run them separately, for example in a release step:

```sh
MIGRATE_ON_START=false   # on the service
npm run db:migrate       # with DATABASE_URL set
```

## Health and monitoring

`GET /api/health` returns 200 when the database answers and 503 when it doesn't:

```json
{
  "ok": true,
  "version": "0.1.0",
  "database": { "ok": true, "kind": "postgres" },
  "builds": { "enabled": true, "running": 0, "queued": 0, "workers": 1 }
}
```

Logs are JSON lines (pino) on standard output. Expired sessions are deleted every hour.

## Backups

Everything worth keeping is in PostgreSQL: use your host's automated backups (Render includes
them on paid database plans) or `pg_dump`. Students can also download any project as a
`.fabric.json` file.
