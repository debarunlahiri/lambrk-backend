import * as storiesRepo from '../repositories/storiesRepository';
import { DAY_MS } from '../repositories/storiesRepository';
import { Response, Request } from 'express';
import { apiError } from '../../../utils/apiError';

import { moveUpload, saveUpload } from '../../../config/storage';

import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { STORY_AUDIENCES, canViewStories } from '../../../utils/storyAccess';
import { isBlocked } from '../../../utils/privacy';
import { v4 as uuidv4 } from 'uuid';
import sharp from 'sharp';
import { screen } from '../../ai/services/moderationService';

import { removeFile } from '../services/storyCleanupService';

/** Keep in step with StoryLimits in the Android app. */
const MAX_ACTIVE_STORIES = 10;

const MAX_VIDEO_MS = 121_000;

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

const send = (res: Response, e: unknown) => {
  const err = apiError(e);
  res.status(err.status).json({ success: false, error: err.message });
};

/** My story audience, and who is on my close friends list. */
export const getStorySettings = async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const [user, friends] = await Promise.all([storiesRepo.findUser(me), storiesRepo.listCloseFriends(me)]);
    res.json({
      success: true,
      data: { audience: user?.storyAudience ?? 'EVERYONE', closeFriends: friends.map((f) => f.friend) },
    });
  } catch (e) {
    send(res, e);
  }
};

export const updateStorySettings = async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const audience = STORY_AUDIENCES.find((a) => a === req.body?.audience);
    if (!audience) throw fail(400, 'Unknown audience');
    await storiesRepo.updateUser(me, audience);
    res.json({ success: true, data: { audience } });
  } catch (e) {
    send(res, e);
  }
};

export const setCloseFriend = async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const friendId = req.params.userId;
    const key = { userId: me, friendId };
    if (req.body?.on === false) {
      await storiesRepo.deleteManyCloseFriends(key);
    } else {
      if (friendId === me) throw fail(400, "That's your own account");
      const friend = await storiesRepo.findUserForSetCloseFriend(friendId);
      if (!friend || (await isBlocked(me, friendId))) throw fail(404, 'User not found');
      await storiesRepo.upsertCloseFriend(key);
    }
    res.json({ success: true, data: {} });
  } catch (e) {
    send(res, e);
  }
};

/** Tray: me first, then people I follow who have an active story. Unseen ones come first. */
export const getStoryTray = async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const follows = await storiesRepo.listFollows(me);
    // Accounts hidden, muted or blocked drop out of the row of stories.
    const quiet = await storiesRepo.listUserRestrictions(me);
    const left = new Set(quiet.map((q) => q.targetId));
    const followed = follows.map((f) => f.followingId).filter((id) => !left.has(id));
    const shown = await Promise.all(followed.map((id) => canViewStories(id, me)));
    const ids = [me, ...followed.filter((_, i) => shown[i])];
    const stories = await storiesRepo.listStories(ids, me);
    const byUser = new Map<string, { user: any; count: number; hasUnseen: boolean; latestAt: Date }>();
    for (const s of stories) {
      const row = byUser.get(s.userId) ?? {
        user: s.user,
        count: 0,
        hasUnseen: false,
        latestAt: s.createdAt,
      };
      row.count += 1;
      if (s.views.length === 0) row.hasUnseen = true;
      row.latestAt = s.createdAt;
      byUser.set(s.userId, row);
    }
    const items = [...byUser.values()].sort((a, b) => {
      if (a.user.id === me) return -1;
      if (b.user.id === me) return 1;
      if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
      return b.latestAt.getTime() - a.latestAt.getTime();
    });
    res.json({
      success: true,
      data: {
        items: items.map((r) => ({
          user: r.user,
          storyCount: r.count,
          hasUnseen: r.hasUnseen,
          latestAt: r.latestAt,
        })),
      },
    });
  } catch (e) {
    send(res, e);
  }
};

/** All active stories of one user, oldest first. */
export const getUserStories = async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    if (!(await canViewStories(req.params.userId, me))) throw fail(404, 'This story is no longer available');
    const rows = await storiesRepo.listStoriesForGetUserStories(req.params.userId, me);
    const isMe = req.params.userId === me;
    res.json({
      success: true,
      data: {
        stories: rows.map(({ views, _count, ...s }) => ({
          ...s,
          seen: views.length > 0,
          viewCount: isMe ? _count.views : null,
        })),
      },
    });
  } catch (e) {
    send(res, e);
  }
};

export const createStory = async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const video = files.video?.[0];
    const image = files.image?.[0];
    if (!video && !image) throw fail(400, 'Add a photo or video for your story.');

    const active = await storiesRepo.countStories(me);
    if (active >= MAX_ACTIVE_STORIES) throw fail(409, `You can have up to ${MAX_ACTIVE_STORIES} stories at a time.`);
    if (video && parseInt(String(req.body.durationMs ?? ''), 10) > MAX_VIDEO_MS)
      throw fail(400, 'Story videos can be up to 2 minutes.');

    const id = uuidv4();
    let mediaUrl: string;
    let mediaType: 'IMAGE' | 'VIDEO';
    if (video) {
      mediaType = 'VIDEO';
      mediaUrl = await moveUpload('videos', `${id}.mp4`, video.path);
    } else if (image!.mimetype === 'image/gif') {
      mediaType = 'IMAGE';
      mediaUrl = await moveUpload('images', `${id}.gif`, image!.path);
    } else {
      mediaType = 'IMAGE';
      const buf = await sharp(image!.path)
        .rotate()
        .resize({
          width: 1080,
          height: 1920,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .jpeg({ quality: 82 })
        .toBuffer();
      mediaUrl = await saveUpload('images', `${id}.jpg`, buf);
    }
    const caption = typeof req.body.caption === 'string' ? req.body.caption.trim().slice(0, 200) : '';
    const duration = parseInt(String(req.body.durationMs ?? ''), 10);
    const story = await storiesRepo.createStory({
      id,
      userId: me,
      mediaUrl,
      mediaType,
      caption: caption || null,
      durationMs: Number.isFinite(duration) && duration > 0 ? duration : null,
      expiresAt: new Date(Date.now() + DAY_MS),
    });
    screen({
      type: 'story',
      id: story.id,
      userId: me,
      text: caption,
      imageUrl: mediaType === 'IMAGE' ? story.mediaUrl : null,
    });
    res.status(201).json({ success: true, data: { story } });
  } catch (e) {
    send(res, e);
  }
};

export const viewStory = async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const story = await storiesRepo.findFirstStory(req.params.id);
    if (!story || !(await canViewStories(story.userId, me))) throw fail(404, 'This story is no longer available');
    await storiesRepo.upsertStoryView(story.id, me);
    res.json({ success: true, data: {} });
  } catch (e) {
    send(res, e);
  }
};

export const listStoryViewers = async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const story = await storiesRepo.findStory(req.params.id);
    if (!story || story.userId !== me) throw fail(404, 'Story not found');
    const views = await storiesRepo.listStoryViews(req.params.id, me);
    res.json({
      success: true,
      data: {
        viewers: views.map((v) => ({ ...v.viewer, viewedAt: v.createdAt })),
      },
    });
  } catch (e) {
    send(res, e);
  }
};

export const deleteStory = async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const story = await storiesRepo.findStoryForDeleteStory(req.params.id);
    if (!story || story.userId !== me) throw fail(404, 'Story not found');
    await removeFile(story.mediaUrl);
    await storiesRepo.deleteStory(req.params.id);
    res.json({ success: true, data: {} });
  } catch (e) {
    send(res, e);
  }
};
