-- Run by scripts/sync-db.js just before "prisma db push". The push refuses to add a unique constraint to
-- a table that already exists ("data loss"), even on a brand new, empty column, so those are added here.
-- Everything must be safe to run again, and on an empty database. Matches what Prisma would create.

DO $$
BEGIN
  IF to_regclass('posts') IS NOT NULL THEN
    ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "short_code" TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS "posts_short_code_key" ON "posts"("short_code");
  END IF;
END $$;
