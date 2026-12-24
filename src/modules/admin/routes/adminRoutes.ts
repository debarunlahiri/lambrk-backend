import { Router } from 'express';
import { requireAdmin } from '../middleware/adminAuth';
import {
  login,
  getCurrentAdmin,
  listFiles,
  uploadFile,
  getFile,
  downloadFile,
  deleteFile,
  listModerationCases,
  resolveModerationCase,
  announce,
} from '../controllers/adminController';
import { getOverview } from '../controllers/overviewController';
import { listUsers, banUser } from '../controllers/userAdminController';
import { downloadSafetyAttachment, listReports, resolveReport } from '../controllers/reportAdminController';
import { listCrashes } from '../controllers/crashAdminController';
import { getSettings, saveAccount, saveOrigins } from '../controllers/settingsController';
import { getUser, getUserActivity, removeUserContent, signOutUser } from '../controllers/userDetailController';

import { createApiKey, getApiKeys, revokeApiKey, setApiExternal } from '../../apikeys/controllers/apiKeyController';

const router = Router();

// POST /api/admin/login
router.post('/login', login);

router.get('/me', requireAdmin, getCurrentAdmin);

// GET /api/admin/files?limit=&offset=&q=
router.get('/files', requireAdmin, listFiles);

// POST /api/admin/files  (multipart: file, description?)
router.post('/files', requireAdmin, uploadFile);

router.get('/files/:id', requireAdmin, getFile);

// GET /api/admin/files/:id/download  (?inline=1 to view in-browser)
router.get('/files/:id/download', requireAdmin, downloadFile);

router.delete('/files/:id', requireAdmin, deleteFile);

// GET /api/admin/moderation?status=open|dismissed|removed|all&type=&limit=&offset=
router.get('/moderation', requireAdmin, listModerationCases);

// POST /api/admin/moderation/:id  { action: "dismiss" | "remove" | "reopen" }
router.post('/moderation/:id', requireAdmin, resolveModerationCase);

// POST /api/admin/announcements  { type: "maintenance" | "announcement", title, body, announcementId? }
router.post('/announcements', requireAdmin, announce);

router.get('/overview', requireAdmin, getOverview);

// GET /api/admin/users?q=&status=all|banned
router.get('/users', requireAdmin, listUsers);
// POST /api/admin/users/:id/ban  { banned, reason? }
router.post('/users/:id/ban', requireAdmin, banUser);
router.get('/users/:id', requireAdmin, getUser);
router.get('/users/:id/activity/:kind', requireAdmin, getUserActivity);
router.post('/users/:id/signout', requireAdmin, signOutUser);
router.post('/users/:id/remove/:kind/:itemId', requireAdmin, removeUserContent);

// kind: posts | chats | safety
router.get('/reports/safety/files/:id', requireAdmin, downloadSafetyAttachment);
router.get('/reports/:kind', requireAdmin, listReports);
router.post('/reports/:kind/:id', requireAdmin, resolveReport);

router.get('/crashes', requireAdmin, listCrashes);

router.get('/settings', requireAdmin, getSettings);
router.post('/settings/account', requireAdmin, saveAccount);
router.post('/settings/origins', requireAdmin, saveOrigins);

// Keys for outside apps, and which APIs they may reach.
router.get('/api-keys', requireAdmin, getApiKeys);
router.post('/api-keys', requireAdmin, createApiKey);
router.post('/api-keys/:id/revoke', requireAdmin, revokeApiKey);
router.post('/apis/:id', requireAdmin, setApiExternal);

export default router;
