import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '../..'); // src|dist/config -> repo root

/** Public media (served at /uploads): <repo root>/uploads unless UPLOAD_DIR is set (e.g. a mounted disk). */
export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(ROOT, 'uploads'));
/** Half-received uploads land here (on disk, not in RAM) and are moved or deleted once handled. */
export const TMP_DIR = path.join(UPLOAD_DIR, 'tmp');
/** Admin files are private: never inside UPLOAD_DIR, which is served publicly. */
export const ADMIN_UPLOAD_DIR = path.resolve(process.env.ADMIN_UPLOAD_DIR || path.join(ROOT, 'admin-uploads'));
/** Chat attachments are private too: served only to the conversation's members. */
export const CHAT_UPLOAD_DIR = path.resolve(process.env.CHAT_UPLOAD_DIR || path.join(ROOT, 'chat-uploads'));

/** Files sent with child safety reports: private, and opened only by an admin who asks for one. */
export const SAFETY_UPLOAD_DIR = path.resolve(process.env.SAFETY_UPLOAD_DIR || path.join(ROOT, 'safety-uploads'));

for (const dir of ['images', 'thumbnails', 'videos', 'tmp'])
  fs.mkdirSync(path.join(UPLOAD_DIR, dir), { recursive: true });
fs.mkdirSync(ADMIN_UPLOAD_DIR, { recursive: true });
fs.mkdirSync(CHAT_UPLOAD_DIR, { recursive: true });
fs.mkdirSync(SAFETY_UPLOAD_DIR, { recursive: true });

// Leftovers from a crashed upload.
for (const f of fs.readdirSync(TMP_DIR)) fs.rm(path.join(TMP_DIR, f), { force: true }, () => {});

export type UploadKind = 'images' | 'thumbnails' | 'videos';

/** Writes a buffer and returns its public path (relative, resolved by clients against the API host). */
export async function saveUpload(sub: UploadKind, fileName: string, data: Buffer): Promise<string> {
  await fs.promises.writeFile(path.join(UPLOAD_DIR, sub, fileName), data);
  return `/uploads/${sub}/${fileName}`;
}

/** Moves a temp file into place without reading it into memory. */
export async function moveUpload(sub: UploadKind, fileName: string, fromPath: string): Promise<string> {
  const dest = path.join(UPLOAD_DIR, sub, fileName);
  try {
    await fs.promises.rename(fromPath, dest);
  } catch {
    await fs.promises.copyFile(fromPath, dest); // different filesystem
    await fs.promises.rm(fromPath, { force: true });
  }
  return `/uploads/${sub}/${fileName}`;
}
