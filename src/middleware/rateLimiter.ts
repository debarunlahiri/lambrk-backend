import rateLimit from 'express-rate-limit';
import type { Request, RequestHandler } from 'express';
import { verifyAccessToken } from '../modules/auth/utils/crypto';

/**
 * Rate limiting for the whole backend lives here (one process, one place). Each limit is per account when the
 * token is genuine, otherwise per IP address:
 *  - everything: a generous ceiling against floods (PER_MINUTE_USER / PER_MINUTE_IP)
 *  - anything that changes something (post, comment, vote, follow, message): WRITE_LIMIT per minute
 *  - uploads: UPLOAD_LIMIT per UPLOAD_WINDOW_MS
 *  - sign-up and emailed codes: per IP, so accounts can't be made or mail sent in bulk
 *  - failed sign-ins: brute-force protection, per IP
 *  - place suggestions (each one is a paid Google call)
 * A flood large enough to fill the network can't be stopped here; that needs a CDN or firewall in front.
 */

const UPLOAD_WINDOW_MS = Number(process.env.UPLOAD_WINDOW_MS) || 60 * 60 * 1000; // 1 hour
const UPLOAD_LIMIT = Number(process.env.UPLOAD_LIMIT) || 60;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_FAILED_LIMIT = Number(process.env.AUTH_FAILED_LIMIT) || 20;

/** Account id from a token that really is ours, else the client IP: a made-up token buys no extra allowance. */
const clientKey = (req: Request): string => {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    try {
      return `user:${verifyAccessToken(auth.substring(7)).userId}`;
    } catch {
      /* not ours, or expired: fall back to IP */
    }
  }
  return `ip:${req.ip}`;
};

const tooMany =
  (message: string): RequestHandler =>
  (req, res) => {
    const resetTime: Date | undefined = (req as any).rateLimit?.resetTime;
    const retryAfter = Math.max(1, Math.ceil(((resetTime?.getTime() ?? Date.now() + 60_000) - Date.now()) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({ success: false, error: { message, statusCode: 429, retryAfter } });
  };

const uploadLimiter = rateLimit({
  windowMs: UPLOAD_WINDOW_MS,
  max: UPLOAD_LIMIT,
  keyGenerator: (req) => clientKey(req as Request),
  handler: (req, res, next) =>
    tooMany("You've uploaded a lot in a short time. Please try again a little later.")(req as Request, res, next),
  standardHeaders: true,
  legacyHeaders: false,
});

const authLimiter = rateLimit({
  windowMs: AUTH_WINDOW_MS,
  max: AUTH_FAILED_LIMIT,
  skipSuccessfulRequests: true,
  handler: (req, res, next) =>
    tooMany('Too many failed sign-in attempts. Please try again in a few minutes.')(req as Request, res, next),
  standardHeaders: true,
  legacyHeaders: false,
});

/** Mounted on the places route, after authentication. */
export const placesLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.PLACES_LIMIT) || 60,
  keyGenerator: (req) => clientKey(req as Request),
  handler: (req, res, next) =>
    tooMany('Too many location searches. Please try again in a minute.')(req as Request, res, next),
  standardHeaders: true,
  legacyHeaders: false,
});

const limiter = (windowMs: number, max: number, message: string, perAccount = true) =>
  rateLimit({
    windowMs,
    max,
    keyGenerator: (req) => (perAccount ? clientKey(req as Request) : `ip:${req.ip}`),
    handler: (req, res, next) => tooMany(message)(req as Request, res, next),
    standardHeaders: true,
    legacyHeaders: false,
  });

const HOUR = 60 * 60 * 1000;
const slowDown = "You're going a bit fast. Please wait a moment and try again.";

// Signed-in people get their own allowance; many strangers can share one mobile-network address.
const userFlood = limiter(60_000, Number(process.env.PER_MINUTE_USER) || 600, slowDown);
const ipFlood = limiter(60_000, Number(process.env.PER_MINUTE_IP) || 900, slowDown, false);
const writeLimit = limiter(60_000, Number(process.env.WRITE_LIMIT) || 120, slowDown);
const signUpLimit = limiter(
  24 * HOUR,
  Number(process.env.SIGNUPS_PER_DAY) || 10,
  'Too many new accounts from this network today. Please try again tomorrow.',
  false,
);
const codeLimit = limiter(
  HOUR,
  Number(process.env.CODES_PER_HOUR) || 20,
  'Too many codes requested. Please try again later.',
  false,
);

const isUpload = (req: Request) =>
  req.method === 'POST' &&
  (req.path === '/api/posts' || req.path === '/api/posts/' || req.path.startsWith('/api/media/upload'));

const isSignIn = (req: Request) =>
  (req.method === 'POST' && ['/api/auth/login', '/api/auth/recover', '/api/auth/google'].includes(req.path)) ||
  // Confirming a chat PIN reset takes a password or code, so guesses are limited like sign-ins.
  (req.method === 'POST' && req.path === '/api/e2ee/keys/me/reset/verify');

const isSignUp = (req: Request) => req.method === 'POST' && req.path === '/api/auth/register';

const isCode = (req: Request) =>
  req.method === 'POST' &&
  [
    '/api/auth/resend-code',
    '/api/auth/add-email',
    '/api/auth/email/request-code',
    '/api/auth/verify-email',
    '/api/auth/email/verify',
    '/api/e2ee/keys/me/reset',
  ].includes(req.path);

/** Runs the limits that apply to a request, one after another; the first to object answers. */
export const rateLimiting: RequestHandler = (req, res, next) => {
  // Uploaded files are streamed in slices, and health checks come from the server itself.
  if (req.path.startsWith('/uploads') || req.path === '/health') return next();
  const limits: RequestHandler[] = [clientKey(req).startsWith('user:') ? userFlood : ipFlood];
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) limits.push(writeLimit);
  if (isUpload(req)) limits.push(uploadLimiter);
  if (isSignIn(req)) limits.push(authLimiter);
  if (isSignUp(req)) limits.push(signUpLimit);
  if (isCode(req)) limits.push(codeLimit);
  const run = (i: number): void => {
    if (i === limits.length) return next();
    limits[i](req, res, (error?: unknown) => (error ? next(error) : run(i + 1)));
  };
  run(0);
};
