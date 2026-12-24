import { Request, Response, NextFunction } from 'express';

export const UUID_RE = /^[0-9a-f-]{36}$/i;

/** Passes a failed handler on to the error middleware. */
export const h =
  <R extends Request>(fn: (req: R, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) =>
    fn(req as R, res).catch(next);

export const pageOf = (req: Request) => ({
  limit: Math.min(Math.max(parseInt(String(req.query.limit || '25'), 10) || 25, 1), 100),
  offset: Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0),
});

export const notFound = (res: Response, what: string) =>
  void res.status(404).json({ success: false, error: `${what} not found` });
