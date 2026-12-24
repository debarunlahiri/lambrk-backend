import './config/env';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import sharp from 'sharp';
import { prisma } from './config/prisma';
import { apiError } from './utils/apiError';
import { UPLOAD_DIR } from './config/storage';
import { rateLimiting } from './middleware/rateLimiter';
import authRoutes from './modules/auth/routes/authRoutes';
import { prepareEmailVerification } from './modules/auth/services/emailVerificationService';
import postsRoutes from './modules/posts/routes/postsRoutes';
import communitiesRoutes from './modules/communities/routes/communitiesRoutes';
import interactionsRoutes from './modules/interactions/routes/interactionsRoutes';
import mediaRoutes from './modules/media/routes/mediaRoutes';
import storiesRoutes from './modules/stories/routes/storiesRoutes';
import { startStoryCleanup } from './modules/stories/services/storyCleanupService';
import usersRoutes from './modules/users/routes/usersRoutes';
import messagesRoutes from './modules/messages/routes/messagesRoutes';
import searchRoutes from './modules/search/routes/searchRoutes';
import placesRoutes from './modules/places/routes/placesRoutes';
import crashRoutes from './modules/crashes/routes/crashRoutes';
import e2eeRoutes from './modules/e2ee/routes/e2eeRoutes';
import linkRoutes from './modules/links/routes/linkRoutes';
import videoRoutes from './modules/videos/routes/videoRoutes';
import analyticsRoutes from './modules/analytics/routes/analyticsRoutes';
import appRoutes from './modules/app/routes/appRoutes';
import { announceRelease } from './modules/app/services/releaseService';
import ageRoutes from './modules/safety/routes/ageRoutes';
import safetyRoutes from './modules/safety/routes/safetyRoutes';
import { requireAge } from './middleware/requireAge';
import { PostsService } from './modules/posts/services/postsService';
import { backfillShortCodes } from './utils/shortCode';
import { updateKarma } from './utils/karma';
import { securityHeaders } from './middleware/securityHeaders';
import { notificationRoutes, deviceRoutes } from './modules/notifications/routes/notificationRoutes';
import adminRoutes from './modules/admin/routes/adminRoutes';
import { checkAdmin } from './modules/admin/services/adminSeedService';
import { allowedAdminOrigins } from './modules/admin/services/settingsService';
import { attachSocket } from './realtime/socket';
import { apiKeyGate } from './modules/apikeys/middleware/apiKeyGate';
import externalRoutes from './modules/apikeys/routes/externalRoutes';
import summariesRoutes from './modules/ai/routes/summaryRoutes';
import { startEmbeddingBackfill } from './modules/ai/services/embeddingService';

// Small-server tuning: libvips keeps a big operation cache and one worker thread per core by default.
// One thread + no cache keeps image processing from spiking RAM/CPU on a 512 MB box.
sharp.cache(false);
sharp.concurrency(1);

const PORT = Number(process.env.SERVER_PORT || process.env.GATEWAY_LISTEN_PORT || 4400);

const app = express();
app.disable('x-powered-by');
// Behind nginx / a load balancer, set TRUST_PROXY=1 so req.ip (used for rate limiting) is the real client IP.
// A proxy on this machine is trusted by default: without that, everyone behind it would share one rate limit.
app.set(
  'trust proxy',
  process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : 'loopback',
);
app.use(securityHeaders);

// Live request log in the console: "GET /api/posts/feed 200 12ms". Static /uploads is skipped (video range requests are noisy).
if (process.env.LOG_REQUESTS !== 'false') {
  app.use((req, res, next) => {
    if (req.path.startsWith('/uploads') && process.env.LOG_UPLOADS !== 'true') return next();
    const start = Date.now();
    res.on('finish', () => {
      const t = new Date().toLocaleTimeString('en-GB');
      console.log(`${t} ${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${Date.now() - start}ms`);
    });
    next();
  });
}

// ---- Admin: its own CORS origins and body parsing, mounted before the public middleware ----
app.use(
  '/api/admin',
  // The allowed addresses are kept in the database, so they are looked up as requests come.
  cors((_req, done) => {
    allowedAdminOrigins()
      .then((origin) => done(null, { origin, credentials: true, exposedHeaders: ['Content-Disposition'] }))
      .catch(done);
  }),
  express.json(),
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    // Everywhere a password is checked.
    skip: (req) => !['/login', '/settings/account'].includes(req.path),
    message: { success: false, error: 'Too many login attempts, please try again later' },
  }),
  adminRoutes,
);

// ---- Public API ----
const publicOrigins = (process.env.CORS_ORIGIN || 'http://localhost:3000')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({ origin: publicOrigins, credentials: true }));
// Before the body is read, so a flood costs as little as possible.
app.use(rateLimiting);
// Outside apps, which send an API key, are held to what has been opened to them.
app.use(apiKeyGate);
app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: false, limit: '50kb', parameterLimit: 100 }));

// Uploaded images and videos (static, supports range requests for video seeking). Temp files stay private.
app.use('/uploads/tmp', (_req, res) => res.sendStatus(404));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d', immutable: true, index: false, dotfiles: 'ignore' }));

// Before every route: no signed-in use without an adult's date of birth.
app.use('/api', requireAge);
app.use('/api/auth', authRoutes);
app.use('/api/app', appRoutes);
app.use('/api/age', ageRoutes);
app.use('/api/safety', safetyRoutes);
app.use('/api/posts', postsRoutes);
app.use('/api/videos', videoRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/links', linkRoutes);
app.use('/api/communities', communitiesRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/stories', storiesRoutes);
app.use('/api/conversations', messagesRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/ai', summariesRoutes);
app.use('/api/places', placesRoutes);
app.use('/api/crashes', crashRoutes);
// Only reachable with an API key.
app.use('/api/external', externalRoutes);
app.use('/api/e2ee', e2eeRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/devices', deviceRoutes);
app.use('/api', interactionsRoutes); // /votes /comments /saved /reports /notifications

app.get('/health', (_req, res) => {
  const m = process.memoryUsage();
  res.json({
    success: true,
    message: 'Lambrk API is running',
    memoryMb: { rss: Math.round(m.rss / 1048576), heapUsed: Math.round(m.heapUsed / 1048576) },
    timestamp: new Date().toISOString(),
  });
});

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ success: false, error: 'File is too large' });
    return;
  }
  // A wrong field name or too many files is the caller's mistake, not the server's.
  if (err instanceof multer.MulterError) {
    res.status(400).json({ success: false, error: err.message });
    return;
  }
  const e = apiError(err, 500, 'Internal server error');
  if (e.status >= 500) console.error('Error:', err);
  res.status(e.status).json({ success: false, error: e.message });
});

process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', e));

const server = app.listen(PORT, () => {
  console.log(
    `Lambrk API running on http://localhost:${PORT}  (db: ${(process.env.DATABASE_URL || '').replace(/\/\/[^@]*@/, '//').split('?')[0]})`,
  );
  startStoryCleanup();
  backfillShortCodes().catch((e) => console.error('Short link codes failed:', e?.message || e));
  // The "Best" feed's order follows votes and comments.
  const rankFeeds = () =>
    new PostsService().updateHotScores().catch((e) => console.error('Feed ranking failed:', e?.message || e));
  rankFeeds();
  setInterval(rankFeeds, 60_000).unref();
  const countKarma = () => updateKarma().catch((e) => console.error('Karma update failed:', e?.message || e));
  countKarma();
  setInterval(countKarma, 60_000).unref();
  prepareEmailVerification().catch((e) => console.error('Email verification setup failed:', e));
  setInterval(() => prepareEmailVerification().catch(() => {}), 6 * 60 * 60 * 1000).unref();
  startEmbeddingBackfill();
  announceRelease().catch((e) => console.error('Update push failed:', e?.message || e));
  checkAdmin().catch((e) => console.error('Admin account check failed:', e));
});
attachSocket(server);
// Slow mobile connections uploading up to 100 MB videos need more than Node's 5-minute default.
server.requestTimeout = 10 * 60 * 1000;
server.keepAliveTimeout = 65_000;
// A connection that dribbles its headers in is dropped, and one can't be reused forever.
server.headersTimeout = 66_000;
server.maxRequestsPerSocket = 1_000;

const shutdown = () => {
  server.close(() => prisma.$disconnect().finally(() => process.exit(0)));
  // Idle keep-alive connections would hold close() open; drop them right away.
  server.closeIdleConnections?.();
  setTimeout(() => server.closeAllConnections?.(), 2_000).unref();
  setTimeout(() => process.exit(0), 4_000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
