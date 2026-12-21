import * as usersRepo from '../repositories/usersRepository';
import fs from 'fs';
import { canViewStories } from '../../../utils/storyAccess';
import path from 'path';
import sharp from 'sharp';
import { v4 as uuidv4 } from 'uuid';
import { saveUpload, UPLOAD_DIR } from '../../../config/storage';

import { AuthService } from '../../auth/services/authService';
import { notify } from '../../notifications/services/notifyService';
import { canSee, isBlocked, PRIVACY_FIELDS } from '../../../utils/privacy';

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

/** Whether [authorId] has a story [viewerId] may watch, and one they haven't yet. */
async function storyState(authorId: string, viewerId?: string) {
  if (!viewerId || !(await canViewStories(authorId, viewerId))) return { hasStory: false, storyUnseen: false };
  const stories = await usersRepo.listStories(authorId, viewerId);
  return { hasStory: stories.length > 0, storyUnseen: stories.some((s) => !s.views.length) };
}

export class UsersService {
  /** Public profile with counts. postCount matches the profile grid (LoopMix clips are not in it). */
  async getProfile(username: string, viewerId?: string) {
    const user = await usersRepo.findUser(username);
    if (!user) throw fail(404, 'User not found');

    const [postCount, followerCount, followingCount, mine] = await Promise.all([
      usersRepo.countPosts(user.id),
      usersRepo.countFollows(user.id),
      usersRepo.countFollowsForGetProfile(user.id),
      viewerId && viewerId !== user.id ? usersRepo.findFollow(viewerId, user.id) : null,
    ]);
    const isMe = viewerId === user.id;
    const {
      privateAccount,
      hideFollowerCount,
      hideFollowerList,
      hideFollowingCount,
      hideFollowingList,
      hideFollowButton,
      hideFromMutualList,
      messageButtonEnabled,
      ...shown
    } = user;
    const allowed = isMe || !privateAccount || !!mine;
    const requested = !!viewerId && !mine && !!(await usersRepo.findFollowRequest(viewerId, user.id));
    return {
      ...shown,
      postCount,
      // Hidden numbers are left out, not sent as zero.
      followerCount: isMe || !hideFollowerCount ? followerCount : null,
      followingCount: isMe || !hideFollowingCount ? followingCount : null,
      isFollowedByMe: !!mine,
      // Only when this viewer is allowed to watch them.
      ...(await storyState(user.id, viewerId)),
      followRequested: requested,
      privateAccount,
      // Someone already following can still unfollow.
      canShowFollowButton: !hideFollowButton || !!mine || requested,
      canViewFollowerList: isMe || (allowed && !hideFollowerList),
      canViewFollowingList: isMe || (allowed && !hideFollowingList),
      messageButtonEnabled,
    };
  }

  /** Turns "hide", "mute" or "block" on or off for another account. */
  async restrict(userId: string, targetId: string, kind: string, on: boolean) {
    if (!['hide', 'mute', 'block', 'restrict'].includes(kind)) throw fail(400, 'Unknown action');
    if (userId === targetId) throw fail(400, "That's your own account");
    const target = await usersRepo.findUserForRestrict(targetId);
    if (!target) throw fail(404, 'User not found');
    const key = { userId, targetId, kind };
    if (!on) {
      await usersRepo.deleteManyUserRestrictions(key);
      return;
    }
    await usersRepo.upsertUserRestriction(key);
    if (kind === 'block') {
      // Blocking also ends following, in both directions.
      const either = [
        { followerId: userId, followingId: targetId },
        { followerId: targetId, followingId: userId },
      ];
      await usersRepo.deleteManyFollows(either);
      await usersRepo.deleteManyFollowRequests(userId, targetId);
    }
  }

  async restrictions(userId: string) {
    const rows = await usersRepo.listUserRestrictions(userId);
    return rows.map((r) => ({ kind: r.kind, user: r.target }));
  }

  async privacy(userId: string) {
    return usersRepo.getUser(userId);
  }

  async updatePrivacy(userId: string, input: Record<string, unknown>) {
    const data: Record<string, boolean> = {};
    for (const field of PRIVACY_FIELDS) if (typeof input[field] === 'boolean') data[field] = input[field] as boolean;
    if (!Object.keys(data).length) throw fail(400, 'Nothing to change');
    const settings = await usersRepo.updateUser(userId, data);
    // Going public lets everyone who was waiting in.
    if (data.privateAccount === false) {
      const waiting = await usersRepo.listFollowRequests(userId);
      await usersRepo.createManyFollows(waiting, userId);
      await usersRepo.deleteManyFollowRequestsForUpdatePrivacy(userId);
    }
    return settings;
  }

  async followRequests(userId: string) {
    const rows = await usersRepo.listFollowRequestsForFollowRequests(userId);
    return rows.map((r) => r.requester);
  }

  async answerFollowRequest(userId: string, requesterId: string, approve: boolean) {
    const key = { requesterId, targetId: userId };
    const { count } = await usersRepo.deleteManyFollowRequestsForAnswerFollowRequest(key);
    // Taken back already: nothing to let in.
    if (count && approve) {
      await usersRepo.createManyFollowsForAnswerFollowRequest(requesterId, userId);
      notify({ type: 'follow_approved', actorId: userId, recipientId: requesterId });
    }
  }

  /** Updates the signed-in user's own profile text. Blank optional fields are cleared. */
  async updateProfile(
    userId: string,
    input: {
      username?: unknown;
      displayName?: unknown;
      bio?: unknown;
      location?: unknown;
      website?: unknown;
    },
  ) {
    const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const displayName = clean(input.displayName, 50);
    if (!displayName) throw fail(400, 'Display name is required');
    let website = clean(input.website, 100);
    if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
    if (website) {
      try {
        new URL(website);
      } catch {
        throw fail(400, 'That website address is not valid');
      }
    }
    // A new username: same rules as at sign-up, unique ignoring case. Sending the current one changes nothing.
    let username: string | undefined;
    const wanted = clean(input.username, 30);
    if (wanted) {
      const me = await usersRepo.findUserForUpdateProfile(userId);
      if (!me) throw fail(404, 'User not found');
      if (wanted !== me.username) {
        if (!AuthService.USERNAME_RE.test(wanted)) {
          throw fail(400, 'Use 3-30 letters, numbers or underscores for your username');
        }
        const sameName = wanted.toLowerCase() === me.username.toLowerCase();
        if (!sameName) {
          const taken = await usersRepo.findFirstUser(userId, wanted);
          if (taken || AuthService.RESERVED.has(wanted.toLowerCase())) {
            throw fail(409, 'That username is already taken');
          }
        }
        username = wanted;
      }
    }
    return usersRepo.updateUserForUpdateProfile(userId, {
      ...(username ? { username } : {}),
      displayName,
      bio: clean(input.bio, 160) || null,
      location: clean(input.location, 60) || null,
      website: website || null,
    });
  }

  /** Replaces the profile picture or cover photo (resized; the old file is removed). */
  async setImage(userId: string, kind: 'avatar' | 'cover', file?: Express.Multer.File) {
    if (!file) throw fail(400, 'Choose a JPG, PNG or WebP image');
    const buf = await sharp(file.path)
      .rotate()
      .resize(
        kind === 'avatar' ? { width: 512, height: 512, fit: 'cover' } : { width: 1500, height: 600, fit: 'cover' },
      )
      .jpeg({ quality: 85 })
      .toBuffer();
    const url = await saveUpload('images', `${kind}-${uuidv4()}.jpg`, buf);
    const field = kind === 'avatar' ? 'avatarUrl' : 'coverUrl';
    const before = await usersRepo.findUserForSetImage(userId);
    const user = await usersRepo.updateUserForSetImage(userId, field, url);
    const old = before?.[field];
    if (old && old.startsWith('/uploads/'))
      fs.rm(path.join(UPLOAD_DIR, old.replace('/uploads/', '')), { force: true }, () => {});
    return user;
  }

  /** Idempotent: following someone you already follow is a no-op. */
  async setFollowing(viewerId: string, targetId: string, follow: boolean) {
    if (viewerId === targetId) throw fail(400, "You can't follow yourself");
    const target = await usersRepo.findUserForSetFollowing(targetId);
    if (!target) throw fail(404, 'User not found');

    let requested = false;
    if (follow && (await isBlocked(viewerId, targetId))) throw fail(403, "You can't follow this account");
    if (follow) {
      const already = await usersRepo.findFollowForSetFollowing(viewerId, targetId);
      if (!already && target.hideFollowButton) throw fail(403, "This account doesn't take new followers");
      if (!already && target.privateAccount) {
        const key = { requesterId: viewerId, targetId };
        const asked = await usersRepo.findFollowRequestForSetFollowing(key);
        if (!asked) {
          await usersRepo.createFollowRequest(key);
          notify({ type: 'follow_request', actorId: viewerId, recipientId: targetId });
        }
        requested = true;
      } else await usersRepo.upsertFollow(viewerId, targetId);
      if (!already && !requested)
        notify({
          type: 'user_follow',
          actorId: viewerId,
          recipientId: targetId,
        });
    } else {
      await usersRepo.deleteManyFollowsForSetFollowing(viewerId, targetId);
      await usersRepo.deleteManyFollowRequestsForSetFollowing(viewerId, targetId);
    }
    const followerCount = await usersRepo.countFollowsForSetFollowing(targetId);
    return { following: follow && !requested, requested, followerCount };
  }

  /** kind "followers": people who follow userId. kind "following": people userId follows. */
  async list(
    kind: 'followers' | 'following',
    userId: string,
    opts: { cursor?: string; limit: number; viewerId?: string },
  ) {
    const isFollowers = kind === 'followers';
    if (opts.viewerId !== userId) {
      const owner = await usersRepo.findUserForList(userId);
      if (!owner) throw fail(404, 'User not found');
      const hidden = isFollowers ? owner.hideFollowerList : owner.hideFollowingList;
      if (hidden || !(await canSee(userId, opts.viewerId))) throw fail(403, 'This list is private');
    }
    const rows = await usersRepo.listFollows(isFollowers, userId, opts.limit, opts.cursor);
    const hasMore = rows.length > opts.limit;
    const page = hasMore ? rows.slice(0, opts.limit) : rows;
    const people = page.map((r) => (isFollowers ? r.follower : r.following));

    const followedByViewer = new Set<string>();
    if (opts.viewerId && people.length) {
      const mine = await usersRepo.listFollowsForList(opts.viewerId, people);
      mine.forEach((m) => followedByViewer.add(m.followingId));
    }

    return {
      users: people.map((p) => ({
        ...p,
        isFollowedByMe: followedByViewer.has(p.id),
      })),
      nextCursor: hasMore ? page[page.length - 1].id : null,
      hasMore,
    };
  }
}
