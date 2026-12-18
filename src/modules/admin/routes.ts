import { Router, Response } from 'express';
import bcrypt from 'bcrypt';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';
import { prisma } from '../../config/prisma';
import { ADMIN_UPLOAD_DIR } from '../../config/storage';
import { requireAdmin, signAdminToken, AdminRequest } from './auth';

const UPLOAD_DIR = ADMIN_UPLOAD_DIR;

const MAX_MB = parseInt(process.env.ADMIN_MAX_UPLOAD_MB || '200', 10);

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    // Never trust the client's filename on disk
    filename: (_req, file, cb) => cb(null, randomUUID() + path.extname(file.originalname).slice(0, 16).replace(/[^.\w]/g, '')),
  }),
  limits: { fileSize: MAX_MB * 1024 * 1024 },
});

const toFile = (r: any) => ({
  id: r.id,
  originalName: r.originalName,
  mimeType: r.mimeType,
  size: Number(r.size),
  description: r.description,
  uploadedAt: r.createdAt,
});

const h = (fn: (req: any, res: any, next: any) => Promise<any>) => (req: any, res: any, next: any) => fn(req, res, next).catch(next);

const router = Router();

// POST /api/admin/login
router.post('/login', h(async (req, res: Response) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password) {
    res.status(400).json({ success: false, error: 'Email and password are required' });
    return;
  }
  const admin = await prisma.admin.findUnique({ where: { email } });
  // Compare even when no admin exists to keep timing uniform
  const ok = await bcrypt.compare(password, admin?.passwordHash || '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinva');
  if (!admin || !ok) {
    res.status(401).json({ success: false, error: 'Invalid credentials' });
    return;
  }
  res.json({
    success: true,
    data: { accessToken: signAdminToken(admin.id, admin.email), admin: { id: admin.id, email: admin.email } },
  });
}));

router.get('/me', requireAdmin, (req: AdminRequest, res) => {
  res.json({ success: true, data: { id: req.admin!.adminId, email: req.admin!.email } });
});

// GET /api/admin/files?limit=&offset=&q=
router.get('/files', requireAdmin, h(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 200);
  const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0);
  const q = String(req.query.q || '').trim();
  const where = q
    ? { OR: [{ originalName: { contains: q, mode: 'insensitive' as const } }, { description: { contains: q, mode: 'insensitive' as const } }] }
    : {};
  const [files, total, sum] = await Promise.all([
    prisma.adminFile.findMany({ where, orderBy: { createdAt: 'desc' }, take: limit, skip: offset }),
    prisma.adminFile.count({ where }),
    prisma.adminFile.aggregate({ where, _sum: { size: true } }),
  ]);
  res.json({
    success: true,
    data: { files: files.map(toFile), total, totalSize: Number(sum._sum.size ?? 0) },
  });
}));

// POST /api/admin/files  (multipart: file, description?)
router.post('/files', requireAdmin, (req: AdminRequest, res, next) => {
  upload.single('file')(req, res, async (err: any) => {
    if (err) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      res.status(tooBig ? 413 : 400).json({ success: false, error: tooBig ? `File exceeds ${MAX_MB}MB limit` : err.message });
      return;
    }
    if (!req.file) {
      res.status(400).json({ success: false, error: 'No file provided (field name: file)' });
      return;
    }
    try {
      // multer decodes names as latin1; restore utf8
      const original = Buffer.from(req.file.originalname, 'latin1').toString('utf8').slice(0, 512);
      const row = await prisma.adminFile.create({
        data: {
          originalName: original,
          storedName: req.file.filename,
          mimeType: req.file.mimetype || 'application/octet-stream',
          size: req.file.size,
          description: req.body?.description ? String(req.body.description).slice(0, 2000) : null,
          uploadedBy: req.admin!.adminId,
        },
      });
      res.status(201).json({ success: true, data: toFile(row) });
    } catch (e) {
      fs.unlink(req.file.path, () => {});
      next(e);
    }
  });
});

const UUID_RE = /^[0-9a-f-]{36}$/i;

async function findFile(id: string) {
  if (!UUID_RE.test(id)) return null;
  return prisma.adminFile.findUnique({ where: { id } });
}

router.get('/files/:id', requireAdmin, h(async (req, res) => {
  const f = await findFile(req.params.id);
  if (!f) { res.status(404).json({ success: false, error: 'File not found' }); return; }
  res.json({ success: true, data: toFile(f) });
}));

// GET /api/admin/files/:id/download  (?inline=1 to view in-browser)
router.get('/files/:id/download', requireAdmin, h(async (req, res) => {
  const f = await findFile(req.params.id);
  const filePath = f && path.join(UPLOAD_DIR, path.basename(f.storedName));
  if (!f || !filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ success: false, error: 'File not found' });
    return;
  }
  const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
  res.setHeader('Content-Type', f.mimeType);
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${f.originalName.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.originalName)}`,
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(filePath);
}));

router.delete('/files/:id', requireAdmin, h(async (req, res) => {
  const f = await findFile(req.params.id);
  if (!f) { res.status(404).json({ success: false, error: 'File not found' }); return; }
  await prisma.adminFile.delete({ where: { id: f.id } });
  fs.unlink(path.join(UPLOAD_DIR, path.basename(f.storedName)), () => {});
  res.json({ success: true, message: 'File deleted' });
}));

// ─── Moderation queue ───
// Things the automatic checks (rules, then the AI) think a person should look at. Nothing is removed on its own.

const toFlag = (f: any, authors: Map<string, any>) => ({
  id: f.id,
  targetType: f.targetType,
  targetId: f.targetId,
  author: f.userId ? (authors.get(f.userId) ?? null) : null,
  categories: f.categories,
  severity: f.severity,
  reason: f.reason,
  source: f.source,
  excerpt: f.excerpt,
  mediaUrl: f.mediaUrl,
  status: f.status,
  createdAt: f.createdAt,
  reviewedAt: f.reviewedAt,
});

// GET /api/admin/moderation?status=open|dismissed|removed|all&type=&limit=&offset=
router.get('/moderation', requireAdmin, h(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 200);
  const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0);
  const status = String(req.query.status || 'open');
  const type = String(req.query.type || '');
  const where: any = {};
  if (status !== 'all') where.status = status;
  if (type) where.targetType = type;
  const [rows, total, open] = await Promise.all([
    prisma.moderationFlag.findMany({
      where,
      // The serious ones first, then the newest.
      orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }],
      take: 400,
    }),
    prisma.moderationFlag.count({ where }),
    prisma.moderationFlag.count({ where: { status: 'open' } }),
  ]);
  const weight: Record<string, number> = { high: 0, medium: 1, low: 2 };
  rows.sort((a, b) => (weight[a.severity] ?? 3) - (weight[b.severity] ?? 3) || b.createdAt.getTime() - a.createdAt.getTime());
  const page = rows.slice(offset, offset + limit);
  const ids = [...new Set(page.map((f) => f.userId).filter(Boolean) as string[])];
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, displayName: true } });
  const authors = new Map(users.map((u) => [u.id, u]));
  res.json({ success: true, data: { flags: page.map((f) => toFlag(f, authors)), total, open } });
}));

// POST /api/admin/moderation/:id  { action: "dismiss" | "remove" | "reopen" }
router.post('/moderation/:id', requireAdmin, h(async (req: AdminRequest, res) => {
  if (!UUID_RE.test(req.params.id)) { res.status(404).json({ success: false, error: 'Flag not found' }); return; }
  const flag = await prisma.moderationFlag.findUnique({ where: { id: req.params.id } });
  if (!flag) { res.status(404).json({ success: false, error: 'Flag not found' }); return; }
  const action = String(req.body?.action || '');
  if (!['dismiss', 'remove', 'reopen'].includes(action)) {
    res.status(400).json({ success: false, error: 'action must be dismiss, remove or reopen' });
    return;
  }
  if (action === 'remove') {
    // Removing is a person's decision, made here. A chat report has no single item to remove.
    const now = new Date();
    switch (flag.targetType) {
      case 'post':
        await prisma.post.updateMany({ where: { id: flag.targetId }, data: { isDeleted: true, deletedAt: now } });
        break;
      case 'comment':
        await prisma.comment.updateMany({ where: { id: flag.targetId }, data: { isDeleted: true, deletedAt: now } });
        break;
      case 'story':
        await prisma.story.deleteMany({ where: { id: flag.targetId } });
        break;
      case 'message':
        await prisma.message.updateMany({ where: { id: flag.targetId }, data: { isDeleted: true } });
        break;
      default:
        res.status(400).json({ success: false, error: 'Nothing to remove for this kind of flag; dismiss it instead' });
        return;
    }
  }
  const updated = await prisma.moderationFlag.update({
    where: { id: flag.id },
    data:
      action === 'reopen'
        ? { status: 'open', reviewedAt: null, reviewedBy: null }
        : { status: action === 'remove' ? 'removed' : 'dismissed', reviewedAt: new Date(), reviewedBy: req.admin!.adminId },
  });
  res.json({ success: true, data: { id: updated.id, status: updated.status } });
}));

export default router;
