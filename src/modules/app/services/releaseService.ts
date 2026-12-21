import * as releaseRepo from '../repositories/releaseRepository';
import path from 'path';
import { readFileSync } from 'fs';

import { getMessaging } from 'firebase-admin/messaging';
import { getFirebaseAdmin } from '../../auth/config/firebase';

/**
 * The newest Android release, from app-release.json at the repo root. To announce an update, upload the APK,
 * then raise versionCode there to match the app's and push. Raise minVersionCode to force older apps to update.
 */

const FILE = path.resolve(__dirname, '../../../../app-release.json');

/** Every install of the app subscribes to this. */
const TOPIC = 'app-updates';

interface Release {
  versionCode: number;
  versionName: string;
  minVersionCode: number;
  url: string;
  notes: string;
  notify?: boolean;
}

/** Null, and nobody is told to update, if the file is missing or wrong. */
export function release(): Release | null {
  try {
    const r = JSON.parse(readFileSync(FILE, 'utf8'));
    if (!Number.isInteger(r.versionCode) || !String(r.url).startsWith('https://'))
      throw new Error('needs a whole versionCode and an https url');
    return {
      versionCode: r.versionCode,
      versionName: String(r.versionName ?? r.versionCode),
      minVersionCode: Number.isInteger(r.minVersionCode) ? r.minVersionCode : 0,
      url: r.url,
      notes: String(r.notes ?? ''),
      notify: r.notify === true,
    };
  } catch (e: any) {
    console.error('app-release.json:', e?.message || e);
    return null;
  }
}

/**
 * Pushes "look for an update" once for each new versionCode. The push carries no version: each app asks its own
 * server and shows nothing unless that says there is a newer one, so a development server can't mislead anyone.
 */
export async function announceRelease(): Promise<void> {
  const r = release();
  if (!r?.notify) return;
  const name = `release-push-${r.versionCode}`;
  if (await releaseRepo.findDataMigration(name)) return;
  await getMessaging(getFirebaseAdmin()).send({
    topic: TOPIC,
    data: { type: 'app_update' },
    android: { priority: 'high' },
  });
  // Recorded only once it is sent, so a failure is tried again at the next start.
  await releaseRepo.createDataMigration(name);
  console.log(`Told apps about version ${r.versionName} (${r.versionCode})`);
}
