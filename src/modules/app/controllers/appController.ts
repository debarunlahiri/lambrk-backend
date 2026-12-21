import { Request, Response } from 'express';
import { release } from '../services/releaseService';

/** Public: an app too old to sign in must still learn that it can update. */
export const getAppVersion = (_req: Request, res: Response) => {
  const r = release();
  if (!r) return res.status(404).json({ success: false, error: 'No release information' });
  const { notify, ...data } = r;
  res.json({ success: true, data });
};
