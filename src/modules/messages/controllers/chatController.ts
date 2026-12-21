import { groupText } from '../templates/groupText';
import * as chatRepo from '../repositories/chatRepository';
import { handle, fail } from '../http';
import { present, delivered, presentMessage, presentMember, isAdmin } from '../templates/presenters';
import { membership, post, settleCreatorVote, group, joinedCommunity } from '../services/conversationService';

import { typingIn, setTyping } from '../services/typingService';
import { encryptedNow, isEncrypted } from '../../../utils/e2ee';
import { aiUsage, chargeAiReply, aiFeatureOn } from '../../ai/services/replyQuotaService';
import { suggestReplies } from '../../ai/services/suggestedReplyService';
import { catchUp } from '../../ai/services/summaryService';
import { isBlocked } from '../../../utils/privacy';
import { checkLength } from '../services/messageRules';
import { carried, removeFile, removeIcon } from '../middleware/uploads';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import { CHAT_UPLOAD_DIR } from '../../../config/storage';
import fs from 'fs';
import { FILE_TYPES, LIVE_MINUTES, MUTE_HOURS } from '../constants';
import sharp from 'sharp';
import { sealedSpot, coordinates } from '../location';
import { screenChatReport } from '../../ai/services/moderationService';
import { CHILD_SAFETY, fileChildSafetyReport } from '../../safety/services/reportService';
import { notify } from '../../notifications/services/notifyService';

/** Replies already worked out, by the message they answer: opening the same chat again must not ask the AI again. */
const replyCache = new Map<string, string[]>();

/** How far back from now the chat counts as "the current conversation". */
/** Past this many messages inside that stretch, no suggestions are offered. */
const MAX_CHAT_MESSAGES = Number(process.env.MAX_CHAT_MESSAGES) || 200;

const CHAT_CONTEXT_MINUTES = Number(process.env.CHAT_CONTEXT_MINUTES) || 30;

export const getConversation = handle(async (req) => {
  const userId = req.user!.userId;
  return {
    conversation: await present(await membership(req.params.id, userId), userId),
  };
});

/** Newest first; pass nextCursor back for older messages. */
export const listMessages = handle(async (req) => {
  const userId = req.user!.userId;
  const conversation = await membership(req.params.id, userId);
  await delivered(userId);
  const mine = conversation.members.find((m) => m.userId === userId)!;
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || '30'), 10) || 30, 1), 50);
  const cursor = req.query.cursor ? String(req.query.cursor) : undefined;

  const rows = await chatRepo.listMessages(conversation.id, userId, mine.clearedAt, limit, cursor);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const others = conversation.members.filter((m) => m.userId !== userId);

  return {
    messages: page.map((m) => presentMessage(m, others, userId)),
    nextCursor: hasMore ? page[page.length - 1].id : null,
    hasMore,
    typing: typingIn(conversation.id, userId),
    // Keeps "online" current in an open chat.
    members: conversation.members.map((m) => presentMember(conversation, m)),
  };
});

export const updateTyping = handle(async (req) => {
  const userId = req.user!.userId;
  const member = await chatRepo.findConversationMember(req.params.id, userId);
  if (!member) throw fail(404, 'Conversation not found');
  setTyping(req.params.id, userId, req.body?.typing === false ? null : member.user.username);
  return { ok: true };
});

/**
 * Tap-to-send replies for the newest message of a one-to-one chat, written from this chat's last few messages only.
 * Empty unless the newest message is words from the other person; never for groups.
 */
export const getReplySuggestions = handle(async (req) => {
  const userId = req.user!.userId;
  const member = await chatRepo.findConversationMemberForGetReplySuggestions(req.params.id, userId);
  if (!member) throw fail(404, 'Conversation not found');
  if (await encryptedNow(member.conversation)) return { messageId: null, replies: [] };
  if (member.conversation.isGroup) return { messageId: null, replies: [] };
  // The current conversation: the last CHAT_CONTEXT_MINUTES, counted back from now.
  const since = new Date(Date.now() - CHAT_CONTEXT_MINUTES * 60_000);
  // A conversation that has run past MAX_CHAT_MESSAGES in that stretch is in full flow: no suggestions.
  const inWindow = await chatRepo.countMessages(req.params.id, since);
  if (inWindow > MAX_CHAT_MESSAGES) return { messageId: null, replies: [] };
  const recent = await chatRepo.listMessagesForGetReplySuggestions(req.params.id, since);
  const latest = recent[0];
  // Nothing said in that stretch (the newest message is older): the chat has gone quiet, so no suggestions.
  if (!latest) return { messageId: null, replies: [] };
  if (latest.senderId === userId || latest.type !== 'TEXT' || !latest.content.trim()) {
    return { messageId: latest.id, replies: [] };
  }
  // Turned off in Settings: nothing is offered in the chat.
  const usage = await aiUsage(userId);
  if (!usage.enabled) return { messageId: latest.id, replies: [] };
  const cached = replyCache.get(latest.id);
  if (cached) return { messageId: latest.id, replies: cached };
  // Out of AI replies for the month: the app shows its basic ones.
  if (usage.used >= usage.limit) return { messageId: latest.id, replies: [], basic: true };
  const earlier = recent
    .slice(1)
    .reverse()
    .map(
      (m) => `${m.senderId === userId ? 'Me' : 'Them'}: ${m.type === 'TEXT' ? m.content : `[${m.type.toLowerCase()}]`}`,
    );
  const replies = await suggestReplies(latest.content, earlier);
  if (replies.length) {
    chargeAiReply(userId).catch(() => {});
    if (replyCache.size > 500) replyCache.delete(replyCache.keys().next().value as string);
    replyCache.set(latest.id, replies);
  }
  return { messageId: latest.id, replies };
});

/**
 * "What did I miss?": one line about the last [count] messages from other people (the app passes the unread count it
 * had when the chat was opened). Nothing is returned for fewer than 8.
 */
export const getCatchUp = handle(async (req) => {
  if (!(await aiFeatureOn(req.user!.userId, 'catchup'))) return { count: 0, summary: null };
  if (await encryptedNow(await membership(req.params.id, req.user!.userId))) return { count: 0, summary: null };
  return catchUp(req.params.id, req.user!.userId, Number(req.query.count) || 0);
});

/** Recent photos, GIFs, videos and documents, for the chat's details. */
export const listMedia = handle(async (req) => {
  const userId = req.user!.userId;
  const conversation = await membership(req.params.id, userId);
  const mine = conversation.members.find((m) => m.userId === userId)!;
  const rows = await chatRepo.listMessagesForListMedia(conversation.id, userId, mine.clearedAt);
  return { messages: rows.map((m) => presentMessage(m, [], userId)) };
});

export const sendMessage = handle(async (req) => {
  const userId = req.user!.userId;
  const conversation = await membership(req.params.id, userId);
  // A chat that already exists is closed by a block; groups carry on.
  const other = conversation.isGroup ? null : conversation.members.find((m) => m.userId !== userId);
  if (other && (await isBlocked(userId, other.userId))) throw fail(403, "You can't message this account");
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  if (!content) throw fail(400, 'Write a message first');
  checkLength(content, await encryptedNow(conversation));
  let replyToId: string | undefined;
  if (req.body?.replyTo) {
    const target = await chatRepo.findFirstMessage(req.body.replyTo, conversation.id);
    if (!target) throw fail(400, "That message isn't here any more");
    replyToId = target.id;
  }
  return post(conversation.id, userId, { content, replyToId, ...carried(req.body?.forwardCount) });
});

/** One photo, GIF, video or document per message, in the "file" field, with an optional caption in "content". */
export const sendAttachment = handle(async (req) => {
  const userId = req.user!.userId;
  const conversation = await membership(req.params.id, userId);
  const file = req.file;
  if (!file) throw fail(400, "That type of file can't be sent");

  if (await encryptedNow(conversation)) {
    const content = String(req.body?.content ?? '');
    if (file.mimetype !== 'application/octet-stream' || !isEncrypted(content)) {
      throw fail(409, 'This chat is encrypted. Please update the app to send files here');
    }
    checkLength(content, true);
    // Stored as it came: its real name and type are inside the encrypted body.
    const filePath = `${uuidv4()}.bin`;
    const dest = path.join(CHAT_UPLOAD_DIR, filePath);
    await fs.promises.rename(file.path, dest).catch(() => fs.promises.copyFile(file.path, dest));
    try {
      return await post(conversation.id, userId, {
        ...carried(req.body?.forwardCount),
        type: 'FILE',
        content,
        filePath,
        mimeType: 'application/octet-stream',
        fileName: 'encrypted',
        fileSize: file.size,
      });
    } catch (e) {
      removeFile(filePath);
      throw e;
    }
  }
  if (!FILE_TYPES[file.mimetype]) throw fail(400, "That type of file can't be sent");
  const caption = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  if (caption) checkLength(caption, false);

  // Multer reads names as latin1.
  const original = Buffer.from(file.originalname, 'latin1')
    .toString('utf8')
    .replace(/[\\/\0]/g, '_')
    .slice(-200);
  let mimeType = file.mimetype;
  let ext = FILE_TYPES[mimeType];
  let type = mimeType.startsWith('video/') ? 'VIDEO' : 'FILE';
  let width: number | undefined;
  let height: number | undefined;
  let photo: Buffer | undefined;

  if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mimeType)) {
    try {
      if (mimeType === 'image/gif') {
        type = 'GIF';
        const info = await sharp(file.path).metadata();
        width = info.width;
        height = info.height;
      } else {
        type = 'IMAGE';
        // Re-encoding also drops EXIF data, including where the photo was taken.
        const { data, info } = await sharp(file.path)
          .rotate()
          .resize({
            width: 2048,
            height: 2048,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .jpeg({ quality: 85 })
          .toBuffer({ resolveWithObject: true });
        photo = data;
        width = info.width;
        height = info.height;
        mimeType = 'image/jpeg';
        ext = 'jpg';
      }
    } catch {
      throw fail(400, "Couldn't read that image");
    }
  }

  const filePath = `${uuidv4()}.${ext}`;
  const dest = path.join(CHAT_UPLOAD_DIR, filePath);
  if (photo) await fs.promises.writeFile(dest, photo);
  else await fs.promises.rename(file.path, dest).catch(() => fs.promises.copyFile(file.path, dest)); // other filesystem

  try {
    return await post(conversation.id, userId, {
      ...carried(req.body?.forwardCount),
      type,
      content: caption,
      filePath,
      mimeType,
      width,
      height,
      fileName: original || `file.${ext}`,
      fileSize: photo?.length ?? file.size,
    });
  } catch (e) {
    removeFile(filePath);
    throw e;
  }
});

/** A place; with liveMinutes it keeps moving with the sender until that time is up. */
export const sendLocation = handle(async (req) => {
  const userId = req.user!.userId;
  const conversation = await membership(req.params.id, userId);
  const spot = (await encryptedNow(conversation)) ? { content: sealedSpot(req.body) } : coordinates(req.body);
  const minutes = req.body?.liveMinutes == null ? null : Number(req.body.liveMinutes);
  if (minutes !== null && !LIVE_MINUTES.includes(minutes)) throw fail(400, 'Choose how long to share for');
  const now = new Date();
  if (minutes !== null) {
    // One live share per person per chat.
    await chatRepo.updateManyMessages(conversation.id, userId, now);
  }
  return post(conversation.id, userId, {
    ...spot,
    type: minutes === null ? 'LOCATION' : 'LIVE_LOCATION',
    liveUntil: minutes === null ? null : new Date(now.getTime() + minutes * 60_000),
    locationUpdatedAt: now,
    ...carried(req.body?.forwardCount),
  });
});

export const markRead = handle(async (req) => {
  const { count } = await chatRepo.updateManyConversationMembers(req.params.id, req.user!.userId);
  if (!count) throw fail(404, 'Conversation not found');
  return { read: true };
});

export const muteConversation = handle(async (req) => {
  const muted = req.body?.muted === true;
  // No length means until it is turned back on.
  const hours = req.body?.hours == null ? null : Number(req.body.hours);
  if (hours !== null && !MUTE_HOURS.includes(hours)) throw fail(400, 'Choose how long to mute for');
  const mutedUntil = muted && hours !== null ? new Date(Date.now() + hours * 3_600_000) : null;
  const { count } = await chatRepo.updateManyConversationMembersForMuteConversation(
    req.params.id,
    req.user!.userId,
    muted,
    mutedUntil,
  );
  if (!count) throw fail(404, 'Conversation not found');
  return { muted };
});

/** Flags a group or a one-to-one chat for review. Reporting it again replaces the reason. */
export const reportConversation = handle(async (req) => {
  const userId = req.user!.userId;
  const reason = String(req.body?.reason ?? '')
    .trim()
    .slice(0, 200);
  if (!reason) throw fail(400, "Say what's wrong");
  const conversation = await membership(req.params.id, userId);
  const reportedUserId = conversation.isGroup
    ? null
    : (conversation.members.find((m) => m.userId !== userId)?.userId ?? null);
  const key = { conversationId: conversation.id, reporterId: userId };
  const filed = await chatRepo.upsertConversationReport(key, reportedUserId, reason);
  const evidence = typeof req.body?.evidence === 'string' ? req.body.evidence.slice(0, 8000) : null;
  screenChatReport(filed.id, conversation.id, reportedUserId, reason, conversation.encrypted ? evidence : null).catch(
    () => {},
  );
  if (conversation.isGroup && req.body?.block === true) {
    const block = { conversationId: conversation.id, userId };
    await chatRepo.upsertGroupBlock(block);
  }
  if (CHILD_SAFETY.test(reason)) {
    await fileChildSafetyReport({
      reporterId: userId,
      targetType: 'chat',
      targetId: conversation.id,
      reportedUserId,
      details: reason,
      evidence: typeof req.body?.evidence === 'string' ? req.body.evidence : null,
    });
  }
  return { reported: true };
});

/** Clears the history for me only. */
export const clearConversation = handle(async (req) => {
  const now = new Date();
  const { count } = await chatRepo.updateManyConversationMembersForClearConversation(
    req.params.id,
    req.user!.userId,
    now,
  );
  if (!count) throw fail(404, 'Conversation not found');
  return { cleared: true };
});

/** Leaves a group. The last person out removes it, files included. */
export const leaveGroup = handle(async (req) => {
  const conversation = await membership(req.params.id, req.user!.userId);
  if (!conversation.isGroup) throw fail(400, 'Only groups can be left');
  await chatRepo.deleteManyConversationMembers(conversation.id, req.user!.userId);
  await chatRepo.deleteManyCreatorRemovalVotes(conversation.id, req.user!.userId, conversation.createdById);
  if (conversation.members.length <= 1) {
    const files = await chatRepo.listMessagesForLeaveGroup(conversation.id);
    await chatRepo.deleteConversation(conversation.id);
    files.forEach((f) => removeFile(f.filePath));
    removeIcon(conversation.iconUrl);
  } else {
    // A group always has an admin: the longest-standing member takes over.
    const rest = conversation.members.filter((m) => m.userId !== req.user!.userId);
    if (!rest.some((m) => isAdmin(conversation, m))) {
      await chatRepo.updateConversationMember(rest);
      notify({
        type: 'group_admin',
        actorId: req.user!.userId,
        recipientId: rest[0].userId,
        conversationId: conversation.id,
        sentence: groupText.leftSoYouAreAdmin(conversation.title),
      });
    }
    await settleCreatorVote(conversation.id, req.user!.userId);
  }
  return { left: true };
});

/** Lists a group in a community, or takes it off with no communityId. Only group admins can. */
export const setGroupCommunity = handle(async (req) => {
  const userId = req.user!.userId;
  const conversation = await group(req.params.id, userId);
  const me = conversation.members.find((m) => m.userId === userId)!;
  if (!isAdmin(conversation, me)) throw fail(403, "Only an admin can change the group's community");
  const communityId = req.body?.communityId ? String(req.body.communityId) : null;
  if (communityId) {
    // Without a name it would be listed by its members' names.
    if (!conversation.title) throw fail(400, 'Give the group a name first');
    if (!(await joinedCommunity(communityId, userId)).runsIt)
      throw fail(403, "Only the community's admin can add groups to it");
  }
  await chatRepo.updateConversation(conversation.id, communityId);
  if (communityId !== conversation.communityId) await chatRepo.deleteManyGroupJoinRequests(conversation.id);
  return {
    conversation: await present(await membership(conversation.id, userId), userId),
  };
});

/** Asks to join a group listed in a community the user belongs to. An admin of the group answers. */
export const joinGroup = handle(async (req) => {
  const userId = req.user!.userId;
  const found = await chatRepo.findConversation(req.params.id);
  // An unlisted group answers like a missing one.
  if (!found?.isGroup || !found.communityId) throw fail(404, 'Conversation not found');
  await joinedCommunity(found.communityId, userId);
  // Asking to come back takes back an earlier block.
  await chatRepo.deleteManyGroupBlocks(found.id, userId);
  if (found.members.some((m) => m.userId === userId)) return { requested: false };
  const key = { conversationId: found.id, userId };
  const earlier = await chatRepo.findGroupJoinRequest(key);
  if (!earlier) {
    await chatRepo.createGroupJoinRequest(key);
    found.members
      .filter((m) => isAdmin(found, m))
      .forEach((m) =>
        notify({
          type: 'group_join_request',
          actorId: userId,
          recipientId: m.userId,
          conversationId: found.id,
          sentence: groupText.askedToJoin(found.title),
        }),
      );
  }
  return { requested: true };
});

/** Takes back the user's own request. */
export const cancelJoinRequest = handle(async (req) => {
  await chatRepo.deleteManyGroupJoinRequestsForCancelJoinRequest(req.params.id, req.user!.userId);
  return { requested: false };
});
