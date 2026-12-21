import { AuthenticatedRequest } from '../../middleware/authenticate';
import { Request, Response } from 'express';
import { apiError } from '../../utils/apiError';

export const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

export const handle = (fn: (req: AuthenticatedRequest) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    res.json({ success: true, data: await fn(req as AuthenticatedRequest) });
  } catch (e: any) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
};
