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
} from '../controllers/adminController';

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

export default router;
