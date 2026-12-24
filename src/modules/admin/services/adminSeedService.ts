import * as adminSeedRepo from '../repositories/adminSeedRepository';

/** The admin account lives in the database. Says how to make one where there is none. */
export async function checkAdmin(): Promise<void> {
  if (!(await adminSeedRepo.countAdmins())) console.warn('No admin account yet. Create one with: npm run admin:set');
}
