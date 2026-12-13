import rateLimit from 'express-rate-limit';
import type { Request, RequestHandler } from 'express';

/**
 * Rate limiting for the whole backend lives here (one process, one place). Reading — feeds, posts, comments, images, videos — is never limited.
 * Only three things are:
 *  - uploads (new posts / media files): UPLOAD_LIMIT per UPLOAD_WINDOW_MS, per account
 *  - place suggestions: PLACES_LIMIT per minute, per account (each one is a paid Google call)
 *  - failed sign-in attempts: brute-force protection, per IP; successful sign-ins don't count
 */

const UPLOAD_WINDOW_MS = Number(process.env.UPLOAD_WINDOW_MS) || 60 * 60 * 1000; // 1 hour
const UPLOAD_LIMIT = Number(process.env.UPLOAD_LIMIT) || 60;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_FAILED_LIMIT = Number(process.env.AUTH_FAILED_LIMIT) || 20;

/** Account id from the bearer token (signature is checked by the services), else the client IP. */
const clientKey = (req: Request): string => {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    try {
      const payload = JSON.parse(Buffer.from(auth.split('.')[1] || '', 'base64url').toString('utf8'));
      const id = payload.userId || payload.sub || payload.id;
      if (id) return `user:${id}`;
    } catch {
      /* malformed token: fall back to IP */
    }
  }
  return `ip:${req.ip}`;
};

const tooMany = (message: string): RequestHandler => (req, res) => {
  const resetTime: Date | undefined = (req as any).rateLimit?.resetTime;
  const retryAfter = Math.max(1, Math.ceil(((resetTime?.getTime() ?? Date.now() + 60_000) - Date.now()) / 1000));
  res.setHeader('Retry-After', String(retryAfter));
  res.status(429).json({ success: false, error: { message, statusCode: 429, retryAfter } });
};

const uploadLimiter = rateLimit({
  windowMs: UPLOAD_WINDOW_MS,
  max: UPLOAD_LIMIT,
  keyGenerator: (req) => clientKey(req as Request),
  handler: (req, res, next) => tooMany("You've uploaded a lot in a short time. Please try again a little later.")(req as Request, res, next),
  standardHeaders: true,
  legacyHeaders: false,
});

const authLimiter = rateLimit({
  windowMs: AUTH_WINDOW_MS,
  max: AUTH_FAILED_LIMIT,
  skipSuccessfulRequests: true,
  handler: (req, res, next) => tooMany('Too many failed sign-in attempts. Please try again in a few minutes.')(req as Request, res, next),
  standardHeaders: true,
  legacyHeaders: false,
});

/** Mounted on the places route, after authentication. */
export const placesLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.PLACES_LIMIT) || 60,
  keyGenerator: (req) => clientKey(req as Request),
  handler: (req, res, next) => tooMany('Too many location searches. Please try again in a minute.')(req as Request, res, next),
  standardHeaders: true,
  legacyHeaders: false,
});

const isUpload = (req: Request) =>
  req.method === 'POST' && (req.path === '/api/posts' || req.path === '/api/posts/' || req.path.startsWith('/api/media/upload'));

const isSignIn = (req: Request) =>
  req.method === 'POST' && ['/api/auth/login', '/api/auth/recover', '/api/auth/google'].includes(req.path);

export const rateLimiting: RequestHandler = (req, res, next) => {
  if (isUpload(req)) return uploadLimiter(req, res, next);
  if (isSignIn(req)) return authLimiter(req, res, next);
  return next();
};
