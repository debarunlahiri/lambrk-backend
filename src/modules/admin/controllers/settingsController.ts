import { Response } from 'express';
import bcrypt from 'bcrypt';

import * as settingsRepo from '../repositories/settingsRepository';
import { allowedAdminOrigins, saveAdminOrigins } from '../services/settingsService';
import { AdminRequest } from '../middleware/adminAuth';
import { h, notFound } from '../utils';

const MIN_PASSWORD = 8;

const fail = (res: Response, status: number, error: string) => void res.status(status).json({ success: false, error });

// GET /api/admin/settings
export const getSettings = h<AdminRequest>(async (req, res) => {
  const admin = await settingsRepo.findAdminById(req.admin!.adminId);
  if (!admin) return notFound(res, 'Admin');
  res.json({ success: true, data: { email: admin.email, allowedOrigins: await allowedAdminOrigins() } });
});

// POST /api/admin/settings/account  { currentPassword, email, newPassword? }
export const saveAccount = h<AdminRequest>(async (req, res) => {
  const admin = await settingsRepo.findAdminById(req.admin!.adminId);
  if (!admin) return notFound(res, 'Admin');
  const email = String(req.body?.email ?? '')
    .trim()
    .toLowerCase();
  const newPassword = String(req.body?.newPassword ?? '');
  // 403, not 401: a wrong password here must not sign the admin out.
  if (!(await bcrypt.compare(String(req.body?.currentPassword ?? ''), admin.passwordHash))) {
    return fail(res, 403, 'Your current password isn’t right');
  }
  if (email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email');
  if (newPassword && newPassword.length < MIN_PASSWORD) {
    return fail(res, 400, `Use at least ${MIN_PASSWORD} characters for the new password`);
  }
  await settingsRepo.updateAdminAccount(admin.id, {
    email,
    ...(newPassword ? { passwordHash: await bcrypt.hash(newPassword, 12) } : {}),
  });
  res.json({ success: true, data: { email } });
});

// POST /api/admin/settings/origins  { allowedOrigins: string[] }
export const saveOrigins = h<AdminRequest>(async (req, res) => {
  const allowedOrigins = await saveAdminOrigins(req.body?.allowedOrigins, req.headers.origin);
  res.json({ success: true, data: { allowedOrigins } });
});
