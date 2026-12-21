import { groupText } from '../templates/groupText';
import * as groupRepo from '../repositories/groupRepository';
import { handle, fail } from '../http';
import {
  adminGroup,
  membership,
  group,
  findPeople,
  requireConnected,
  settleCreatorVote,
  tellGroup,
} from '../services/conversationService';

import { withPresence } from '../../../utils/presence';
import { MAX_MEMBERS } from '../constants';
import { notify } from '../../notifications/services/notifyService';
import { present, isAdmin, creatorVote } from '../templates/presenters';
import sharp from 'sharp';
import { saveUpload } from '../../../config/storage';
import { v4 as uuidv4 } from 'uuid';
import { removeIcon } from '../middleware/uploads';

/** Who is waiting to be let in, longest first. */
export const listJoinRequests = handle(async (req) => {
  const conversation = await adminGroup(req.params.id, req.user!.userId);
  const rows = await groupRepo.listGroupJoinRequests(conversation.id);
  return { users: rows.map((r) => withPresence(r.user)) };
});

/** Lets someone who asked in, or turns them down. */
export const answerJoinRequest = handle(async (req) => {
  const adminId = req.user!.userId;
  const conversation = await adminGroup(req.params.id, adminId);
  if (typeof req.body?.approve !== 'boolean') throw fail(400, 'Say whether to let them in');
  const key = { conversationId: conversation.id, userId: req.params.userId };
  const asked = await groupRepo.findGroupJoinRequest(key);
  // Already answered by another admin, or taken back: nothing left to do.
  if (asked) {
    const already = conversation.members.some((m) => m.userId === key.userId);
    if (req.body.approve && !already) {
      if (conversation.members.length >= MAX_MEMBERS) throw fail(400, 'This group is full');
      await groupRepo.createManyConversationMembers(key);
      notify({
        type: 'group_join_approved',
        actorId: adminId,
        recipientId: key.userId,
        conversationId: conversation.id,
        sentence: groupText.letIn(conversation.title),
      });
    }
    await groupRepo.deleteManyGroupJoinRequests(key);
  }
  return {
    conversation: await present(await membership(conversation.id, adminId), adminId),
  };
});

/** Adds people to a group. Only admins can. */
export const addMembers = handle(async (req) => {
  const userId = req.user!.userId;
  const list: unknown = req.body?.usernames;
  if (!Array.isArray(list)) throw fail(400, 'Choose people to add');
  const conversation = await group(req.params.id, userId);
  const me = conversation.members.find((m) => m.userId === userId)!;
  if (!isAdmin(conversation, me)) throw fail(403, 'Only an admin can add members');

  const usernames = [...new Set(list.map((u) => String(u).trim()).filter(Boolean))];
  if (!usernames.length) throw fail(400, 'Choose people to add');
  if (usernames.length >= MAX_MEMBERS) throw fail(400, `A group can have up to ${MAX_MEMBERS} people`);
  const inGroup = new Set(conversation.members.map((m) => m.userId));
  const ids = (await findPeople(usernames)).map((p) => p.id).filter((id) => !inGroup.has(id));
  const refused = new Set((await groupRepo.listGroupBlocks(conversation.id, ids)).map((b) => b.userId));
  if (refused.size && refused.size === ids.length) throw fail(403, "They can't be added to this group");
  const wanted = ids.filter((id) => !refused.has(id));
  if (conversation.members.length + wanted.length > MAX_MEMBERS)
    throw fail(400, `A group can have up to ${MAX_MEMBERS} people`);

  if (wanted.length) {
    await requireConnected(userId, wanted);
    // What was said before they joined stays out of their history.
    const now = new Date();
    await groupRepo.createManyConversationMembersForAddMembers(wanted, conversation.id, now);
    await groupRepo.deleteManyGroupJoinRequestsForAddMembers(conversation.id, wanted);
    wanted.forEach((id) =>
      notify({
        type: 'group_added',
        actorId: userId,
        recipientId: id,
        conversationId: conversation.id,
      }),
    );
  }
  return {
    conversation: await present(await membership(conversation.id, userId), userId),
  };
});

/** Takes someone out of a group. Only admins can, and never the creator: that takes a vote. */
export const removeMember = handle(async (req) => {
  const userId = req.user!.userId;
  const conversation = await group(req.params.id, userId);
  const me = conversation.members.find((m) => m.userId === userId)!;
  if (!isAdmin(conversation, me)) throw fail(403, 'Only an admin can remove members');
  const target = conversation.members.find((m) => m.userId === req.params.userId);
  if (!target) throw fail(404, "That person isn't in this group");
  if (target.userId === userId) throw fail(400, 'Leave the group instead');
  if (target.userId === conversation.createdById) throw fail(403, "The group's creator can only be removed by a vote");

  await groupRepo.deleteConversationMember(target.id);
  await groupRepo.deleteManyCreatorRemovalVotes(conversation.id, target.userId);
  notify({
    type: 'group_removed',
    actorId: userId,
    recipientId: target.userId,
    sentence: groupText.removedFrom(conversation.title),
  });
  await settleCreatorVote(conversation.id, userId);
  return {
    conversation: await present(await membership(conversation.id, userId), userId),
  };
});

/** Votes to remove the group's creator, or takes the vote back. Everyone but the creator has one. */
export const voteForCreator = handle(async (req) => {
  const userId = req.user!.userId;
  if (typeof req.body?.remove !== 'boolean') throw fail(400, 'Say whether to vote for removal');
  const conversation = await group(req.params.id, userId);
  const vote = creatorVote(conversation, userId);
  if (!vote) throw fail(400, "The group's creator is no longer in it");
  if (userId === conversation.createdById) throw fail(403, "You can't vote on your own removal");

  const key = { conversationId: conversation.id, voterId: userId };
  if (req.body.remove) {
    await groupRepo.upsertCreatorRemovalVote(key);
    // The first vote tells everyone there is one to take part in.
    if (vote.count === 0)
      conversation.members.forEach((m) =>
        notify({
          type: 'group_vote',
          actorId: userId,
          recipientId: m.userId,
          conversationId: conversation.id,
          sentence: groupText.creatorVote(conversation.title),
        }),
      );
    await settleCreatorVote(conversation.id, userId);
  } else {
    await groupRepo.deleteManyCreatorRemovalVotesForVoteForCreator(key);
  }
  return {
    conversation: await present(await membership(conversation.id, userId), userId),
  };
});

/** Renames a group; any member can. An empty name goes back to listing the members. */
export const renameGroup = handle(async (req) => {
  const userId = req.user!.userId;
  if (typeof req.body?.title !== 'string') throw fail(400, 'Enter a group name');
  const conversation = await group(req.params.id, userId);
  const { id } = conversation;
  const title = req.body.title.trim().slice(0, 80) || null;
  if (title !== conversation.title) {
    await groupRepo.updateConversation(id, title);
    tellGroup(conversation, userId, 'group_renamed', groupText.renamed(title));
  }
  return {
    conversation: await present(await membership(id, userId), userId),
  };
});

/** Sets a group's picture from the "image" field; any member can. */
export const updateGroupIcon = handle(async (req) => {
  const userId = req.user!.userId;
  const conversation = await group(req.params.id, userId);
  if (!req.file) throw fail(400, 'Choose a JPEG, PNG, WebP or HEIC photo');
  let data: Buffer;
  try {
    data = await sharp(req.file.path)
      .rotate()
      .resize({ width: 512, height: 512, fit: 'cover' })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch {
    throw fail(400, "Couldn't read that image");
  }
  const iconUrl = await saveUpload('images', `group-icon-${uuidv4()}.jpg`, data);
  await groupRepo.updateConversationForUpdateGroupIcon(conversation.id, iconUrl);
  removeIcon(conversation.iconUrl);
  tellGroup(conversation, userId, 'group_icon', groupText.changedIcon(conversation.title));
  return {
    conversation: await present(await membership(conversation.id, userId), userId),
  };
});

/** Makes a member an admin, or takes that back. Only admins can; the creator stays one unless voted out. */
export const setAdmin = handle(async (req) => {
  const userId = req.user!.userId;
  const conversation = await group(req.params.id, userId);
  const me = conversation.members.find((m) => m.userId === userId)!;
  if (!isAdmin(conversation, me)) throw fail(403, 'Only an admin can change admins');
  const target = conversation.members.find((m) => m.userId === String(req.body?.userId));
  if (!target) throw fail(404, "That person isn't in this group");
  const admin = req.body?.admin === true;
  if (!admin && target.userId === conversation.createdById) throw fail(403, "The group's creator is always an admin");
  if (admin !== isAdmin(conversation, target)) {
    await groupRepo.updateConversationMember(target.id, admin);
    notify({
      type: admin ? 'group_admin' : 'group_admin_removed',
      actorId: userId,
      recipientId: target.userId,
      conversationId: conversation.id,
      sentence: admin ? groupText.madeAdmin(conversation.title) : groupText.removedAdmin(conversation.title),
    });
  }
  return {
    conversation: await present(await membership(conversation.id, userId), userId),
  };
});
