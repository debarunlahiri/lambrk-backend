/**
 * Meaning-based search and recommendations. Each post and community gets a vector (see the Embedding table); a
 * question or a person's interests become a vector too, and the closest ones win. Vectors are kept in memory for the
 * comparison (one process, a few thousand rows at most), and only those from the model in use are compared.
 */
export type Kind = 'post' | 'community';

/**
 * Looks at new posts, comments, story captions and chat reports, and at chat messages for spam, and puts anything
 * suspicious in a queue (ModerationFlag) for an admin, with the reason. Nothing is hidden or removed automatically.
 *
 * Two layers: plain rules (scam wording, link shorteners, the same text again and again), which cost nothing and run
 * on everything; and the AI, which reads the text (and the picture) for hate, harassment, nudity, violence and the like.
 */
export type TargetType = 'post' | 'comment' | 'story' | 'message' | 'chat_report' | 'user';

/** The AI features a user can switch off besides suggested replies. */
export type AiFeature = 'summaries' | 'catchup' | 'search' | 'recommendations';
