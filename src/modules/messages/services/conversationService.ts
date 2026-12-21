import { groupText } from '../templates/groupText';
import * as conversationRepo from '../repositories/conversationRepository';

import { emitToConversation } from '../../../realtime/socket';
import { isEncrypted } from '../../../utils/e2ee';
import { screen } from '../../ai/services/moderationService';
import { notify } from '../../notifications/services/notifyService';

import { fail } from '../http';
import { setTyping } from './typingService';
import { pushMessage } from './messagePushService';
import { presentMessage, creatorVote, isAdmin } from '../templates/presenters';

/** The conversation, only if [userId] belongs to it. Outsiders get the same answer as for a missing one. */
export async function membership(conversationId: string, userId: string) {
  const row = await conversationRepo.findFirstConversation(conversationId, userId);
  if (!row) throw fail(404, 'Conversation not found');
  return row;
}

export async function findPeople(usernames: string[]) {
  const people = await conversationRepo.listUsers(usernames);
  if (people.length !== usernames.length) throw fail(404, 'User not found');
  return people;
}

/** Saves a new message and moves the conversation to the top of everyone's inbox. */
export async function post(conversationId: string, senderId: string, data: Record<string, any>) {
  setTyping(conversationId, senderId, null); // what they were typing has arrived
  const createdAt = new Date();
  const [message] = await conversationRepo.transactionForPost(data, conversationId, senderId, createdAt);
  pushMessage(message).catch((e) => console.error('Message push failed:', e));
  emitToConversation(conversationId, { t: 'chat' }).catch(() => {});
  // Spam rules only: the same words or link sent again and again, or to many chats.
  if (message.content && !isEncrypted(message.content)) {
    screen({
      type: 'message',
      id: message.id,
      userId: senderId,
      text: message.content,
      rulesOnly: true,
      conversationId,
    });
  }
  return { message: presentMessage(message, [], senderId) };
}

/** The name people know a group by. */

/** Tells every other member about a change to the group. */
export function tellGroup(
  conversation: { id: string; members: { userId: string }[] },
  actorId: string,
  type: 'group_renamed' | 'group_icon',
  sentence: string,
) {
  conversation.members.forEach((m) =>
    notify({
      type,
      actorId,
      recipientId: m.userId,
      conversationId: conversation.id,
      sentence,
    }),
  );
}

/** Only people you follow, who follow you, or who have written to you can be put in a group. */
export async function requireConnected(userId: string, ids: string[]) {
  const links = await conversationRepo.listFollows(userId, ids);
  const connected = new Set(links.map((l) => (l.followerId === userId ? l.followingId : l.followerId)));
  const written = await conversationRepo.listMessages(ids, userId);
  written.forEach((m) => connected.add(m.senderId));
  if (ids.some((id) => !connected.has(id)))
    throw fail(403, 'You can only add followers, people you follow or people who have messaged you');
}

/**
 * Removes the creator once enough members have voted for it. Run after anything that changes the
 * votes or how many are needed.
 */
export async function settleCreatorVote(conversationId: string, actorId: string) {
  const row = await conversationRepo.findConversation(conversationId, actorId);
  if (!row) return;
  const vote = creatorVote(row, actorId);
  if (!vote || vote.count < vote.needed) return;

  const creatorId = row.createdById;
  const rest = row.members.filter((m) => m.userId !== creatorId);
  await conversationRepo.transactionForSettleCreatorVote(conversationId, creatorId, rest);
  notify({
    type: 'group_removed',
    actorId,
    recipientId: creatorId,
    sentence: groupText.votedOut(row.title),
  });
}

/** The community, if [userId] has joined it (or runs it). Its groups are for those people only. */
export async function joinedCommunity(communityId: string, userId: string) {
  const community = await conversationRepo.findCommunity(communityId, userId);
  if (!community) throw fail(404, 'Community not found');
  const runsIt = community.creatorId === userId;
  if (community.bans.length || (!runsIt && !community.members.length)) throw fail(403, 'Join the community first');
  return { ...community, runsIt };
}

/** A group the user belongs to; one-to-one chats have no name or icon of their own. */
export async function group(conversationId: string, userId: string) {
  const row = await membership(conversationId, userId);
  if (!row.isGroup) throw fail(400, 'Only groups can be changed');
  return row;
}

/** The group, if [userId] is one of its admins. */
export async function adminGroup(conversationId: string, userId: string) {
  const conversation = await group(conversationId, userId);
  const me = conversation.members.find((m) => m.userId === userId)!;
  if (!isAdmin(conversation, me)) throw fail(403, 'Only an admin can manage join requests');
  return conversation;
}
