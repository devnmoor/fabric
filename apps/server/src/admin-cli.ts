/**
 * Account administration from the command line (no email service needed).
 *
 *   npm run admin -w @fabric/server -- reset-password <username>
 *   npm run admin -w @fabric/server -- set-role <username> <student|teacher>
 *   npm run admin -w @fabric/server -- list-users
 *
 * In the Docker image: `node apps/server/dist/admin-cli.js reset-password <username>`.
 * Uses the same DATABASE_URL / DATA_DIR settings as the server.
 */
import { desc, eq } from 'drizzle-orm';
import { hashPassword } from './auth/password.js';
import { deleteUserSessions } from './auth/sessions.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/index.js';
import { ROLES, users, type Role } from './db/schema.js';
import { generatePassword } from './lib/credentials.js';

const [command, ...args] = process.argv.slice(2);
const usage = `Usage:
  reset-password <username>              set a new random password and log out everywhere
  set-role <username> <student|teacher>  change an account's role
  list-users                             show the 100 newest accounts`;

const config = loadConfig();
const database = await openDatabase({
  url: config.DATABASE_URL,
  ssl: config.DATABASE_SSL,
  dataDir: config.DATA_DIR,
});
const { db } = database;
let exitCode = 0;

async function findUser(username: string | undefined) {
  if (!username) throw new Error(usage);
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.username, username.toLowerCase()))
    .limit(1);
  if (!user) throw new Error(`No account called "${username}".`);
  return user;
}

try {
  if (config.MIGRATE_ON_START) await database.migrate();
  switch (command) {
    case 'reset-password': {
      const user = await findUser(args[0]);
      const password = generatePassword(12);
      await db
        .update(users)
        .set({ passwordHash: await hashPassword(password) })
        .where(eq(users.id, user.id));
      await deleteUserSessions(db, user.id);
      console.log(`New password for ${user.username}: ${password}`);
      break;
    }
    case 'set-role': {
      const user = await findUser(args[0]);
      const role = args[1] as Role;
      if (!ROLES.includes(role)) throw new Error(usage);
      await db.update(users).set({ role }).where(eq(users.id, user.id));
      console.log(`${user.username} is now a ${role}.`);
      break;
    }
    case 'list-users': {
      const rows = await db
        .select({ username: users.username, role: users.role, createdAt: users.createdAt })
        .from(users)
        .orderBy(desc(users.createdAt))
        .limit(100);
      for (const r of rows)
        console.log(`${r.username.padEnd(22)} ${r.role.padEnd(8)} ${r.createdAt.toISOString()}`);
      break;
    }
    default:
      console.log(usage);
      exitCode = command ? 1 : 0;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  exitCode = 1;
} finally {
  await database.close();
}
process.exit(exitCode);
