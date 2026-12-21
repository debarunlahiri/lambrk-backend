import { groupText } from '../templates/groupText';
import * as messagePushRepo from '../repositories/messagePushRepository';

import { mentionedNames, notify, push } from '../../notifications/services/notifyService';
import { chatData } from '../../notifications/templates/notificationContext';
import { isEncrypted } from '../../../utils/e2ee';
import { hasAiReplies, chargeAiReply } from '../../ai/services/replyQuotaService';
import { suggestReplies } from '../../ai/services/suggestedReplyService';
import { preview, isMuted } from '../templates/presenters';

/**
 * A new chat message buzzes the others, unless they muted the chat. It isn't listed with the notifications,
 * except for group members named with @username: they are told even when muted, and it is listed.
 */
export async function pushMessage(message: any) {
  const conversation = await messagePushRepo.findConversation(message.conversationId, message.senderId);
  if (!conversation) return;
  // A forwarded message names people from wherever it was first written.
  const named = new Set(
    conversation.isGroup && !message.forwarded ? mentionedNames(message.content).map((n) => n.toLowerCase()) : [],
  );
  const mentioned = conversation.members.filter((m) => named.has(m.user.username.toLowerCase()));
  mentioned.forEach((m) =>
    notify({
      type: 'group_mention',
      actorId: message.senderId,
      recipientId: m.userId,
      conversationId: message.conversationId,
      messageId: message.id,
      sentence: groupText.mentionedIn(conversation.title),
    }),
  );
  const sender = message.sender.displayName || message.sender.username;
  const body = preview(message).slice(0, 200);
  // Those just told of a mention don't get a second buzz for the same message.
  const others = conversation.members.filter((m) => !isMuted(m) && !mentioned.includes(m));
  const data = await chatData(message.id);
  // Quick replies in the message's own language. Only for words: photos, places and the like get the app's defaults.
  let suggestions = '';
  // Only people with AI replies left this month get them; the rest get the app's basic ones.
  const withAi = new Set<string>();
  if (
    message.type === 'TEXT' &&
    !message.isDeleted &&
    message.content?.trim() &&
    !isEncrypted(message.content) &&
    others.length
  ) {
    for (const m of others) if (await hasAiReplies(m.userId)) withAi.add(m.userId);
  }
  if (withAi.size) {
    const recent = await messagePushRepo.listMessages(message.conversationId, message.id);
    const replies = await suggestReplies(
      message.content,
      recent
        .reverse()
        .map((m) => m.content)
        .filter((c) => c && !isEncrypted(c)) as string[],
    );
    if (replies.length) {
      suggestions = JSON.stringify(replies);
      await Promise.all([...withAi].map((id) => chargeAiReply(id).catch(() => {})));
    }
  }
  // Muted or blocked people don't buzz the phone.
  const quiet = await messagePushRepo.listUserRestrictions(message.senderId, others);
  const silenced = new Set(quiet.map((q) => q.userId));
  await Promise.all(
    others
      .filter((m) => !silenced.has(m.userId))
      .map((m) =>
        push(m.userId, {
          ...data,
          type: 'message',
          title: conversation.isGroup ? conversation.title || 'Group' : sender,
          body: conversation.isGroup ? `${sender}: ${body}` : body,
          conversationId: message.conversationId,
          ...(suggestions && withAi.has(m.userId) ? { suggestions } : {}),
        }),
      ),
  );
}
