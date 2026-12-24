import fs from 'fs';
import multer from 'multer';
import { randomUUID } from 'crypto';
import { RequestHandler } from 'express';

import { SAFETY_UPLOAD_DIR } from '../../../config/storage';
import { FILE_TYPES } from '../../messages/constants';

export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_MB = 25;

const upload = multer({
  storage: multer.diskStorage({
    destination: SAFETY_UPLOAD_DIR,
    // Never the sender's file name on disk.
    filename: (_req, _file, cb) => cb(null, randomUUID()),
  }),
  limits: { fileSize: MAX_ATTACHMENT_MB * 1024 * 1024, files: MAX_ATTACHMENTS, fieldSize: 10_000, fields: 5 },
  fileFilter: (_req, file, cb) => {
    // Archives are left out: what is inside them can't be seen before opening them.
    if (FILE_TYPES[file.mimetype] && file.mimetype !== 'application/zip') return cb(null, true);
    cb(Object.assign(new Error("That type of file can't be attached"), { status: 400 }));
  },
}).array('files', MAX_ATTACHMENTS);

export const discard = (files: Express.Multer.File[]) =>
  files.forEach((file) => fs.rm(file.path, { force: true }, () => {}));

/** Takes a report's attachments, answering in plain words when they can't be taken. */
export const evidenceUpload: RequestHandler = (req, res, next) =>
  upload(req, res, (error: any) => {
    if (!error) return next();
    const message =
      error.code === 'LIMIT_FILE_SIZE'
        ? `Each file can be up to ${MAX_ATTACHMENT_MB} MB`
        : error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE'
          ? `You can attach up to ${MAX_ATTACHMENTS} files`
          : error.message;
    res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ success: false, error: message });
  });
