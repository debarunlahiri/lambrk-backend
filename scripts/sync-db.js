#!/usr/bin/env node
/**
 * Brings the database and the Prisma client in line with prisma/schema.prisma, but only when the schema
 * changed since the last successful sync (or the client was never generated). Runs automatically before
 * `npm run dev`, `npm start` and from run.sh, so new columns/tables never need a manual step.
 *
 *   node scripts/sync-db.js           sync only if the schema changed
 *   node scripts/sync-db.js --force   always sync
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const schemaFile = path.join(root, 'prisma', 'schema.prisma');
const stampFile = path.join(root, 'node_modules', '.lambrk-schema-hash');
const force = process.argv.includes('--force');

// A production install without dev dependencies has no Prisma CLI: skip (run `npm run db:push` where it exists).
if (!fs.existsSync(path.join(root, 'node_modules', '.bin', 'prisma'))) {
  console.log('[db] Prisma CLI not installed, skipping schema sync.');
  process.exit(0);
}

const hash = crypto.createHash('sha256').update(fs.readFileSync(schemaFile)).digest('hex');
const current = fs.existsSync(stampFile) ? fs.readFileSync(stampFile, 'utf8').trim() : '';
const clientMissing = !fs.existsSync(path.join(root, 'node_modules', '.prisma', 'client', 'index.js'));

if (!force && !clientMissing && current === hash) {
  console.log('[db] Schema unchanged, database is up to date.');
  process.exit(0);
}

const run = (args) => spawnSync('npx', ['prisma', ...args], { cwd: root, stdio: 'inherit' }).status === 0;

console.log('[db] Schema changed: updating database tables...');
// pre-push.sql adds what "db push" would refuse to; see the comment in that file.
const prepared = run(['db', 'execute', '--file', 'prisma/pre-push.sql', '--schema', 'prisma/schema.prisma']);
if (!prepared || !run(['db', 'push', '--skip-generate'])) {
  console.error('\n[db] Could not update the database. Is PostgreSQL running and DATABASE_URL correct?');
  console.error('[db] If Prisma warned about data loss, review the change first (nothing was deleted).');
  process.exit(1);
}
console.log('[db] Generating Prisma client...');
if (!run(['generate'])) {
  console.error('[db] prisma generate failed.');
  process.exit(1);
}
fs.mkdirSync(path.dirname(stampFile), { recursive: true });
fs.writeFileSync(stampFile, hash);
console.log('[db] Database and client are up to date.');
