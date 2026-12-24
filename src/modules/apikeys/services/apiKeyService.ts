import { createHash, randomBytes } from 'crypto';

import { findSetting, saveSetting } from '../../admin/repositories/settingsRepository';
import { httpError } from '../../../utils/apiError';
import { APIS, ApiId, isApiId } from '../catalog';
import * as keyRepo from '../repositories/apiKeyRepository';

const SETTING = 'external_apis';
const MAX_NAME = 60;

/** Only this is stored, so the database can't be used to call the API. The key is random, so no salt is needed. */
export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

/** The APIs outside apps may call. None until an admin opens one. */
export async function externalApis(): Promise<ApiId[]> {
  const saved = await findSetting(SETTING);
  return saved ? saved.value.split(',').filter(isApiId) : [];
}

export async function setExternal(id: unknown, external: unknown) {
  if (!isApiId(id)) throw httpError(404, 'There is no such API');
  if (typeof external !== 'boolean') throw httpError(400, 'Say whether the API is external');
  const open = new Set(await externalApis());
  if (external) open.add(id);
  else open.delete(id);
  await saveSetting(SETTING, [...open].join(','));
}

export async function overview() {
  const [keys, open] = await Promise.all([keyRepo.listKeys(), externalApis()]);
  return { keys, apis: APIS.map((api) => ({ ...api, external: open.includes(api.id) })) };
}

/** Makes a key. It is returned here once and can't be read back. */
export async function createKey(input: { name?: unknown; scopes?: unknown; expiresInDays?: unknown }) {
  const name = String(input.name ?? '').trim();
  if (!name || name.length > MAX_NAME) throw httpError(400, `Give the key a name of up to ${MAX_NAME} characters`);
  const scopes = Array.isArray(input.scopes) ? [...new Set(input.scopes)] : [];
  if (!scopes.length || !scopes.every(isApiId)) throw httpError(400, 'Choose which APIs the key can call');
  const days = Number(input.expiresInDays ?? 0);
  if (!Number.isInteger(days) || days < 0 || days > 3650) throw httpError(400, 'That expiry is not valid');
  const key = `lk_${randomBytes(32).toString('base64url')}`;
  const { id } = await keyRepo.createKey({
    name,
    prefix: key.slice(0, 9),
    keyHash: hashKey(key),
    scopes: scopes as string[],
    expiresAt: days ? new Date(Date.now() + days * 86_400_000) : null,
  });
  return { id, key };
}

export async function revokeKey(id: string) {
  const { count } = await keyRepo.revokeKey(id);
  if (!count) throw httpError(404, 'That key does not exist or is already revoked');
}
