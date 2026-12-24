import { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';

import { apiError } from '../../../utils/apiError';
import { apiFor } from '../catalog';
import * as keyRepo from '../repositories/apiKeyRepository';
import { externalApis, hashKey } from '../services/apiKeyService';

const perKey = rateLimit({
  windowMs: 60_000,
  max: Number(process.env.API_KEY_PER_MINUTE) || 60,
  keyGenerator: (_req, res) => res.locals.apiKeyId,
  message: { success: false, error: 'This API key is calling too often. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const refuse = (res: Response, status: number, error: string) =>
  void res.status(status).json({ success: false, error });

/**
 * Requests that carry an X-API-Key come from outside apps: they may only call the APIs that are both opened
 * to them and listed on the key. Requests without one are Lambrk's own app and website, and pass untouched.
 */
export async function apiKeyGate(req: Request, res: Response, next: NextFunction) {
  const presented = req.headers['x-api-key'];
  // Some tools send their key while importing the description, which is open to anyone.
  if (presented === undefined || /^\/api\/external\/openapi\.json\/?$/i.test(req.path)) return next();
  try {
    const key = typeof presented === 'string' ? await keyRepo.findByHash(hashKey(presented)) : null;
    if (!key || key.revokedAt || (key.expiresAt && key.expiresAt <= new Date())) {
      return refuse(res, 401, 'That API key is not valid');
    }
    const api = apiFor(req.method, req.path);
    if (!api || !(await externalApis()).includes(api)) return refuse(res, 403, 'This API is not open to keys');
    if (!key.scopes.includes(api)) return refuse(res, 403, 'This key is not allowed to call that API');
    // A key never acts as a person, whatever else was sent with it.
    delete req.headers.authorization;
    res.locals.apiKeyId = key.id;
    res.locals.apiKeyName = key.name;
    // Once a minute is close enough, and saves a write on every request.
    if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) {
      keyRepo.markUsed(key.id).catch((e) => console.error('API key use was not recorded:', e?.message || e));
    }
    perKey(req, res, next);
  } catch (error) {
    const failure = apiError(error, 500, 'Could not check the API key');
    refuse(res, failure.status, failure.message);
  }
}
