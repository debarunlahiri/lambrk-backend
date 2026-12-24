import { randomUUID } from 'crypto';

import { getMessaging } from 'firebase-admin/messaging';
import { getFirebaseAdmin } from '../../auth/config/firebase';

/** Every install of the app subscribes to this. */
const TOPIC = 'app-updates';

const TYPES = ['maintenance', 'announcement'];
const MAX_TITLE = 100;
/** A push may carry 4 KB in all; the rest is left for the title and the field names. */
const MAX_BODY_BYTES = 3500;

const fail = (message: string) => Object.assign(new Error(message), { status: 400 });

/**
 * Pushes service news, such as planned maintenance, to every install, signed in or not. Sending again with the
 * returned announcementId replaces the earlier notification instead of adding another.
 */
export async function sendAnnouncement(input: any): Promise<{ announcementId: string }> {
  const type = String(input?.type ?? 'announcement');
  const title = String(input?.title ?? '').trim();
  const body = String(input?.body ?? '').trim();
  const announcementId = String(input?.announcementId ?? '').trim() || randomUUID();
  if (!TYPES.includes(type)) throw fail(`type must be one of: ${TYPES.join(', ')}`);
  if (!title || title.length > MAX_TITLE) throw fail(`A title of up to ${MAX_TITLE} characters is required`);
  if (!body || Buffer.byteLength(body) > MAX_BODY_BYTES) throw fail('A shorter, non-empty body is required');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(announcementId)) throw fail('That announcementId is not valid');
  await getMessaging(getFirebaseAdmin()).send({
    topic: TOPIC,
    data: { type, title, body, announcementId },
    android: { priority: 'high' },
  });
  return { announcementId };
}
