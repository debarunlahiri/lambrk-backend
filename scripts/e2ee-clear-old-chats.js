#!/usr/bin/env node
/**
 * ONE TIME, for the move to end-to-end encrypted chats: PERMANENTLY DELETES every chat message and chat
 * attachment sent before it, for everyone, and switches encryption on for existing chats. The chats and
 * their members stay. It records that it ran, so running it again does nothing.
 *
 * Run by scripts/deploy.sh. By hand:  node scripts/e2ee-clear-old-chats.js
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(root, '.env') });
const { PrismaClient } = require('@prisma/client');

const NAME = 'e2ee-clear-old-chats';
const uploads = path.resolve(process.env.CHAT_UPLOAD_DIR || path.join(root, 'chat-uploads'));
const prisma = new PrismaClient();

async function main() {
  if (!prisma.dataMigration) {
    throw new Error("The database is not up to date yet. Run 'npm run db:sync' first, then run this again.");
  }
  if (await prisma.dataMigration.findUnique({ where: { name: NAME } })) {
    console.log('[e2ee] Old chats were already cleared, nothing to do.');
    return;
  }
  const files = await prisma.message.findMany({ where: { filePath: { not: null } }, select: { filePath: true } });
  // All or nothing; the record is made with the deletion, so it can never happen twice.
  const [, deleted] = await prisma.$transaction([
    prisma.dataMigration.create({ data: { name: NAME } }),
    prisma.message.deleteMany({}),
    prisma.conversation.updateMany({ data: { encrypted: true } }),
  ]);
  for (const { filePath } of files) fs.rmSync(path.join(uploads, path.basename(filePath)), { force: true });
  console.log(`[e2ee] Deleted ${deleted.count} old messages and their attachments.`);
}

main()
  .catch((error) => {
    console.error('[e2ee] Could not clear old chats:', error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
