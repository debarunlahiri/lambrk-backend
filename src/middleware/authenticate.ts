import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../modules/auth/utils/crypto';
import { seen } from '../utils/presence';

export interface AuthenticatedRequest extends Request {
  user?: {
    userId: string;
    username: string;
  };
}

export const authenticate = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ success: false, error: 'Authorization header required' });
    return;
  }
  try {
    const decoded = verifyAccessToken(header.substring(7));
    req.user = { userId: decoded.userId, username: decoded.username };
    seen(decoded.userId);
    next();
  } catch {
    res.status(401).json({ success: false, error: 'Invalid or expired token' });
  }
};

/** Attaches req.user when a valid Bearer token is present; never rejects the request. */
export const optionalAuthenticate = (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      const decoded = verifyAccessToken(header.substring(7));
      req.user = { userId: decoded.userId, username: decoded.username };
      seen(decoded.userId);
    } catch {
      // invalid/expired token: treat as anonymous
    }
  }
  next();
};
