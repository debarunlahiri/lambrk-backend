import type { NotificationType } from '../types';

export const SENTENCE: Record<NotificationType, string> = {
  post_comment: 'commented on your post',
  comment_reply: 'replied to your comment',
  post_like: 'liked your post',
  comment_like: 'liked your comment',
  post_mention: 'mentioned you in a post',
  comment_mention: 'mentioned you in a comment',
  user_follow: 'started following you',
  group_added: 'added you to a group',
  group_renamed: 'renamed a group',
  group_icon: "changed a group's icon",
  group_admin: 'made you an admin',
  group_admin_removed: 'removed you as an admin',
  group_removed: 'removed you from a group',
  group_vote: "started a vote to remove a group's creator",
  group_mention: 'mentioned you in a group',
  group_join_request: 'asked to join your group',
  group_join_approved: 'let you into a group',
  follow_request: 'asked to follow you',
  follow_approved: 'accepted your follow request',
};
