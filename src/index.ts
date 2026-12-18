import './config/env';
import express from 'express';
import cors from 'cors';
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
import storiesRoutes, { startStoryCleanup } from './modules/stories/storiesRoutes';
import usersRoutes from './modules/users/routes/usersRoutes';
import messagesRoutes from './modules/messages/messagesRoutes';
import searchRoutes from './modules/search/searchRoutes';
import placesRoutes from './modules/places/placesRoutes';
import { notificationRoutes, deviceRoutes } from './modules/notifications/routes';
import adminRoutes from './modules/admin/routes';
import { initAdmin } from './modules/admin/seed';
import { attachSocket } from './realtime/socket';
import summariesRoutes from './modules/ai/summaries';
import { startEmbeddingBackfill } from './modules/ai/embeddings';

// Small-server tuning: libvips keeps a big operation cache and one worker thread per core by default.
// One thread + no cache keeps image processing from spiking RAM/CPU on a 512 MB box.
sharp.cache(false);
sharp.concurrency(1);

const PORT = Number(process.env.SERVER_PORT || process.env.GATEWAY_LISTEN_PORT || 4400);

const app = express();
app.disable('x-powered-by');
// Behind nginx / a load balancer, set TRUST_PROXY=1 so req.ip (used for rate limiting) is the real client IP.
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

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
const adminOrigins = (process.env.ADMIN_CORS_ORIGIN || 'http://localhost:3000').split(',').map((s) => s.trim());
app.use(
  '/api/admin',
  cors({ origin: adminOrigins, credentials: true, exposedHeaders: ['Content-Disposition'] }),
  express.json(),
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path !== '/login',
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
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Only uploads and failed sign-ins are limited; browsing never is.
app.use(rateLimiting);

// Uploaded images and videos (static, supports range requests for video seeking). Temp files stay private.
app.use('/uploads/tmp', (_req, res) => res.sendStatus(404));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d', immutable: true, index: false, dotfiles: 'ignore' }));

app.use('/api/auth', authRoutes);
app.use('/api/posts', postsRoutes);
app.use('/api/communities', communitiesRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/stories', storiesRoutes);
app.use('/api/conversations', messagesRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/ai', summariesRoutes);
app.use('/api/places', placesRoutes);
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
  const e = apiError(err, 500, 'Internal server error');
  if (e.status >= 500) console.error('Error:', err);
  res.status(e.status).json({ success: false, error: e.message });
});

process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', e));

const server = app.listen(PORT, () => {
  console.log(`Lambrk API running on http://localhost:${PORT}  (db: ${(process.env.DATABASE_URL || '').replace(/\/\/[^@]*@/, '//').split('?')[0]})`);
  startStoryCleanup();
  prepareEmailVerification().catch((e) => console.error('Email verification setup failed:', e));
  setInterval(() => prepareEmailVerification().catch(() => {}), 6 * 60 * 60 * 1000).unref();
  startEmbeddingBackfill();
  initAdmin().catch((e) => console.error('Admin account setup failed:', e));
});
attachSocket(server);
// Slow mobile connections uploading up to 100 MB videos need more than Node's 5-minute default.
server.requestTimeout = 10 * 60 * 1000;
server.keepAliveTimeout = 65_000;

const shutdown = () => {
  server.close(() => prisma.$disconnect().finally(() => process.exit(0)));
  // Idle keep-alive connections would hold close() open; drop them right away.
  server.closeIdleConnections?.();
  setTimeout(() => server.closeAllConnections?.(), 2_000).unref();
  setTimeout(() => process.exit(0), 4_000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
