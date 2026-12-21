export const groupName = (title: string | null) => (title ? `“${title}”` : 'your group');

/** What a group notification says after the name of whoever did it. */
export const groupText = {
  letIn: (title: string | null) => `let you into ${groupName(title)}`,
  removedFrom: (title: string | null) => `removed you from ${groupName(title)}`,
  creatorVote: (title: string | null) => `started a vote to remove the creator of ${groupName(title)}`,
  madeAdmin: (title: string | null) => `made you an admin of ${groupName(title)}`,
  removedAdmin: (title: string | null) => `removed you as an admin of ${groupName(title)}`,
  leftSoYouAreAdmin: (title: string | null) => `left ${groupName(title)}, so you're now an admin`,
  askedToJoin: (title: string | null) => `asked to join ${groupName(title)}`,
  votedOut: (title: string | null) => `and other members voted you out of ${groupName(title)}`,
  mentionedIn: (title: string | null) => `mentioned you in ${groupName(title)}`,
  renamed: (title: string | null) => (title ? `renamed the group to “${title}”` : "removed the group's name"),
  changedIcon: (title: string | null) => `changed the icon of ${groupName(title)}`,
};
