import * as adminRepo from '../repositories/adminRepository';
import { contains, dayRange, numberRange, orderOf, text, ticked } from '../listQuery';
import { listServerFiles } from '../services/serverFilesService';
import { sendAnnouncement } from '../../app/services/announcementService';
import { NextFunction } from 'express';
import { ADMIN_UPLOAD_DIR } from '../../../config/storage';
import multer from 'multer';
import { randomUUID } from 'crypto';
import path from 'path';

import { Response } from 'express';
import bcrypt from 'bcrypt';
import { signAdminToken, AdminRequest } from '../middleware/adminAuth';
import fs from 'fs';

const UPLOAD_DIR = ADMIN_UPLOAD_DIR;

const MAX_MB = parseInt(process.env.ADMIN_MAX_UPLOAD_MB || '200', 10);

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    // Never trust the client's filename on disk
    filename: (_req, file, cb) =>
      cb(
        null,
        randomUUID() +
          path
            .extname(file.originalname)
            .slice(0, 16)
            .replace(/[^.\w]/g, ''),
      ),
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

const h = (fn: (req: any, res: any, next: any) => Promise<any>) => (req: any, res: any, next: any) =>
  fn(req, res, next).catch(next);

const UUID_RE = /^[0-9a-f-]{36}$/i;

async function findFile(id: string) {
  if (!UUID_RE.test(id)) return null;
  return adminRepo.findAdminFile(id);
}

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

// POST /api/admin/announcements
export const announce = h(async (req: AdminRequest, res: Response) => {
  res.json({ success: true, data: await sendAnnouncement(req.body) });
});

// POST /api/admin/login
export const login = h(async (req, res: Response) => {
  const email = String(req.body?.email || '')
    .trim()
    .toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password) {
    res.status(400).json({ success: false, error: 'Email and password are required' });
    return;
  }
  const admin = await adminRepo.findAdmin(email);
  // Compare even when no admin exists to keep timing uniform
  const ok = await bcrypt.compare(
    password,
    admin?.passwordHash || '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinva',
  );
  if (!admin || !ok) {
    res.status(401).json({ success: false, error: 'Invalid credentials' });
    return;
  }
  res.json({
    success: true,
    data: { accessToken: signAdminToken(admin.id, admin.email), admin: { id: admin.id, email: admin.email } },
  });
});

export const getCurrentAdmin = (req: AdminRequest, res: Response) => {
  res.json({ success: true, data: { id: req.admin!.adminId, email: req.admin!.email } });
};

// GET /api/admin/files?q=&name=&folder=&type=&sizeMin=&sizeMax=&dateFrom=&sort=&dir=&limit=&offset=   size in KB
export const listFiles = h(async (req, res: Response) => {
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 200);
  const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0);
  res.json({ success: true, data: await listServerFiles(req.query, limit, offset) });
});

// POST /api/admin/files  (multipart: file, description?)
export const uploadFile = (req: AdminRequest, res: Response, next: NextFunction) => {
  upload.single('file')(req, res, async (err: any) => {
    if (err) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      res
        .status(tooBig ? 413 : 400)
        .json({ success: false, error: tooBig ? `File exceeds ${MAX_MB}MB limit` : err.message });
      return;
    }
    if (!req.file) {
      res.status(400).json({ success: false, error: 'No file provided (field name: file)' });
      return;
    }
    try {
      // multer decodes names as latin1; restore utf8
      const original = Buffer.from(req.file.originalname, 'latin1').toString('utf8').slice(0, 512);
      const row = await adminRepo.createAdminFile({
        originalName: original,
        storedName: req.file.filename,
        mimeType: req.file.mimetype || 'application/octet-stream',
        size: req.file.size,
        description: req.body?.description ? String(req.body.description).slice(0, 2000) : null,
        uploadedBy: req.admin!.adminId,
      });
      res.status(201).json({ success: true, data: toFile(row) });
    } catch (e) {
      fs.unlink(req.file.path, () => {});
      next(e);
    }
  });
};

export const getFile = h(async (req, res: Response) => {
  const f = await findFile(req.params.id);
  if (!f) {
    res.status(404).json({ success: false, error: 'File not found' });
    return;
  }
  res.json({ success: true, data: toFile(f) });
});

// GET /api/admin/files/:id/download  (?inline=1 to view in-browser)
export const downloadFile = h(async (req, res: Response) => {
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
});

export const deleteFile = h(async (req, res: Response) => {
  const f = await findFile(req.params.id);
  if (!f) {
    res.status(404).json({ success: false, error: 'File not found' });
    return;
  }
  await adminRepo.deleteAdminFile(f.id);
  fs.unlink(path.join(UPLOAD_DIR, path.basename(f.storedName)), () => {});
  res.json({ success: true, message: 'File deleted' });
});

const SEVERITY: Record<string, number> = { high: 0, medium: 1, low: 2 };

// GET /api/admin/moderation?status=&type=&severity=&categories=&source=&reason=&author=&dateFrom=&sort=&dir=
export const listModerationCases = h(async (req, res: Response) => {
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 200);
  const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0);
  const { query } = req;
  const statuses = ticked(query.status);
  const types = ticked(query.type);
  const severities = ticked(query.severity);
  const categories = ticked(query.categories);
  const source = text(query.source);
  const reason = text(query.reason);
  const author = text(query.author).replace(/^@/, '');
  const created = dayRange(query, 'date');
  const where: any = {
    ...(statuses ? { status: { in: statuses } } : {}),
    ...(types ? { targetType: { in: types } } : {}),
    ...(severities ? { severity: { in: severities } } : {}),
    ...(categories ? { categories: { hasSome: categories } } : {}),
    ...(source ? { source: contains(source) } : {}),
    ...(reason ? { OR: [{ reason: contains(reason) }, { excerpt: contains(reason) }] } : {}),
    ...(author ? { userId: { in: (await adminRepo.findUserIdsByUsername(author)).map((u) => u.id) } } : {}),
    ...(created ? { createdAt: created } : {}),
  };
  // Severity is a word, so its order is worked out here; the other columns are sorted by the database.
  const bySeverity = !['type', 'source', 'status', 'date'].includes(text(query.sort));
  const sorts = { type: 'targetType', source: 'source', status: 'status', date: 'createdAt' };
  const newestFirst = [{ createdAt: 'desc' }, { id: 'asc' }];
  const [keys, open] = await Promise.all([
    adminRepo.listModerationFlagKeys(where, bySeverity ? newestFirst : orderOf(query, sorts, 'date')),
    adminRepo.countModerationFlagsForListModerationCases(),
  ]);
  if (bySeverity) {
    // Most serious first unless the least serious was asked for.
    const direction = query.sort === 'severity' && query.dir === 'asc' ? -1 : 1;
    keys.sort((a, b) => direction * ((SEVERITY[a.severity] ?? 3) - (SEVERITY[b.severity] ?? 3)));
  }
  const ids = keys.slice(offset, offset + limit).map((k) => k.id);
  const found = new Map((await adminRepo.listModerationFlagsById(ids)).map((f) => [f.id, f]));
  const page = ids.map((id) => found.get(id)).filter((f): f is NonNullable<typeof f> => !!f);
  const userIds = [...new Set(page.map((f) => f.userId).filter(Boolean) as string[])];
  const authors = new Map((await adminRepo.listUsers(userIds)).map((u) => [u.id, u]));
  res.json({ success: true, data: { flags: page.map((f) => toFlag(f, authors)), total: keys.length, open } });
});

// POST /api/admin/moderation/:id  { action: "dismiss" | "remove" | "reopen" }
export const resolveModerationCase = h(async (req: AdminRequest, res: Response) => {
  if (!UUID_RE.test(req.params.id)) {
    res.status(404).json({ success: false, error: 'Flag not found' });
    return;
  }
  const flag = await adminRepo.findModerationFlag(req.params.id);
  if (!flag) {
    res.status(404).json({ success: false, error: 'Flag not found' });
    return;
  }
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
        await adminRepo.updateManyPosts(flag.targetId, now);
        break;
      case 'comment':
        await adminRepo.updateManyComments(flag.targetId, now);
        break;
      case 'story':
        await adminRepo.deleteManyStories(flag.targetId);
        break;
      case 'message':
        await adminRepo.updateManyMessages(flag.targetId);
        break;
      default:
        res.status(400).json({ success: false, error: 'Nothing to remove for this kind of flag; dismiss it instead' });
        return;
    }
  }
  const updated = await adminRepo.updateModerationFlag(flag.id, action, req.admin!.adminId);
  res.json({ success: true, data: { id: updated.id, status: updated.status } });
});
