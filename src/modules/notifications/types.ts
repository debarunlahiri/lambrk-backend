export type NotificationType =
  | 'post_comment'
  | 'comment_reply'
  | 'post_like'
  | 'comment_like'
  | 'post_mention'
  | 'comment_mention'
  | 'user_follow'
  | 'group_added'
  | 'group_renamed'
  | 'group_icon'
  | 'group_admin'
  | 'group_admin_removed'
  | 'group_removed'
  | 'group_vote'
  | 'group_mention'
  | 'group_join_request'
  | 'group_join_approved'
  | 'follow_request'
  | 'follow_approved';

export interface About {
  id: string;
  postId?: string | null;
  commentId?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
}
