import * as e2eeRepo from '../repositories/e2eeRepository';
import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { apiError } from '../../../utils/apiError';
import { contextOf } from '../../auth/services/emailVerificationService';
import { requireResetToken, resetMethod, sendResetCode, verifyReset } from '../services/chatKeyResetService';
import { createHash, createPublicKey } from 'crypto';

import { emitToConversation } from '../../../realtime/socket';

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

const handle = (fn: (req: AuthenticatedRequest) => Promise<unknown>) => async (req: any, res: any) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (e: any) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
};

/** Which phone and app a change came from, as the app reports it. */
const deviceOf = (body: any) => ({
  device: String(body?.device ?? '').slice(0, 100) || null,
  osVersion: String(body?.osVersion ?? '').slice(0, 40) || null,
  appVersion: String(body?.appVersion ?? '').slice(0, 40) || null,
});

/** The same number the app shows for two keys. */
function securityCode(one: string, two: string): string {
  const digest = createHash('sha256').update([one, two].sort().join('|')).digest();
  return Array.from({ length: 6 }, (_, i) => String(digest.readUIntBE(i * 3, 3) % 100_000).padStart(5, '0')).join(' ');
}

/** A real P-256 public key; anything else would stop every sender in that person's chats. */
function isChatKey(publicKey: string): boolean {
  if (!/^[A-Za-z0-9+/=]{80,200}$/.test(publicKey)) return false;
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    return key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
  } catch {
    return false;
  }
}

/** The app's PIN-locked copy, checked for shape and for a PIN that was stretched enough. */
function isBackup(backup: string): boolean {
  if (backup.length > 4000) return false;
  try {
    const { salt, iv, data, rounds } = JSON.parse(backup);
    return [salt, iv, data].every((v) => typeof v === 'string' && v) && Number.isInteger(rounds) && rounds >= 310_000;
  } catch {
    return false;
  }
}

async function recordCode(first: { id: string; key: string }, second: { id: string; key: string }) {
  const [a, b] = [first, second].sort((x, y) => (x.id < y.id ? -1 : 1));
  const data = { code: securityCode(a.key, b.key), publicKeyA: a.key, publicKeyB: b.key };
  const where = { userAId_userBId: { userAId: a.id, userBId: b.id } };
  const known = await e2eeRepo.findSecurityCode(where);
  if (known?.code === data.code) return;
  await e2eeRepo.upsertSecurityCode(where, a.id, b.id, data);
}

/** Records my code with everyone I share a chat with who has a key. */
async function recordCodesFor(userId: string, publicKey: string) {
  const others = await e2eeRepo.listChatKeies(userId);
  for (const other of others) {
    await recordCode({ id: userId, key: publicKey }, { id: other.userId, key: other.publicKey });
  }
}

async function membersWithKeys(conversationId: string, userId: string) {
  const conversation = await e2eeRepo.findFirstConversation(conversationId, userId);
  if (!conversation) throw fail(404, 'Conversation not found');
  return conversation;
}

const present = (conversation: Awaited<ReturnType<typeof membersWithKeys>>) => ({
  // In force only once everyone has a key; "wanted" is what the switch is set to.
  encrypted: conversation.encrypted && conversation.members.every((m) => m.user.chatKey),
  wanted: conversation.encrypted,
  members: conversation.members.map((m) => ({
    userId: m.userId,
    name: m.user.displayName || m.user.username,
    publicKey: m.user.chatKey?.publicKey ?? null,
  })),
});

/**
 * When members' security codes changed while the reader and that member were both in the chat: shown between
 * the messages, as a notice that isn't a message itself.
 */
async function keyChanges(conversation: Awaited<ReturnType<typeof membersWithKeys>>, userId: string) {
  const me = conversation.members.find((m) => m.userId === userId)!;
  const since = me.clearedAt && me.clearedAt > me.joinedAt ? me.clearedAt : me.joinedAt;
  const members = new Map(conversation.members.map((m) => [m.userId, m]));
  const events = await e2eeRepo.listKeyReplacements([...members.keys()], since);
  return events
    .filter((e) => e.createdAt >= members.get(e.userId)!.joinedAt)
    .map((e) => ({ id: e.id, userId: e.userId, at: e.createdAt }));
}

export const getMyKeys = handle(async (req) => {
  const key = await e2eeRepo.findChatKey(req.user!.userId);
  return { publicKey: key?.publicKey ?? null, backup: key?.backup ?? null };
});

export const getKeyReset = handle(async (req) => resetMethod(req.user!.userId));

export const sendKeyResetCode = handle(async (req) => sendResetCode(req.user!.userId, contextOf(req)));

export const verifyKeyReset = handle(async (req) => verifyReset(req.user!.userId, req.body, contextOf(req)));

/** Sets or replaces my key. A null backup removes the copy kept here. */
export const saveMyKeys = handle(async (req) => {
  const publicKey = String(req.body?.publicKey ?? '');
  const backup = req.body?.backup == null ? null : String(req.body.backup);
  if (!isChatKey(publicKey)) throw fail(400, 'That key is not valid');
  if (backup && !isBackup(backup)) throw fail(400, 'That backup is not valid');
  const userId = req.user!.userId;
  const device = deviceOf(req.body);
  const before = await e2eeRepo.findChatKeyForSaveMyKeys(userId);
  const changed = before?.publicKey !== publicKey;
  // Only replacing a key needs confirming: the first key, and a new PIN for the same key, don't.
  if (before && changed) requireResetToken(userId, before.publicKey, req.body?.resetToken);
  const events: string[] = [];
  if (changed) events.push(before ? 'KEY_REPLACED' : 'KEY_CREATED');
  if (backup && backup !== before?.backup) events.push('BACKUP_SAVED');
  if (!backup && before?.backup) events.push('BACKUP_REMOVED');
  // The key and the record of it are saved together.
  await e2eeRepo.transactionForSaveMyKeys(
    userId,
    publicKey,
    backup,
    device,
    events,
    changed,
    before?.publicKey,
    req.ip,
  );
  if (changed) await recordCodesFor(userId, publicKey);
  return {};
});

export const getConversationKeys = handle(async (req) => {
  const userId = req.user!.userId;
  const conversation = await membersWithKeys(req.params.id, userId);
  const mine = conversation.members.find((m) => m.userId === userId)?.user.chatKey?.publicKey;
  if (mine) {
    for (const m of conversation.members) {
      const theirs = m.user.chatKey?.publicKey;
      if (m.userId !== userId && theirs) await recordCode({ id: userId, key: mine }, { id: m.userId, key: theirs });
    }
  }
  return { ...present(conversation), keyChanges: await keyChanges(conversation, userId) };
});

/** Turns encryption on or off for a chat. On needs every member to have a key. */
export const saveConversationKeys = handle(async (req) => {
  const userId = req.user!.userId;
  const enabled = req.body?.enabled === true;
  const conversation = await membersWithKeys(req.params.id, userId);
  const me = conversation.members.find((m) => m.userId === userId)!;
  // Turning protection off affects everyone, so in a group it is an admin's call.
  if (!enabled && conversation.isGroup && !me.isAdmin) throw fail(403, 'Only a group admin can turn encryption off');
  if (enabled) {
    const missing = conversation.members
      .filter((m) => !m.user.chatKey)
      .map((m) => m.user.displayName || m.user.username);
    if (missing.length) {
      throw fail(409, `Waiting for ${missing.slice(0, 3).join(', ')} to set up encryption in the app`);
    }
  }
  await e2eeRepo.transactionForSaveConversationKeys(conversation.id, enabled, userId, req.ip, deviceOf(req.body));
  emitToConversation(conversation.id, { t: 'chat' }).catch(() => {});
  return present(await membersWithKeys(conversation.id, userId));
});
