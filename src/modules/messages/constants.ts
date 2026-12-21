/**
 * Direct messages and group chats. There is no socket server: the app polls.
 * Every route needs a signed-in user, and only members can see or change a conversation.
 * Attachments are private: they are stored outside /uploads and served only to members.
 */

export const MAX_MEMBERS = 32;

export const MAX_LENGTH = 2000;

/** Passed on this often, a message is labelled "Forwarded many times" and goes to one chat at a time. */
export const MANY_FORWARDS = 5;

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export const LIVE_MINUTES = [15, 60, 480];

export const MUTE_HOURS = [1, 8, 168];

export const REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🙏'];

/** The only files that can be sent. The stored extension comes from here, never from the uploaded name. */
export const FILE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/3gpp': '3gp',
  'video/x-matroska': 'mkv',
  'video/x-m4v': 'm4v',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/rtf': 'rtf',
  'application/zip': 'zip',
  'application/msword': 'doc',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.oasis.opendocument.text': 'odt',
};
