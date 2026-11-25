/** `npm run db:migrate`: applies database migrations and exits. */
import { loadConfig } from '../config.js';
import { openDatabase } from './index.js';

const config = loadConfig();
const database = await openDatabase({
  url: config.DATABASE_URL,
  ssl: config.DATABASE_SSL,
  dataDir: config.DATA_DIR,
});
await database.migrate();
await database.close();
console.log(`Migrations applied (${database.kind}).`);
