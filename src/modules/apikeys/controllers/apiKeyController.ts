import { Response } from 'express';

import { AdminRequest } from '../../admin/middleware/adminAuth';
import { apiError } from '../../../utils/apiError';
import * as apiKeys from '../services/apiKeyService';

const answer = (work: (req: AdminRequest) => Promise<unknown>) => async (req: AdminRequest, res: Response) => {
  try {
    res.json({ success: true, data: (await work(req)) ?? {} });
  } catch (error) {
    const failure = apiError(error);
    res.status(failure.status).json({ success: false, error: failure.message });
  }
};

export const getApiKeys = answer(() => apiKeys.overview());
export const createApiKey = answer((req) => apiKeys.createKey(req.body ?? {}));
export const revokeApiKey = answer((req) => apiKeys.revokeKey(String(req.params.id)));
export const setApiExternal = answer((req) => apiKeys.setExternal(req.params.id, req.body?.external));
