import bcrypt from 'bcrypt';
import { prisma } from '../../config/prisma';

/** Syncs the admin account from ADMIN_EMAIL / ADMIN_PASSWORD (tables come from prisma/schema.prisma). */
export async function initAdmin(): Promise<void> {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    console.warn('ADMIN_EMAIL / ADMIN_PASSWORD not set; admin account not seeded');
    return;
  }

  const existing = await prisma.admin.findUnique({ where: { email } });
  if (!existing) {
    await prisma.admin.create({ data: { email, passwordHash: await bcrypt.hash(password, 12) } });
    console.log(`Admin account created: ${email}`);
  } else if (!(await bcrypt.compare(password, existing.passwordHash))) {
    await prisma.admin.update({ where: { id: existing.id }, data: { passwordHash: await bcrypt.hash(password, 12) } });
    console.log(`Admin password synced from env: ${email}`);
  }
}
