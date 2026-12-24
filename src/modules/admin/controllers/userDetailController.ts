import { Response } from 'express';

import * as detailRepo from '../repositories/userDetailRepository';
import { h, notFound, pageOf, UUID_RE } from '../utils';

const yearsSince = (date: Date) => Math.floor((Date.now() - date.getTime()) / (365.2425 * 86_400_000));

// GET /api/admin/users/:id
export const getUser = h(async (req, res: Response) => {
  const { id } = req.params;
  const user = UUID_RE.test(id) ? await detailRepo.findProfile(id) : null;
  if (!user) return notFound(res, 'User');
  const [
    posts,
    comments,
    followers,
    following,
    stories,
    communitiesCreated,
    communitiesJoined,
    messagesSent,
    postReports,
    chatReports,
    safetyReports,
    reportsMade,
    flags,
    crashes,
    sessions,
    pushDevices,
  ] = await detailRepo.countAll(id);
  const { dateOfBirth, firebaseUid, emailVerifiedAt, chatKey, ...profile } = user;
  res.json({
    success: true,
    data: {
      ...profile,
      // The age check is what the date is kept for, so only the age is shown.
      age: dateOfBirth ? yearsSince(dateOfBirth) : null,
      emailVerified: !!emailVerifiedAt,
      googleSignIn: !!firebaseUid,
      chatKey: chatKey ? { ...chatKey, backup: undefined, hasPin: !!chatKey.backup } : null,
      counts: {
        posts,
        comments,
        followers,
        following,
        stories,
        communitiesCreated,
        communitiesJoined,
        messagesSent,
        reportsAbout: postReports + chatReports + safetyReports,
        reportsMade,
        flags,
        crashes,
        sessions,
        pushDevices,
      },
    },
  });
});

async function reportsAbout(userId: string, limit: number, offset: number) {
  const [posts, chats, safety, a, b, c] = await detailRepo.listReportsAbout(userId, offset + limit);
  const items = [
    ...posts.map((r) => ({ id: r.id, kind: 'Post', reason: r.reason, status: r.status, createdAt: r.createdAt })),
    ...chats.map((r) => ({ id: r.id, kind: 'Chat', reason: r.reason, status: r.status, createdAt: r.createdAt })),
    ...safety.map((r) => ({
      id: r.id,
      kind: 'Child safety',
      reason: r.details,
      status: r.status,
      createdAt: r.createdAt,
    })),
  ].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime());
  return [items.slice(offset, offset + limit), a + b + c] as const;
}

const ACTIVITY: Record<
  string,
  (userId: string, limit: number, offset: number) => Promise<readonly [unknown[], number]>
> = {
  posts: detailRepo.listPosts,
  comments: detailRepo.listComments,
  reports: reportsAbout,
  flags: detailRepo.listFlags,
  security: detailRepo.listSecurityEvents,
  crashes: detailRepo.listCrashes,
};

// GET /api/admin/users/:id/activity/:kind?limit=&offset=
export const getUserActivity = h(async (req, res: Response) => {
  const { id, kind } = req.params;
  if (!UUID_RE.test(id) || !Object.prototype.hasOwnProperty.call(ACTIVITY, kind)) return notFound(res, 'Activity');
  const { limit, offset } = pageOf(req);
  const [items, total] = await ACTIVITY[kind](id, limit, offset);
  res.json({ success: true, data: { items, total } });
});

// POST /api/admin/users/:id/signout
export const signOutUser = h(async (req, res: Response) => {
  const { id } = req.params;
  if (!UUID_RE.test(id) || !(await detailRepo.findProfile(id))) return notFound(res, 'User');
  const [sessions] = await detailRepo.endSessions(id);
  res.json({ success: true, data: { sessions: sessions.count } });
});

// POST /api/admin/users/:id/remove/:kind/:itemId   kind: posts | comments
export const removeUserContent = h(async (req, res: Response) => {
  const { id, kind, itemId } = req.params;
  const remove = { posts: detailRepo.removePost, comments: detailRepo.removeComment }[kind as 'posts' | 'comments'];
  if (!remove || !UUID_RE.test(id) || !UUID_RE.test(itemId) || !(await remove(id, itemId)).count) {
    return notFound(res, 'Item');
  }
  res.json({ success: true, data: { id: itemId } });
});
