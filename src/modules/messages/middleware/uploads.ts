import fs from 'fs';
import path from 'path';
import { CHAT_UPLOAD_DIR, UPLOAD_DIR, TMP_DIR } from '../../../config/storage';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { MAX_FILE_BYTES, FILE_TYPES } from '../constants';

/**
 * The forwarding marks for a copy the app sends itself (encrypted chats). The count is the app's word:
 * the server can't tell which message a locked one was copied from.
 */
export const carried = (value: unknown) => {
  const count = Math.min(Math.floor(Number(value)), 100);
  return count > 0 ? { forwarded: true, forwardCount: count } : {};
};

export const removeFile = (filePath?: string | null) => {
  if (filePath) fs.rm(path.join(CHAT_UPLOAD_DIR, path.basename(filePath)), { force: true }, () => {});
};

/** Group icons are public files, like avatars; a replaced one is removed from disk. */
export const removeIcon = (iconUrl?: string | null) => {
  if (iconUrl) fs.rm(path.join(UPLOAD_DIR, 'images', path.basename(iconUrl)), { force: true }, () => {});
};

export const iconUpload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, uuidv4()),
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype)),
}).single('image');

// Streamed to disk, never held in RAM.
export const upload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, uuidv4()),
  }),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  // "application/octet-stream" is what an encrypted file looks like; only encrypted chats take it.
  fileFilter: (_req, file, cb) => cb(null, !!FILE_TYPES[file.mimetype] || file.mimetype === 'application/octet-stream'),
}).single('file');

export const cleanupTemp: import('express').RequestHandler = (req, res, next) => {
  res.on('close', () => {
    if (req.file) fs.rm(req.file.path, { force: true }, () => {});
  });
  next();
};
