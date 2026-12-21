import { Router } from 'express';
import fs from 'fs';
import multer from 'multer';
import { TMP_DIR } from '../../../config/storage';
import { v4 as uuidv4 } from 'uuid';
import { authenticate } from '../../../middleware/authenticate';
import {
  getStorySettings,
  updateStorySettings,
  setCloseFriend,
  getStoryTray,
  getUserStories,
  createStory,
  viewStory,
  listStoryViewers,
  deleteStory,
} from '../controllers/storiesController';

const router = Router();

// 2 minutes, plus the moment cameras take to stop
const IMAGE_TYPES = /^image\/(jpeg|png|gif|webp|heic|heif)$/;

const VIDEO_TYPES = /^video\/(mp4|quicktime|webm|3gpp|x-matroska|x-m4v)$/;

// Streamed to disk, never held in RAM (512 MB server).
const upload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, uuidv4()),
  }),
  limits: { fileSize: 100 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    cb(null, file.fieldname === 'video' ? VIDEO_TYPES.test(file.mimetype) : IMAGE_TYPES.test(file.mimetype)),
});

const cleanupTemp: import('express').RequestHandler = (req, res, next) => {
  res.on('close', () => {
    const files = Object.values((req.files || {}) as Record<string, Express.Multer.File[]>).flat();
    for (const f of files) fs.rm(f.path, { force: true }, () => {});
  });
  next();
};

/** My story audience, and who is on my close friends list. */
router.get('/settings', authenticate, getStorySettings);

router.put('/settings', authenticate, updateStorySettings);

router.put('/close-friends/:userId', authenticate, setCloseFriend);

/** Tray: me first, then people I follow who have an active story. Unseen ones come first. */
router.get('/', authenticate, getStoryTray);

/** All active stories of one user, oldest first. */
router.get('/user/:userId', authenticate, getUserStories);

router.post(
  '/',
  authenticate,
  cleanupTemp,
  upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'video', maxCount: 1 },
  ]),
  createStory,
);

router.post('/:id/view', authenticate, viewStory);

router.get('/:id/viewers', authenticate, listStoryViewers);

router.delete('/:id', authenticate, deleteStory);

export default router;
