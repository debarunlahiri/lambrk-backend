import * as storyCleanupRepo from '../repositories/storyCleanupRepository';

import path from 'path';
import { UPLOAD_DIR } from '../../../config/storage';
import fs from 'fs';

/** Removes a story's file from disk; a file that is already gone counts as removed. */
export async function removeFile(mediaUrl: string) {
  const file = path.resolve(UPLOAD_DIR, mediaUrl.replace(/^\/uploads\//, ''));
  if (file.startsWith(UPLOAD_DIR + path.sep)) await fs.promises.rm(file, { force: true });
}

/**
 * Deletes every expired story for good: its file first, then its row (views go with it). A file that
 * can't be removed keeps its row, so the next run tries again instead of leaving it on disk unnoticed.
 */
async function purgeExpired() {
  for (;;) {
    const old = await storyCleanupRepo.listStories();
    if (!old.length) return;
    const results = await Promise.allSettled(old.map((s) => removeFile(s.mediaUrl)));
    const gone = old.filter((_, i) => results[i].status === 'fulfilled');
    results.forEach((r) => {
      if (r.status === 'rejected') console.error("[stories] couldn't delete a file", r.reason);
    });
    if (!gone.length) return;
    await storyCleanupRepo.deleteManyStories(gone);
  }
}

/** Checks every minute, so a story is gone from disk about a minute after its 24 hours are up. */
export function startStoryCleanup() {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await purgeExpired();
    } catch (e) {
      console.error('[stories] cleanup failed', e);
    } finally {
      running = false;
    }
  };
  // Also soon after starting, for whatever expired while the server was down.
  setTimeout(run, 10_000).unref();
  setInterval(run, 60_000).unref();
}
