import * as messageRepo from '../repositories/messageRepository';
import { checkLength } from '../services/messageRules';

import { fail, handle } from '../http';
import { isEncrypted, encryptedNow } from '../../../utils/e2ee';
import { REACTIONS, MANY_FORWARDS } from '../constants';
import { sealedSpot, coordinates, speedOf } from '../location';
import { emitToConversation, onLocation } from '../../../realtime/socket';
import { Request, Response } from 'express';
import { AuthenticatedRequest } from '../../../middleware/authenticate';
import path from 'path';
import { CHAT_UPLOAD_DIR } from '../../../config/storage';
import { apiError } from '../../../utils/apiError';
import { removeFile } from '../middleware/uploads';
import { membership, post } from '../services/conversationService';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import { presentMessage } from '../templates/presenters';

/** A message the viewer is allowed to see: in one of their conversations and not deleted. */
async function visibleMessage(messageId: string, userId: string) {
  const m = await messageRepo.findFirstMessage(messageId, userId);
  if (!m) throw fail(404, 'Message not found');
  return m;
}

/** An encrypted chat takes only encrypted words, so an out-of-date app can't quietly send readable ones. */

/**
 * The sender's phone moving a live location, over the socket or HTTP. The new spot is pushed straight to
 * everyone in the chat, so their apps don't have to ask for it.
 */
async function moveShare(userId: string, messageId: string, body: any) {
  const where = {
    id: messageId,
    senderId: userId,
    type: 'LIVE_LOCATION' as const,
    isDeleted: false,
    liveUntil: { gt: new Date() },
    conversation: { members: { some: { userId } } },
  };
  const share = await messageRepo.findFirstMessageForMoveShare(where);
  if (!share) throw fail(410, 'Live location sharing has ended');
  // An encrypted share moves by replacing its locked words; the server never gets the spot.
  const moved = isEncrypted(share.content)
    ? { content: sealedSpot(body), speed: null }
    : { ...coordinates(body), speed: speedOf(body?.speed) };
  const at = new Date();
  const { count } = await messageRepo.updateManyMessages(where, moved, at);
  if (!count) throw fail(410, 'Live location sharing has ended');
  emitToConversation(share.conversationId, { t: 'loc', m: messageId, s: userId, ...moved, at }).catch(() => {});
}

/** An attachment, only for members of its conversation. */
export const getAttachment = async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).user!.userId;
    const m = await messageRepo.findFirstMessageForGetAttachment(req.params.messageId, userId);
    if (!m?.filePath) return void res.status(404).json({ success: false, error: 'File not found' });
    const inline = m.type === 'IMAGE' || m.type === 'GIF';
    res.sendFile(path.join(CHAT_UPLOAD_DIR, path.basename(m.filePath)), {
      headers: {
        'Content-Type': m.mimeType || 'application/octet-stream',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(m.fileName || 'file')}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=604800',
      },
    });
  } catch (e: any) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
};

/** Removes my own message, and its file, for everyone. */
export const deleteMessage = handle(async (req) => {
  const m = await messageRepo.findFirstMessageForDeleteMessage(req.params.messageId, req.user!.userId);
  if (!m) throw fail(404, 'Message not found');
  await messageRepo.updateMessage(m.id);
  await messageRepo.deleteManyMessageReactions(m.id);
  removeFile(m.filePath);
  return { deleted: true };
});

/** Changes the words of my own text message. */
export const editMessage = handle(async (req) => {
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  if (!content) throw fail(400, 'Write a message first');
  const userId = req.user!.userId;
  const target = await messageRepo.findFirstMessageForEditMessage(req.params.messageId, userId);
  checkLength(content, !!target && (await encryptedNow(target.conversation)));
  const { count } = await messageRepo.updateManyMessagesForEditMessage(req.params.messageId, userId, content);
  if (!count) throw fail(404, "That message can't be edited");
  return { edited: true };
});

/** Delete for me. */
export const hideMessage = handle(async (req) => {
  const userId = req.user!.userId;
  const m = await messageRepo.findFirstMessageForHideMessage(req.params.messageId, userId);
  if (!m) throw fail(404, 'Message not found');
  await messageRepo.upsertMessageHidden(m.id, userId);
  return { hidden: true };
});

/** Sets my reaction, or removes it when emoji is null. */
export const reactToMessage = handle(async (req) => {
  const userId = req.user!.userId;
  const m = await visibleMessage(req.params.messageId, userId);
  const emoji = req.body?.emoji == null ? null : String(req.body.emoji);
  if (emoji === null) {
    await messageRepo.deleteManyMessageReactionsForReactToMessage(m.id, userId);
  } else {
    if (!REACTIONS.includes(emoji)) throw fail(400, "That reaction isn't available");
    await messageRepo.upsertMessageReaction(m.id, userId, emoji);
  }
  return { ok: true };
});

/** Copies a message into other conversations I belong to. Each copy gets its own file. */
export const forwardMessage = handle(async (req) => {
  const userId = req.user!.userId;
  const m = await visibleMessage(req.params.messageId, userId);
  const list: unknown = req.body?.conversationIds;
  if (!Array.isArray(list) || !list.length || list.length > 10) throw fail(400, 'Choose up to 10 chats');
  const targets = await Promise.all([...new Set(list.map(String))].map((id) => membership(id, userId)));

  if (m.forwardCount >= MANY_FORWARDS && targets.length > 1) {
    throw fail(400, 'A message forwarded many times can only go to one chat at a time');
  }

  // The server can't re-lock a message for other people's keys: the app sends those again itself.
  if (isEncrypted(m.content) || (await Promise.all(targets.map(encryptedNow))).some(Boolean)) {
    throw fail(409, 'Please update the app to forward encrypted messages');
  }

  for (const target of targets) {
    let filePath: string | null = null;
    if (m.filePath) {
      filePath = `${uuidv4()}${path.extname(m.filePath)}`;
      await fs.promises.copyFile(
        path.join(CHAT_UPLOAD_DIR, path.basename(m.filePath)),
        path.join(CHAT_UPLOAD_DIR, filePath),
      );
    }
    await post(target.id, userId, {
      // Someone else's live position is only passed on as the spot it was at.
      type: m.type === 'LIVE_LOCATION' ? 'LOCATION' : m.type,
      content: m.content,
      filePath,
      fileName: m.fileName,
      mimeType: m.mimeType,
      fileSize: m.fileSize,
      width: m.width,
      height: m.height,
      latitude: m.latitude,
      longitude: m.longitude,
      forwarded: true,
      forwardCount: Math.min(m.forwardCount + 1, 100),
    });
  }
  return { forwarded: targets.length };
});

/** One message as it stands now: for a live location that has scrolled past the newest page. */
export const getMessage = handle(async (req) => {
  const userId = req.user!.userId;
  const found = await visibleMessage(req.params.messageId, userId);
  const conversation = await membership(found.conversationId, userId);
  const m = await messageRepo.getMessage(found.id);
  return {
    message: presentMessage(
      m,
      conversation.members.filter((x) => x.userId !== userId),
      userId,
    ),
  };
});

export const updateLiveLocation = handle(async (req) => {
  await moveShare(req.user!.userId, req.params.messageId, req.body);
  return { updated: true };
});

export const stopLiveLocation = handle(async (req) => {
  await messageRepo.updateManyMessagesForStopLiveLocation(req.params.messageId, req.user!.userId);
  return { stopped: true };
});

onLocation(moveShare);
