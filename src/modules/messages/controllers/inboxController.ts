import * as inboxRepo from '../repositories/inboxRepository';
import { handle, fail } from '../http';
import { aiUsage, isAiFeature, setAiFeature } from '../../ai/services/replyQuotaService';

import { typing, typingIn } from '../services/typingService';
import { delivered, present } from '../templates/presenters';

import { linkPreview } from '../../../utils/linkPreview';
import { joinedCommunity, findPeople, requireConnected } from '../services/conversationService';
import { withPresence } from '../../../utils/presence';
import { isBlocked } from '../../../utils/privacy';
import { MAX_MEMBERS } from '../constants';
import { notify } from '../../notifications/services/notifyService';

/** This month's AI suggested replies: used so far, the monthly limit, and when it starts over. */
export const getAiUsage = handle(async (req) => aiUsage(req.user!.userId));

/** Turns AI suggested replies on or off for the signed-in user. */
export const setAiReplies = handle(async (req) => {
  if (typeof req.body?.enabled !== 'boolean') throw fail(400, 'enabled must be true or false');
  await inboxRepo.updateUser(req.user!.userId, req.body.enabled);
  return aiUsage(req.user!.userId);
});

/** Turns one of the other AI features (summaries, catch-up, search, recommendations) on or off. */
export const setAiFeatures = handle(async (req) => {
  const { feature, enabled } = req.body ?? {};
  if (!isAiFeature(feature)) throw fail(400, 'Unknown AI feature');
  if (typeof enabled !== 'boolean') throw fail(400, 'enabled must be true or false');
  await setAiFeature(req.user!.userId, feature, enabled);
  return aiUsage(req.user!.userId);
});

/**
 * Who is typing in each of my chats right now, for the inbox. Answered from memory; the database is only asked
 * when somebody is typing somewhere.
 */
export const getTyping = handle(async (req) => {
  const userId = req.user!.userId;
  if (!typing.size) return { typing: {} };
  const mine = await inboxRepo.listConversationMembers(userId, typing.keys());
  const out: Record<string, string[]> = {};
  for (const { conversationId } of mine) {
    const names = typingIn(conversationId, userId);
    if (names.length) out[conversationId] = names;
  }
  return { typing: out };
});

/** My conversations, newest activity first. A direct chat appears once something was said in it. */
export const listConversations = handle(async (req) => {
  const userId = req.user!.userId;
  await delivered(userId);
  const rows = await inboxRepo.listConversations(userId);
  const conversations = await Promise.all(rows.map((r) => present(r, userId)));
  // A cleared one-to-one chat leaves the inbox until someone writes again.
  return {
    conversations: conversations.filter((c) => c.isGroup || c.lastMessage !== null),
  };
});

/** Unread messages across all conversations that aren't muted, for the badge. */
export const getUnreadCount = handle(async (req) => {
  const userId = req.user!.userId;
  await delivered(userId);
  const memberships = await inboxRepo.listConversationMembersForGetUnreadCount(userId);
  if (!memberships.length) return { count: 0 };
  const count = await inboxRepo.countMessages(userId, memberships);
  return { count };
});

/** The card for a web link in a message; null when the page offers nothing to show. */
export const getLinkPreview = handle(async (req) => {
  const url = String(req.query.url ?? '').slice(0, 2000);
  if (!url) throw fail(400, 'Which link?');
  return { preview: await linkPreview(url) };
});

/** The groups listed in a community, for the people who have joined it. */
export const listCommunityConversations = handle(async (req) => {
  const userId = req.user!.userId;
  const community = await joinedCommunity(req.params.communityId, userId);
  const rows = await inboxRepo.listConversationsForListCommunityConversations(community.id, userId);
  return {
    groups: rows.map((g) => ({
      id: g.id,
      title: g.title ?? 'Group',
      iconUrl: g.iconUrl,
      memberCount: g._count.members,
      isMember: g.members.length > 0,
      requested: g.joinRequests.length > 0,
    })),
  };
});

/** Takes a group off a community's list. Only whoever runs the community; the group itself is untouched. */
export const removeCommunityConversation = handle(async (req) => {
  const community = await joinedCommunity(req.params.communityId, req.user!.userId);
  if (!community.runsIt) throw fail(403, "Only the community's admin can remove groups");
  const { count } = await inboxRepo.updateManyConversations(req.params.id, community.id);
  if (count) await inboxRepo.deleteManyGroupJoinRequests(req.params.id);
  return { removed: true };
});

/**
 * Who to message, closest first. Everyone you follow, who follows you or has written to you, ranked by how
 * much the two of you interact: messages count most, then comments, then likes; following adds a base.
 */
export const searchPeople = handle(async (req) => {
  const userId = req.user!.userId;
  const since = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);
  const recent = { createdAt: { gt: since } };

  const [following, followers, chats, myComments, theirComments, myLikes, theirLikes] = await Promise.all([
    inboxRepo.listFollows(userId),
    inboxRepo.listFollowsForSearchPeople(userId),
    inboxRepo.listConversationsForSearchPeople(userId, recent),
    inboxRepo.listComments(recent, userId),
    inboxRepo.listCommentsForSearchPeople(recent, userId),
    inboxRepo.listVotes(recent, userId),
    inboxRepo.listVotesForSearchPeople(recent, userId),
  ]);

  const followingIds = new Set(following.map((f) => f.followingId));
  const followerIds = new Set(followers.map((f) => f.followerId));
  const score = new Map<string, number>();
  const add = (id: string, points: number) => score.set(id, (score.get(id) ?? 0) + points);
  followingIds.forEach((id) => add(id, 5));
  followerIds.forEach((id) => add(id, 5));
  chats.forEach((c) => {
    const other = c.members.find((m) => m.userId !== userId);
    if (other) add(other.userId, 10 + 3 * c._count.messages);
  });
  // Likes and comments only rank people already connected; they don't add strangers to the list.
  const boost = (id: string, points: number) => {
    if (score.has(id)) add(id, points);
  };
  myComments.forEach((c) => boost(c.post.userId, 2));
  theirComments.forEach((c) => boost(c.userId, 2));
  myLikes.forEach((v) => boost(v.post.userId, 1));
  theirLikes.forEach((v) => boost(v.userId, 1));

  const ranked = [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 300)
    .map(([id]) => id);
  const found = await inboxRepo.listUsers(ranked);
  const byId = new Map(found.map((u) => [u.id, u]));
  return {
    people: ranked.flatMap((id) => {
      const user = byId.get(id);
      if (!user) return [];
      const { hideFromMutualList, ...shown } = user;
      const mutual = !hideFromMutualList && followingIds.has(id) && followerIds.has(id);
      const relation = mutual
        ? 'Mutual'
        : followingIds.has(id)
          ? 'Following'
          : followerIds.has(id)
            ? 'Follows you'
            : null;
      return [{ ...withPresence(shown), relation }];
    }),
  };
});

/** Opens the one-to-one chat with a user, creating it the first time. */
export const openDirectConversation = handle(async (req) => {
  const userId = req.user!.userId;
  const username = String(req.body?.username ?? '').trim();
  if (!username) throw fail(400, 'Choose who to message');
  const [other] = await findPeople([username]);
  if (other.id === userId) throw fail(400, "You can't message yourself");
  if (await isBlocked(userId, other.id)) throw fail(403, "You can't message this account");

  const directKey = [userId, other.id].sort().join(':');
  const row = await inboxRepo.upsertConversation(directKey, userId, other.id);
  return { conversation: await present(row, userId) };
});

/** Starts a group. Only people you follow, who follow you, or who have written to you can be added. */
export const createGroup = handle(async (req) => {
  const userId = req.user!.userId;
  const list: unknown = req.body?.usernames;
  if (!Array.isArray(list)) throw fail(400, 'Choose people for the group');
  const usernames = [...new Set(list.map((u) => String(u).trim()).filter(Boolean))];
  if (usernames.length >= MAX_MEMBERS) throw fail(400, `A group can have up to ${MAX_MEMBERS} people`);

  const others = (await findPeople(usernames)).filter((p) => p.id !== userId);
  // A community's group can start empty: the community's members join it from there.
  const communityId = req.body?.communityId ? String(req.body.communityId) : null;
  if (communityId) {
    if (!(await joinedCommunity(communityId, userId)).runsIt)
      throw fail(403, "Only the community's admin can add groups to it");
  } else if (others.length < 2) throw fail(400, 'Pick at least two people for a group');

  const ids = others.map((p) => p.id);
  await requireConnected(userId, ids);

  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 80) : '';
  // Without a name it would be listed by its members' names.
  if (communityId && !title) throw fail(400, 'Give the group a name first');
  const row = await inboxRepo.createConversation(title, communityId, userId, ids);
  ids.forEach((id) =>
    notify({
      type: 'group_added',
      actorId: userId,
      recipientId: id,
      conversationId: row.id,
    }),
  );
  return { conversation: await present(row, userId) };
});
