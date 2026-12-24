import * as settingsRepo from '../repositories/settingsRepository';
import { httpError } from '../../../utils/apiError';

/** Also written by scripts/set-admin.js. */
const ORIGINS = 'admin_cors_origins';
/** How long a change made outside this process (by the script) can take to be noticed. */
const CACHE_MS = 30_000;

let cached: { origins: string[]; at: number } | null = null;

/** The web addresses the admin may be used from. Kept in the database; none until they are set. */
export async function allowedAdminOrigins(): Promise<string[]> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.origins;
  const row = await settingsRepo.findSetting(ORIGINS);
  cached = { origins: row ? row.value.split(',').filter(Boolean) : [], at: Date.now() };
  return cached.origins;
}

function toOrigin(value: unknown): string {
  try {
    const url = new URL(String(value).trim());
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
  } catch {
    // Reported below.
  }
  throw httpError(400, `Not a web address: ${String(value).slice(0, 100)}`);
}

/** [current] is the address this change is being made from, which has to stay allowed. */
export async function saveAdminOrigins(values: unknown, current: string | undefined): Promise<string[]> {
  if (!Array.isArray(values) || !values.length || values.length > 20) {
    throw httpError(400, 'Give between 1 and 20 addresses');
  }
  const origins = [...new Set(values.map(toOrigin))];
  if (current && !origins.includes(current)) {
    throw httpError(400, `Keep ${current} in the list, or you would lock yourself out`);
  }
  await settingsRepo.saveSetting(ORIGINS, origins.join(','));
  cached = null;
  return origins;
}
