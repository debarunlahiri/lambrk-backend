import fs from 'fs';
import path from 'path';

import { ADMIN_UPLOAD_DIR, CHAT_UPLOAD_DIR, TMP_DIR, UPLOAD_DIR } from '../../../config/storage';
import * as adminRepo from '../repositories/adminRepository';
import { dayRange, numberRange, text, ticked } from '../listQuery';

export interface ServerFile {
  /** Folder and path inside it, so no two files share one. */
  id: string;
  folder: 'media' | 'chat' | 'admin';
  name: string;
  mimeType: string;
  size: number;
  modifiedAt: Date;
  description: string | null;
  /** Public media only: where anyone can already open it. */
  url: string | null;
  /** Admin uploads only: the record used to download or delete it. */
  adminFileId: string | null;
}

const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf',
};

const typeOf = (name: string) => TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream';

/** Every stored file under [root], as paths relative to it. Links, hidden files and half-received uploads are skipped. */
async function walk(root: string, inside = ''): Promise<{ relative: string; size: number; modifiedAt: Date }[]> {
  const entries = await fs.promises.readdir(path.join(root, inside), { withFileTypes: true }).catch(() => []);
  const found = await Promise.all(
    entries.map(async (entry) => {
      const relative = inside ? `${inside}/${entry.name}` : entry.name;
      const full = path.join(root, relative);
      if (entry.name.startsWith('.') || full === TMP_DIR) return [];
      if (entry.isDirectory()) return walk(root, relative);
      if (!entry.isFile()) return [];
      // A file can be removed between listing and reading it.
      const stat = await fs.promises.stat(full).catch(() => null);
      return stat ? [{ relative, size: stat.size, modifiedAt: stat.mtime }] : [];
    }),
  );
  return found.flat();
}

async function allFiles(): Promise<ServerFile[]> {
  const [media, chat, admin, records] = await Promise.all([
    walk(UPLOAD_DIR),
    walk(CHAT_UPLOAD_DIR),
    walk(ADMIN_UPLOAD_DIR),
    adminRepo.listAdminFileRecords(),
  ]);
  const known = new Map(records.map((r) => [r.storedName, r]));
  const plain = (folder: ServerFile['folder'], f: { relative: string; size: number; modifiedAt: Date }) => ({
    id: `${folder}/${f.relative}`,
    folder,
    name: f.relative,
    mimeType: typeOf(f.relative),
    size: f.size,
    modifiedAt: f.modifiedAt,
    description: null,
    url: null,
    adminFileId: null,
  });
  return [
    ...media.map((f) => ({
      ...plain('media', f),
      url: `/uploads/${f.relative.split('/').map(encodeURIComponent).join('/')}`,
    })),
    ...chat.map((f) => plain('chat', f)),
    ...admin.map((f) => {
      const record = known.get(f.relative);
      return record
        ? {
            ...plain('admin', f),
            name: record.originalName,
            mimeType: record.mimeType,
            description: record.description,
            adminFileId: record.id,
          }
        : plain('admin', f);
    }),
  ];
}

const has = (value: string | null, part: string) => !!value && value.toLowerCase().includes(part.toLowerCase());

const COLUMNS: Record<string, (f: ServerFile) => string | number> = {
  name: (f) => f.name.toLowerCase(),
  folder: (f) => f.folder,
  type: (f) => f.mimeType,
  size: (f) => f.size,
  date: (f) => f.modifiedAt.getTime(),
};

/** One page of what is stored on the server, filtered and sorted as the table asks. Sizes are asked for in KB. */
export async function listServerFiles(query: Record<string, unknown>, limit: number, offset: number) {
  const folders = ticked(query.folder);
  const search = [text(query.q), text(query.name)].filter(Boolean);
  const type = text(query.type);
  const size = numberRange(query, 'size', 1000) as { gte?: number; lte?: number } | undefined;
  const day = dayRange(query, 'date') as { gte?: Date; lt?: Date } | undefined;
  const matching = (await allFiles()).filter(
    (f) =>
      (!folders || folders.includes(f.folder)) &&
      search.every((s) => has(f.name, s) || has(f.description, s)) &&
      (!type || has(f.mimeType, type)) &&
      (size?.gte === undefined || f.size >= size.gte) &&
      (size?.lte === undefined || f.size <= size.lte) &&
      (!day?.gte || f.modifiedAt >= day.gte) &&
      (!day?.lt || f.modifiedAt < day.lt),
  );
  const sort = String(query.sort);
  const column = Object.prototype.hasOwnProperty.call(COLUMNS, sort) ? COLUMNS[sort] : COLUMNS.date;
  const direction = query.dir === 'asc' ? 1 : -1;
  matching.sort((a, b) => {
    const x = column(a);
    const y = column(b);
    return x === y ? a.id.localeCompare(b.id) : (x < y ? -1 : 1) * direction;
  });
  return {
    files: matching.slice(offset, offset + limit),
    total: matching.length,
    totalSize: matching.reduce((sum, f) => sum + f.size, 0),
  };
}
