import fs from 'fs';
import path from 'path';
import { SAFETY_UPLOAD_DIR } from '../../../config/storage';
import { AdminRequest } from '../middleware/adminAuth';
import { Response } from 'express';

import * as reportRepo from '../repositories/reportAdminRepository';
import { contains, dayRange, orderOf, text, ticked } from '../listQuery';
import { h, notFound, pageOf, UUID_RE } from '../utils';

const STATUSES: Record<string, string[]> = {
  posts: ['pending', 'reviewed', 'dismissed'],
  chats: ['pending', 'reviewed', 'dismissed'],
  safety: ['pending', 'reviewed', 'reported_to_police'],
};

/** The people named by id in chat and safety reports, which don't link to accounts themselves. */
async function withNames<T extends { reporterId: string | null; reportedUserId: string | null }>(rows: T[]) {
  const ids = rows.flatMap((r) => [r.reporterId, r.reportedUserId]).filter(Boolean) as string[];
  const names = new Map((await reportRepo.listNames([...new Set(ids)])).map((u) => [u.id, u]));
  return rows.map((r) => ({
    ...r,
    reporter: r.reporterId ? (names.get(r.reporterId) ?? null) : null,
    reported: r.reportedUserId ? (names.get(r.reportedUserId) ?? null) : null,
  }));
}

const SORTS = { reason: 'reason', status: 'status', date: 'createdAt' };

const username = (value: unknown) => text(value).replace(/^@/, '');

// GET /api/admin/reports/:kind?status=&reporter=&reported=&reason=&type=&details=&dateFrom=&sort=&dir=
//   kind: posts | chats | safety
export const listReports = h(async (req, res: Response) => {
  const { kind } = req.params;
  if (!STATUSES[kind]) return notFound(res, 'Report type');
  const { limit, offset } = pageOf(req);
  const { query } = req;
  const statuses = ticked(query.status);
  const created = dayRange(query, 'date');
  const reporter = username(query.reporter);
  const reported = username(query.reported);
  const reason = text(query.reason);
  const common = { ...(statuses ? { status: { in: statuses } } : {}), ...(created ? { createdAt: created } : {}) };

  if (kind === 'posts') {
    const [reports, total] = await reportRepo.listPostReports(
      {
        ...common,
        ...(reporter ? { reporter: { username: contains(reporter) } } : {}),
        ...(reported ? { post: { user: { username: contains(reported) } } } : {}),
        ...(reason ? { OR: [{ reason: contains(reason) }, { description: contains(reason) }] } : {}),
      },
      orderOf(query, SORTS, 'date'),
      limit,
      offset,
    );
    res.json({ success: true, data: { reports, total } });
    return;
  }

  // These two keep only ids, so a name is looked up first.
  const people = {
    ...common,
    ...(reporter ? { reporterId: { in: await reportRepo.findIdsByUsername(reporter) } } : {}),
    ...(reported ? { reportedUserId: { in: await reportRepo.findIdsByUsername(reported) } } : {}),
  };
  const type = text(query.type);
  const details = text(query.details);
  const [rows, total] =
    kind === 'chats'
      ? await reportRepo.listChatReports(
          { ...people, ...(reason ? { reason: contains(reason) } : {}) },
          orderOf(query, SORTS, 'date'),
          limit,
          offset,
        )
      : await reportRepo.listSafetyReports(
          {
            ...people,
            ...(type ? { targetType: contains(type) } : {}),
            ...(details ? { details: contains(details) } : {}),
          },
          orderOf(query, { type: 'targetType', details: 'details', status: 'status', date: 'createdAt' }, 'date'),
          limit,
          offset,
        );
  res.json({ success: true, data: { reports: await withNames<any>(rows), total } });
});

// POST /api/admin/reports/:kind/:id  { status, removePost? }
export const resolveReport = h(async (req, res: Response) => {
  const { kind, id } = req.params;
  const status = String(req.body?.status ?? '');
  if (!STATUSES[kind] || !UUID_RE.test(id)) return notFound(res, 'Report');
  if (!STATUSES[kind].includes(status)) {
    res.status(400).json({ success: false, error: `status must be one of: ${STATUSES[kind].join(', ')}` });
    return;
  }
  if (kind === 'posts' && req.body?.removePost === true) await reportRepo.removeReportedPost(id);
  const set = {
    posts: reportRepo.setPostReportStatus,
    chats: reportRepo.setChatReportStatus,
    safety: reportRepo.setSafetyReportStatus,
  }[kind as 'posts' | 'chats' | 'safety'];
  if (!(await set(id, status)).count) return notFound(res, 'Report');
  res.json({ success: true, data: { id, status } });
});

// GET /api/admin/reports/safety/files/:id  always a download: these are never shown inside the admin.
export const downloadSafetyAttachment = h<AdminRequest>(async (req, res) => {
  const file = UUID_RE.test(req.params.id) ? await reportRepo.findSafetyAttachment(req.params.id) : null;
  const filePath = file && path.join(SAFETY_UPLOAD_DIR, path.basename(file.storedName));
  if (!file || !filePath || !fs.existsSync(filePath)) return notFound(res, 'File');
  // Who opened evidence is kept on record.
  console.warn(`Safety evidence ${file.id} of report ${file.reportId} downloaded by ${req.admin!.email}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.download(filePath, file.originalName);
});
