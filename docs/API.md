# Backend API reference

Listed from the route files; base address `http://localhost:4400` locally. JSON responses are `{ "success": true, "data": ... }` or `{ "success": false, "error": "message" }`.

Send `Authorization: Bearer <access token>`. A signed-in account must have given an adult date of birth for everything except auth, age, safety, crashes, links and admin.

**Auth** column: Yes = signed in; Optional = works without; Admin = administrator; blank = no sign-in check found on the route itself.

See also [ENCRYPTION.md](ENCRYPTION.md) and [LIGHTSAIL.md](LIGHTSAIL.md).

## /api/auth

Source: `src/modules/auth/routes/authRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/auth/username-available` |  |  |
| POST | `/api/auth/signup` |  |  |
| POST | `/api/auth/verify-email` |  |  |
| POST | `/api/auth/resend-code` |  |  |
| POST | `/api/auth/add-email` |  |  |
| POST | `/api/auth/email/request-code` | Yes |  |
| POST | `/api/auth/email/verify` | Yes |  |
| POST | `/api/auth/register` |  |  |
| POST | `/api/auth/login` |  |  |
| POST | `/api/auth/google` |  |  |
| POST | `/api/auth/logout` | Yes |  |
| POST | `/api/auth/recover` |  |  |
| POST | `/api/auth/regenerate-token` | Yes |  |
| POST | `/api/auth/change-password` | Yes |  |
| POST | `/api/auth/refresh-token` |  |  |
| GET | `/api/auth/profile` | Yes |  |

## /api/age

Source: `src/modules/safety/routes/ageRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/age` | Yes |  |
| PUT | `/api/age` | Yes |  |

## /api/safety

Source: `src/modules/safety/routes/safetyRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/safety/report` | Optional |  |

## /api/posts

Source: `src/modules/posts/routes/postsRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/posts` | Yes |  |
| GET | `/api/posts/categories` |  |  |
| GET | `/api/posts/feed` | Optional |  |
| GET | `/api/posts/trending` | Optional |  |
| GET | `/api/posts/:id` | Optional |  |
| DELETE | `/api/posts/:id` | Yes |  |
| POST | `/api/posts/:id/watch` | Yes |  |
| POST | `/api/posts/:id/not-interested` | Yes |  |
| POST | `/api/posts/:id/feedback` | Yes |  |

## /api/videos

Source: `src/modules/videos/routes/videoRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/videos/analytics` | Yes | Everything I have posted as video, together and one by one. Ahead of "/:id" routes. |
| GET | `/api/videos/:id/progress` | Yes |  |
| PUT | `/api/videos/:id/progress` | Yes |  |
| GET | `/api/videos/:id/stats` | Yes | For the person who posted it: how the video is doing. |
| GET | `/api/videos/:id/related` | Optional | Videos like the one being watched: same creator, category, tags or community, unwatched ones first. |

## /api/links

Source: `src/modules/links/routes/linkRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/links/events` | Optional |  |

## /api/communities

Source: `src/modules/communities/routes/communitiesRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/communities` | Yes |  |
| GET | `/api/communities/recommended` | Yes |  |
| GET | `/api/communities/:name` | Optional |  |
| GET | `/api/communities` | Optional |  |
| PATCH | `/api/communities/:id` | Yes |  |
| PUT | `/api/communities/:id/icon` | Yes |  |
| PUT | `/api/communities/:id/banner` | Yes |  |
| POST | `/api/communities/:id/subscribe` | Yes |  |
| POST | `/api/communities/:id/unsubscribe` | Yes |  |
| POST | `/api/communities/:id/ban` | Yes |  |

## /api/media

Source: `src/modules/media/routes/mediaRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/media/upload` | Yes |  |

## /api/users

Source: `src/modules/users/routes/usersRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| PATCH | `/api/users/me` | Yes |  |
| GET | `/api/users/me/restrictions` | Yes |  |
| PUT | `/api/users/:id/restriction` | Yes |  |
| GET | `/api/users/me/privacy` | Yes |  |
| PATCH | `/api/users/me/privacy` | Yes |  |
| GET | `/api/users/me/follow-requests` | Yes |  |
| POST | `/api/users/me/follow-requests/:userId` | Yes |  |
| PUT | `/api/users/me/avatar` | Yes |  |
| PUT | `/api/users/me/cover` | Yes |  |
| GET | `/api/users/:id/followers` | Optional |  |
| GET | `/api/users/:id/following` | Optional |  |
| POST | `/api/users/:id/follow` | Yes |  |
| DELETE | `/api/users/:id/follow` | Yes |  |
| GET | `/api/users/:username` | Optional |  |

## /api/stories

Source: `src/modules/stories/routes/storiesRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/stories` | Yes | Tray: me first, then people I follow who have an active story. Unseen ones come first. |
| GET | `/api/stories/user/:userId` | Yes | All active stories of one user, oldest first. |
| POST | `/api/stories` | Yes |  |
| POST | `/api/stories/:id/view` | Yes |  |
| GET | `/api/stories/:id/viewers` | Yes |  |
| DELETE | `/api/stories/:id` | Yes |  |

## /api/conversations

Source: `src/modules/messages/routes/`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/conversations/ai-usage` | Yes | This month's AI suggested replies: used so far, the monthly limit, and when it starts over. |
| PUT | `/api/conversations/ai-replies` | Yes | Turns AI suggested replies on or off for the signed-in user. |
| PUT | `/api/conversations/ai-features` | Yes | Turns one of the other AI features (summaries, catch-up, search, recommendations) on or off. |
| GET | `/api/conversations/typing` | Yes | Who is typing in each of my chats right now, for the inbox. Answered from memory; the database is only asked when somebody is typing somewhere. |
| GET | `/api/conversations` | Yes | My conversations, newest activity first. A direct chat appears once something was said in it. |
| GET | `/api/conversations/unread-count` | Yes | Unread messages across all conversations that aren't muted, for the badge. |
| GET | `/api/conversations/link-preview` | Yes | The card for a web link in a message; null when the page offers nothing to show. |
| GET | `/api/conversations/community/:communityId` | Yes | The groups listed in a community, for the people who have joined it. |
| DELETE | `/api/conversations/community/:communityId/:id` | Yes | Takes a group off a community's list. Only whoever runs the community; the group itself is untouched. |
| GET | `/api/conversations/people` | Yes | Who to message, closest first. Everyone you follow, who follows you or has written to you, ranked by how much the two of you interact: messages count most, then comments, then likes; following adds a base. |
| POST | `/api/conversations/direct` | Yes | Opens the one-to-one chat with a user, creating it the first time. |
| POST | `/api/conversations/group` | Yes | Starts a group. Only people you follow, who follow you, or who have written to you can be added. |
| GET | `/api/conversations/files/:messageId` | Yes | An attachment, only for members of its conversation. |
| DELETE | `/api/conversations/messages/:messageId` | Yes | Removes my own message, and its file, for everyone. |
| PATCH | `/api/conversations/messages/:messageId` | Yes | Changes the words of my own text message. |
| POST | `/api/conversations/messages/:messageId/hide` | Yes | Delete for me. |
| POST | `/api/conversations/messages/:messageId/react` | Yes | Sets my reaction, or removes it when emoji is null. |
| POST | `/api/conversations/messages/:messageId/forward` | Yes | Copies a message into other conversations I belong to. Each copy gets its own file. |
| GET | `/api/conversations/messages/:messageId` | Yes | One message as it stands now. |
| PATCH | `/api/conversations/messages/:messageId/location` | Yes | The sender's phone moving a live location. |
| POST | `/api/conversations/messages/:messageId/stop-live` | Yes |  |
| GET | `/api/conversations/:id` | Yes |  |
| GET | `/api/conversations/:id/messages` | Yes | Newest first; pass nextCursor back for older messages. |
| POST | `/api/conversations/:id/typing` | Yes |  |
| GET | `/api/conversations/:id/suggestions` | Yes | Tap-to-send replies for the newest message of a one-to-one chat, written from this chat's last few messages only. Empty unless the newest message is words from the other person; never for groups. |
| GET | `/api/conversations/:id/catchup` | Yes | "What did I miss?": one line about the last [count] messages from other people (the app passes the unread count it had when the chat was opened). Nothing is returned for fewer than 8. |
| GET | `/api/conversations/:id/media` | Yes | Recent photos, GIFs, videos and documents, for the chat's details. |
| POST | `/api/conversations/:id/messages` | Yes |  |
| POST | `/api/conversations/:id/attachments` | Yes | One photo, GIF, video or document per message, in the "file" field, with an optional caption in "content". |
| POST | `/api/conversations/:id/location` | Yes | A place; with liveMinutes it keeps moving with the sender until that time is up. |
| POST | `/api/conversations/:id/read` | Yes |  |
| POST | `/api/conversations/:id/mute` | Yes |  |
| POST | `/api/conversations/:id/report` | Yes | Flags a group or a one-to-one chat for review. Reporting it again replaces the reason. |
| POST | `/api/conversations/:id/clear` | Yes | Clears the history for me only. |
| DELETE | `/api/conversations/:id/members/me` | Yes | Leaves a group. The last person out removes it, files included. |
| PUT | `/api/conversations/:id/community` | Yes | Lists a group in a community, or takes it off with no communityId. Only group admins can. |
| POST | `/api/conversations/:id/join` | Yes | Asks to join a group listed in a community the user belongs to. An admin of the group answers. |
| DELETE | `/api/conversations/:id/join` | Yes | Takes back the user's own request. |
| GET | `/api/conversations/:id/requests` | Yes | Who is waiting to be let in, longest first. |
| POST | `/api/conversations/:id/requests/:userId` | Yes | Lets someone who asked in, or turns them down. |
| POST | `/api/conversations/:id/members` | Yes | Adds people to a group. Only admins can. |
| DELETE | `/api/conversations/:id/members/:userId` | Yes | Takes someone out of a group. Only admins can, and never the creator: that takes a vote. |
| POST | `/api/conversations/:id/creator-vote` | Yes | Votes to remove the group's creator, or takes the vote back. Everyone but the creator has one. |
| PATCH | `/api/conversations/:id` | Yes | Renames a group; any member can. An empty name goes back to listing the members. |
| PUT | `/api/conversations/:id/icon` | Yes | Sets a group's picture from the "image" field; any member can. |
| POST | `/api/conversations/:id/admins` | Yes | Makes a member an admin, or takes that back. Only admins can; the creator stays one unless voted out. |

## /api/search

Source: `src/modules/search/routes/searchRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/search` | Optional |  |

## /api/ai

Source: `src/modules/ai/routes/summaryRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/ai/posts/:id/summary` | Yes |  |

## /api/places

Source: `src/modules/places/routes/placesRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/places/autocomplete` | Yes |  |

## /api/crashes

Source: `src/modules/crashes/routes/crashRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/crashes` | Optional |  |

## /api/e2ee

Source: `src/modules/e2ee/routes/e2eeRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/e2ee/keys/me` | Yes |  |
| PUT | `/api/e2ee/keys/me` | Yes | Sets or replaces my key. A null backup removes the copy kept here. |
| GET | `/api/e2ee/conversations/:id` | Yes |  |
| POST | `/api/e2ee/conversations/:id` | Yes | Turns encryption on or off for a chat. On needs every member to have a key. |

## /api/notifications

Source: `src/modules/notifications/routes/notificationRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/notifications/unread-count` | Yes |  |
| POST | `/api/notifications/seen` | Yes | The notifications screen was opened: the badge starts again from zero. Nothing is marked as read. |
| POST | `/api/notifications/read-all` | Yes |  |
| DELETE | `/api/notifications/:id` | Yes |  |
| DELETE | `/api/notifications` | Yes |  |

## /api/devices

Source: `src/modules/notifications/routes/notificationRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/devices` | Yes |  |
| DELETE | `/api/devices` | Yes |  |

## /api

Source: `src/modules/interactions/routes/interactionsRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/votes` | Yes |  |
| POST | `/api/comments` | Yes |  |
| GET | `/api/comments/:postId` |  |  |
| POST | `/api/comments/:id/vote` | Yes |  |
| POST | `/api/saved` | Yes |  |
| GET | `/api/saved` | Yes |  |
| POST | `/api/reports` | Yes |  |
| GET | `/api/notifications` | Yes |  |
| POST | `/api/notifications/:id/read` | Yes |  |

## /api/admin

Source: `src/modules/admin/routes/adminRoutes.ts`

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/admin/login` |  |  |
| GET | `/api/admin/me` | Admin |  |
| GET | `/api/admin/files` | Admin |  |
| POST | `/api/admin/files` | Admin |  |
| GET | `/api/admin/files/:id` | Admin |  |
| GET | `/api/admin/files/:id/download` | Admin |  |
| DELETE | `/api/admin/files/:id` | Admin |  |
| GET | `/api/admin/moderation` | Admin |  |
| POST | `/api/admin/moderation/:id` | Admin |  |

## Other

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | Liveness and memory use |
| WS | `/ws` | Realtime nudges and live locations |
| GET | `/uploads/...` | Public uploaded media |

## Chat request fields

- `POST /api/conversations/:id/messages`: `content`, optional `replyTo`, `forwardCount`.
- `POST /api/conversations/:id/attachments`: multipart `file`, optional `forwardCount` and `content` (the caption; in encrypted chats the sealed message, which holds it).
- `POST /api/conversations/:id/location`: `latitude` and `longitude`, or `content` when encrypted; optional `liveMinutes` (15, 60, 480), `forwardCount`.
- `PATCH /api/conversations/messages/:messageId/location`: coordinates, or `content` when the share is encrypted. 410 once ended.
- The same move over `/ws`: send `{ "t": "loc", "m": messageId, "latitude", "longitude", "speed" }` (or `content`); the answer is `{ "t": "loc-ack", "m", "ok" }`. Everyone in the chat receives `{ "t": "loc", "c", "m", "s": senderId, ..., "at" }`. At most 60 messages per 10 seconds per socket.
- Presence: an account is online while it has a socket open, and offline 5 seconds after the last one closes; connected accounts sharing a chat receive `{ "t": "presence" }`. Clients without a socket are online for 90 seconds after a request. Requests sent with `X-Background: 1` don't count.
- `POST /api/conversations/messages/:messageId/forward`: `conversationIds` (1 to 10; 1 after five forwards). 409 if encryption is involved.

## Analytics

| Method | Path | Auth | What |
|---|---|---|---|
| POST | `/api/analytics/views` | Yes | `{ country, views: [{ postId, source }] }`, up to 50: posts that were on screen. One view per person per post per half hour; your own don't count. |
| GET | `/api/analytics` | Yes | Totals for my posts: views, viewers, daily series, audience, and each post. |
| GET | `/api/analytics/posts/:id` | Yes | The same for one of my posts. |
| GET, PUT | `/api/analytics/about` | Yes | My optional `gender` (WOMAN, MAN, NONBINARY) and `region`, used only in creators' totals. |

Age, gender, country and region are returned only when at least 5 people have watched, and groups under 3 are folded into "OTHER". Who watched is never returned.

## Story audience, restrict and account reports

| Method | Path | What |
|---|---|---|
| GET, PUT | `/api/stories/settings` | `audience`: EVERYONE, FOLLOWERS, MUTUALS or CLOSE_FRIENDS. GET also returns my `closeFriends`. |
| PUT | `/api/stories/close-friends/:userId` | `{ on }`: add to or remove from my close friends. |
| PUT | `/api/users/:id/restriction` | `kind` may also be `restrict`: no notifications from them, and their comments on my posts show only to them and me. |
| POST | `/api/users/:id/report` | `{ reason }`: queues the account for a moderator. |

Profiles include `hasStory` and `storyUnseen`, true only when the viewer may watch.

`POST /api/conversations/:id/report` takes `block: true` for a group: nobody can add you back to it. Asking to join it again lifts the block.
