#!/usr/bin/env node
/**
 * Creates the admin account or resets its password, and sets the web addresses the admin may be used from.
 * Both are kept in the database. Answers are read from the keyboard, or one per line from a pipe.
 *
 *   npm run admin:set
 */
require('dotenv').config();
const readline = require('readline');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { PrismaClient } = require('@prisma/client');

async function answers(questions) {
  if (!process.stdin.isTTY) {
    const lines = [];
    for await (const line of readline.createInterface({ input: process.stdin })) lines.push(line);
    return lines;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const write = rl._writeToOutput.bind(rl);
  const results = [];
  for (const { text, secret } of questions) {
    let asked = false;
    // A password is not echoed.
    rl._writeToOutput = (value) => {
      if (!secret || !asked) write(value);
      asked = true;
    };
    results.push(await new Promise((resolve) => rl.question(text, resolve)));
    if (secret) process.stdout.write('\n');
  }
  rl.close();
  return results;
}

async function main() {
  const [rawEmail = '', password = '', rawOrigins = ''] = await answers([
    { text: 'Admin email: ' },
    { text: 'New password: ', secret: true },
    { text: 'Allowed web addresses, comma separated (Enter keeps the current ones): ' },
  ]);
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('That is not an email address');
  if (password.length < 8) throw new Error('Use a password of at least 8 characters');
  const origins = rawOrigins
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
    .map((o) => new URL(o).origin);

  const prisma = new PrismaClient();
  try {
    const hash = await bcrypt.hash(password, 12);
    await prisma.$executeRaw`
      INSERT INTO admins (id, email, password_hash, updated_at)
      VALUES (${crypto.randomUUID()}::uuid, ${email}, ${hash}, now())
      ON CONFLICT (email) DO UPDATE SET password_hash = ${hash}, updated_at = now()`;
    if (origins.length) {
      // The same table prisma/schema.prisma describes, made here so this works before the first start.
      await prisma.$executeRaw`
        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT NOT NULL, value TEXT NOT NULL, updated_at TIMESTAMP(3) NOT NULL,
          CONSTRAINT app_settings_pkey PRIMARY KEY (key))`;
      await prisma.$executeRaw`
        INSERT INTO app_settings (key, value, updated_at)
        VALUES ('admin_cors_origins', ${origins.join(',')}, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    }
    console.log(`Saved ${email}${origins.length ? ` and ${origins.length} allowed address(es)` : ''}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
