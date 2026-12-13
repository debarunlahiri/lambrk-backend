import path from 'path';
import dotenv from 'dotenv';

// Repo-root .env (src/config -> src -> root; dist/config -> dist -> root).
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

// One database for everything: "lambrk". Prisma reads DATABASE_URL; build it from POSTGRES_* if unset.
if (!process.env.DATABASE_URL) {
  const user = encodeURIComponent(process.env.POSTGRES_USER || 'lambrk_user');
  const password = encodeURIComponent(process.env.POSTGRES_PASSWORD || '');
  const host = process.env.POSTGRES_HOST || 'localhost';
  const port = process.env.POSTGRES_PORT || '5432';
  const db = process.env.POSTGRES_DB || 'lambrk';
  process.env.DATABASE_URL = `postgresql://${user}${password ? `:${password}` : ''}@${host}:${port}/${db}?schema=public`;
}

// Low-memory default: Prisma opens (cpu*2+1) connections per client unless told otherwise.
// Each Postgres connection costs RAM on the DB side too. Override with PRISMA_CONNECTION_LIMIT.
if (!/[?&]connection_limit=/.test(process.env.DATABASE_URL)) {
  const sep = process.env.DATABASE_URL.includes('?') ? '&' : '?';
  process.env.DATABASE_URL += `${sep}connection_limit=${process.env.PRISMA_CONNECTION_LIMIT || 5}`;
}
