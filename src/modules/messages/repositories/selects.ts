export const person = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
} as const;

/** For the people you can message; message senders don't carry presence. */
export const member = { ...person, lastSeenAt: true } as const;

/** Messages the viewer deleted for themselves are never shown to them again. */
export const notHidden = (userId: string) => ({ hiddenFor: { none: { userId } } });

export const conversationInclude = (viewerId: string) => ({
  members: {
    include: { user: { select: member } },
    orderBy: { joinedAt: 'asc' as const },
  },
  messages: {
    where: notHidden(viewerId),
    orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
    take: 1,
  },
  removalVotes: { select: { voterId: true } },
  community: { select: { id: true, name: true } },
  joinRequests: { select: { userId: true } },
});

/** Everything needed to show a message. */
export const messageInclude = {
  sender: { select: person },
  replyTo: { include: { sender: { select: person } } },
  reactions: { orderBy: { createdAt: 'asc' as const } },
};

export const notMuted = () => ({
  OR: [{ mutedAt: null }, { mutedUntil: { lte: new Date() } }],
});
