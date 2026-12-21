import * as adminSeedRepo from '../repositories/adminSeedRepository';
import bcrypt from 'bcrypt';

/** Syncs the admin account from ADMIN_EMAIL / ADMIN_PASSWORD (tables come from prisma/schema.prisma). */
export async function initAdmin(): Promise<void> {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    console.warn('ADMIN_EMAIL / ADMIN_PASSWORD not set; admin account not seeded');
    return;
  }

  const existing = await adminSeedRepo.findAdmin(email);
  if (!existing) {
    await adminSeedRepo.createAdmin(email, await bcrypt.hash(password, 12));
    console.log(`Admin account created: ${email}`);
  } else if (!(await bcrypt.compare(password, existing.passwordHash))) {
    await adminSeedRepo.updateAdmin(existing.id, await bcrypt.hash(password, 12));
    console.log(`Admin password synced from env: ${email}`);
  }
}
