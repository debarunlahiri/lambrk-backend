> **Outdated.** This describes an earlier design (separate services). Use [the API reference](docs/API.md), [encryption](docs/ENCRYPTION.md) and the [README](README.md).

# Lambrk API Documentation
## Privacy-First Image/GIF Social Network Backend

**Version:** 2.0.0  
**Base URL:** `http://localhost:4400` (API Gateway)

---

## Overview

Lambrk is a privacy-first, Reddit-like social network focused exclusively on image/GIF posts with:
- **Anonymous authentication** (no email/phone required)
- **Recovery tokens** for account recovery
- **Minimal censorship** (only illegal content banned)
- **Image/GIF only** posts with optional captions
- **Community-based** organization
- **Voting & threaded comments**

---

## Architecture

### Microservices
1. **API Gateway** (Port 4400) - Request routing, rate limiting
2. **Auth Service** (Port 4401) - Anonymous authentication, recovery tokens
3. **Posts Service** (Port 4402) - Image/GIF post management
4. **Communities Service** (Port 4403) - Community creation and moderation
5. **Interactions Service** (Port 4404) - Votes, comments, saves, reports
6. **Media Service** (Port 4405) - Image/GIF upload and optimization

---

## Authentication

All authenticated endpoints require a JWT token in the Authorization header:
```
Authorization: Bearer <access_token>
```

### Token Refresh
Access tokens expire after 7 days. Use refresh tokens (30 days) to get new access tokens.

---

## API Endpoints

### 1. Authentication Service (Port 4401)

#### POST `/api/auth/signup`
Create anonymous account with auto-generated credentials.

**Request Body:**
```json
{
  "customUsername": "optional-custom-name"  // Optional
}
```

**Response (201):**
```json
{
  "success": true,
  "message": "Anonymous account created successfully. SAVE YOUR RECOVERY TOKEN - it will only be shown once!",
  "data": {
    "user": {
      "id": "uuid",
      "username": "lambrk-abc123",
      "karma": 0,
      "createdAt": "2026-02-04T14:30:00.000Z"
    },
    "password": "GeneratedP@ssw0rd123",
    "recoveryToken": "64-char-hex-string",
    "recoveryTokenQR": "data:image/png;base64,...",
    "accessToken": "jwt-token",
    "refreshToken": "jwt-refresh-token"
  }
}
```

**Important:** Password and recovery token are shown only once. Users must save them.

---

#### POST `/api/auth/login`
Login with username and password.

**Request Body:**
```json
{
  "username": "lambrk-abc123",
  "password": "your-password",
  "rememberMe": true  // Optional, extends refresh token
}
```

**Response (200):**
```json
{
  "success": true,
  "message": "Login successful",
  "data": {
    "user": {
      "id": "uuid",
      "username": "lambrk-abc123",
      "karma": 150,
      "createdAt": "2026-02-04T14:30:00.000Z"
    },
    "accessToken": "jwt-token",
    "refreshToken": "jwt-refresh-token"
  }
}
```

---

#### POST `/api/auth/recover`
Recover account using recovery token.

**Request Body:**
```json
{
  "username": "lambrk-abc123",
  "recoveryToken": "64-char-hex-string",
  "newPassword": "NewP@ssw0rd123"
}
```

**Response (200):**
```json
{
  "success": true,
  "message": "Account recovered successfully. Recovery token has been invalidated.",
  "data": {
    "newRecoveryToken": "new-64-char-hex-string",
    "recoveryTokenQR": "data:image/png;base64,...",
    "accessToken": "jwt-token",
    "refreshToken": "jwt-refresh-token"
  }
}
```

**Note:** Old recovery token is invalidated. New token is generated.

---

#### POST `/api/auth/regenerate-token`
Regenerate recovery token (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Response (200):**
```json
{
  "success": true,
  "message": "New recovery token generated. SAVE IT - it will only be shown once!",
  "data": {
    "recoveryToken": "new-64-char-hex-string",
    "recoveryTokenQR": "data:image/png;base64,..."
  }
}
```

**Rate Limit:** Once per 24 hours per user.

---

#### POST `/api/auth/change-password`
Change password (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Request Body:**
```json
{
  "currentPassword": "OldP@ssw0rd123",
  "newPassword": "NewP@ssw0rd456"
}
```

**Response (200):**
```json
{
  "success": true,
  "message": "Password changed successfully"
}
```

---

#### POST `/api/auth/refresh-token`
Refresh access token using refresh token.

**Request Body:**
```json
{
  "refreshToken": "jwt-refresh-token"
}
```

**Response (200):**
```json
{
  "success": true,
  "data": {
    "accessToken": "new-jwt-token",
    "refreshToken": "new-jwt-refresh-token"
  }
}
```

---

#### GET `/api/auth/profile`
Get current user profile (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Response (200):**
```json
{
  "success": true,
  "data": {
    "user": {
      "id": "uuid",
      "username": "lambrk-abc123",
      "karma": 150,
      "createdAt": "2026-02-04T14:30:00.000Z",
      "hasRecoveryToken": true
    }
  }
}
```

---

#### POST `/api/auth/logout`
Logout and invalidate refresh token (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Request Body:**
```json
{
  "refreshToken": "jwt-refresh-token"
}
```

**Response (200):**
```json
{
  "success": true,
  "message": "Logout successful"
}
```

---

### 2. Posts Service (Port 4402)

#### POST `/api/posts`
Create new image/GIF post (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
Content-Type: multipart/form-data
```

**Form Data:**
- `image`: File (required) - Image or GIF file (max 15MB)
- `caption`: String (optional) - Max 500 characters
- `altText`: String (required) - Accessibility alt text
- `communityId`: String (required) - Community UUID or "global"

**Response (201):**
```json
{
  "success": true,
  "message": "Post created successfully",
  "data": {
    "post": {
      "id": "uuid",
      "imageUrl": "https://cdn.example.com/images/abc123.jpg",
      "thumbnailUrl": "https://cdn.example.com/images/abc123_thumb.jpg",
      "caption": "Check out this meme!",
      "altText": "Funny cat meme",
      "isGif": false,
      "userId": "uuid",
      "communityId": "uuid",
      "upvotes": 0,
      "downvotes": 0,
      "netScore": 0,
      "commentCount": 0,
      "createdAt": "2026-02-04T14:30:00.000Z"
    }
  }
}
```

---

#### GET `/api/posts/feed`
Get feed of posts (Hot or New algorithm).

**Query Parameters:**
- `sort`: String - "hot" (default) or "new"
- `communityId`: String (optional) - Filter by community
- `cursor`: String (optional) - Pagination cursor
- `limit`: Number (optional) - Default 25, max 100

**Response (200):**
```json
{
  "success": true,
  "data": {
    "posts": [
      {
        "id": "uuid",
        "imageUrl": "https://cdn.example.com/images/abc123.jpg",
        "thumbnailUrl": "https://cdn.example.com/images/abc123_thumb.jpg",
        "caption": "Check out this meme!",
        "altText": "Funny cat meme",
        "isGif": false,
        "user": {
          "id": "uuid",
          "username": "lambrk-abc123"
        },
        "community": {
          "id": "uuid",
          "name": "memes",
          "displayName": "Memes"
        },
        "upvotes": 150,
        "downvotes": 10,
        "netScore": 140,
        "commentCount": 25,
        "createdAt": "2026-02-04T14:30:00.000Z",
        "userVote": 1  // 1 = upvoted, -1 = downvoted, null = not voted (if authenticated)
      }
    ],
    "nextCursor": "cursor-string",
    "hasMore": true
  }
}
```

---

#### GET `/api/posts/:id`
Get single post with details.

**Response (200):**
```json
{
  "success": true,
  "data": {
    "post": {
      "id": "uuid",
      "imageUrl": "https://cdn.example.com/images/abc123.jpg",
      "thumbnailUrl": "https://cdn.example.com/images/abc123_thumb.jpg",
      "caption": "Check out this meme!",
      "altText": "Funny cat meme",
      "isGif": false,
      "user": {
        "id": "uuid",
        "username": "lambrk-abc123",
        "karma": 500
      },
      "community": {
        "id": "uuid",
        "name": "memes",
        "displayName": "Memes",
        "iconUrl": "https://cdn.example.com/icons/memes.png"
      },
      "upvotes": 150,
      "downvotes": 10,
      "netScore": 140,
      "commentCount": 25,
      "createdAt": "2026-02-04T14:30:00.000Z",
      "userVote": 1
    }
  }
}
```

---

#### DELETE `/api/posts/:id`
Delete own post (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Response (200):**
```json
{
  "success": true,
  "message": "Post deleted successfully"
}
```

---

#### GET `/api/posts/trending`
Get trending posts (algorithmic).

**Query Parameters:**
- `timeframe`: String - "hour", "day" (default), "week", "month", "all"
- `cursor`: String (optional)
- `limit`: Number (optional) - Default 25, max 100

**Response:** Same format as `/api/posts/feed`

---

### 3. Communities Service (Port 4403)

#### POST `/api/communities`
Create new community (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
Content-Type: multipart/form-data
```

**Form Data:**
- `name`: String (required) - URL-safe name (lowercase, no spaces)
- `displayName`: String (required) - Display name
- `description`: String (optional) - Max 500 characters
- `icon`: File (optional) - Community icon image
- `isPublic`: Boolean (optional) - Default true

**Response (201):**
```json
{
  "success": true,
  "message": "Community created successfully",
  "data": {
    "community": {
      "id": "uuid",
      "name": "memes",
      "displayName": "Memes",
      "description": "The best memes on Lambrk",
      "iconUrl": "https://cdn.example.com/icons/memes.png",
      "isPublic": true,
      "creatorId": "uuid",
      "createdAt": "2026-02-04T14:30:00.000Z"
    }
  }
}
```

---

#### GET `/api/communities/:name`
Get community details.

**Response (200):**
```json
{
  "success": true,
  "data": {
    "community": {
      "id": "uuid",
      "name": "memes",
      "displayName": "Memes",
      "description": "The best memes on Lambrk",
      "iconUrl": "https://cdn.example.com/icons/memes.png",
      "isPublic": true,
      "creator": {
        "id": "uuid",
        "username": "lambrk-abc123"
      },
      "postCount": 1250,
      "createdAt": "2026-02-04T14:30:00.000Z"
    }
  }
}
```

---

#### GET `/api/communities`
List/search communities.

**Query Parameters:**
- `search`: String (optional) - Search by name/description
- `sort`: String - "popular" (default), "new", "name"
- `cursor`: String (optional)
- `limit`: Number (optional) - Default 25, max 100

**Response (200):**
```json
{
  "success": true,
  "data": {
    "communities": [
      {
        "id": "uuid",
        "name": "memes",
        "displayName": "Memes",
        "description": "The best memes on Lambrk",
        "iconUrl": "https://cdn.example.com/icons/memes.png",
        "postCount": 1250,
        "createdAt": "2026-02-04T14:30:00.000Z"
      }
    ],
    "nextCursor": "cursor-string",
    "hasMore": true
  }
}
```

---

#### POST `/api/communities/:id/ban`
Ban user from community (creator only, requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Request Body:**
```json
{
  "userId": "uuid",
  "reason": "Spam"
}
```

**Response (200):**
```json
{
  "success": true,
  "message": "User banned from community"
}
```

---

### 4. Interactions Service (Port 4404)

#### POST `/api/votes`
Vote on post (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Request Body:**
```json
{
  "postId": "uuid",
  "voteType": 1  // 1 = upvote, -1 = downvote, 0 = remove vote
}
```

**Response (200):**
```json
{
  "success": true,
  "message": "Vote recorded",
  "data": {
    "postId": "uuid",
    "voteType": 1,
    "netScore": 141
  }
}
```

**Note:** Voting is toggle-based. Voting same type removes vote.

---

#### POST `/api/comments`
Create comment on post (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
Content-Type: multipart/form-data
```

**Form Data:**
- `postId`: String (required)
- `content`: String (required) - Max 1000 characters
- `parentId`: String (optional) - For threaded replies
- `image`: File (optional) - Image reply

**Response (201):**
```json
{
  "success": true,
  "message": "Comment created",
  "data": {
    "comment": {
      "id": "uuid",
      "content": "Great post!",
      "imageUrl": null,
      "userId": "uuid",
      "postId": "uuid",
      "parentId": null,
      "depth": 0,
      "upvotes": 0,
      "downvotes": 0,
      "netScore": 0,
      "createdAt": "2026-02-04T14:30:00.000Z",
      "user": {
        "id": "uuid",
        "username": "lambrk-abc123"
      }
    }
  }
}
```

---

#### GET `/api/comments/:postId`
Get comments for post.

**Query Parameters:**
- `sort`: String - "best" (default), "new", "old"
- `cursor`: String (optional)
- `limit`: Number (optional) - Default 50, max 200

**Response (200):**
```json
{
  "success": true,
  "data": {
    "comments": [
      {
        "id": "uuid",
        "content": "Great post!",
        "imageUrl": null,
        "user": {
          "id": "uuid",
          "username": "lambrk-abc123"
        },
        "upvotes": 15,
        "downvotes": 1,
        "netScore": 14,
        "depth": 0,
        "replies": [
          {
            "id": "uuid",
            "content": "I agree!",
            "user": {
              "id": "uuid",
              "username": "lambrk-xyz789"
            },
            "upvotes": 5,
            "downvotes": 0,
            "netScore": 5,
            "depth": 1,
            "createdAt": "2026-02-04T14:35:00.000Z"
          }
        ],
        "createdAt": "2026-02-04T14:30:00.000Z"
      }
    ],
    "nextCursor": "cursor-string",
    "hasMore": true
  }
}
```

---

#### POST `/api/comments/:id/vote`
Vote on comment (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Request Body:**
```json
{
  "voteType": 1  // 1 = upvote, -1 = downvote, 0 = remove vote
}
```

**Response (200):**
```json
{
  "success": true,
  "message": "Vote recorded",
  "data": {
    "commentId": "uuid",
    "voteType": 1,
    "netScore": 15
  }
}
```

---

#### POST `/api/saved`
Save/unsave post (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Request Body:**
```json
{
  "postId": "uuid"
}
```

**Response (200):**
```json
{
  "success": true,
  "message": "Post saved",
  "data": {
    "saved": true
  }
}
```

---

#### GET `/api/saved`
Get saved posts (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Query Parameters:**
- `cursor`: String (optional)
- `limit`: Number (optional) - Default 25, max 100

**Response:** Same format as `/api/posts/feed`

---

#### POST `/api/reports`
Report post (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Request Body:**
```json
{
  "postId": "uuid",
  "reason": "illegal",  // "illegal", "spam", "other"
  "description": "Contains illegal content"
}
```

**Response (201):**
```json
{
  "success": true,
  "message": "Report submitted. Thank you for helping keep Lambrk safe."
}
```

---

#### GET `/api/notifications`
Get user notifications (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Query Parameters:**
- `unreadOnly`: Boolean (optional) - Default false
- `cursor`: String (optional)
- `limit`: Number (optional) - Default 25, max 100

**Response (200):**
```json
{
  "success": true,
  "data": {
    "notifications": [
      {
        "id": "uuid",
        "type": "comment_reply",
        "content": "lambrk-xyz789 replied to your comment",
        "postId": "uuid",
        "commentId": "uuid",
        "isRead": false,
        "createdAt": "2026-02-04T14:30:00.000Z"
      }
    ],
    "unreadCount": 5,
    "nextCursor": "cursor-string",
    "hasMore": true
  }
}
```

---

#### POST `/api/notifications/:id/read`
Mark notification as read (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
```

**Response (200):**
```json
{
  "success": true,
  "message": "Notification marked as read"
}
```

---

### 5. Media Service (Port 4405)

#### POST `/api/media/upload`
Upload image/GIF (requires authentication).

**Headers:**
```
Authorization: Bearer <access_token>
Content-Type: multipart/form-data
```

**Form Data:**
- `file`: File (required) - Image or GIF (max 15MB)
- `type`: String (required) - "post", "community_icon"

**Response (201):**
```json
{
  "success": true,
  "data": {
    "url": "https://cdn.example.com/images/abc123.jpg",
    "thumbnailUrl": "https://cdn.example.com/images/abc123_thumb.jpg",
    "isGif": false,
    "width": 1920,
    "height": 1080,
    "fileSize": 524288
  }
}
```

---

## Error Responses

All errors follow this format:

```json
{
  "success": false,
  "error": "Error message description"
}
```

### Common HTTP Status Codes
- `400` - Bad Request (validation error)
- `401` - Unauthorized (missing/invalid token)
- `403` - Forbidden (insufficient permissions)
- `404` - Not Found
- `409` - Conflict (duplicate resource)
- `429` - Too Many Requests (rate limit exceeded)
- `500` - Internal Server Error

---

## Rate Limits

### Authentication Endpoints
- **Signup:** 10 requests per 15 minutes per IP
- **Login:** 10 requests per 15 minutes per IP
- **Recovery:** 5 requests per hour per IP
- **Token Regeneration:** 1 request per 24 hours per user

### Content Endpoints
- **Post Creation:** 10 posts per hour per user
- **Comment Creation:** 30 comments per hour per user
- **Voting:** 100 votes per minute per user
- **General API:** 100 requests per 15 minutes per IP

---

## Feed Algorithms

### Hot Algorithm
```
hotScore = (upvotes - downvotes) / ((age_in_hours + 2) ^ 1.5)
```
Balances popularity with recency.

### Trending Algorithm
```
trendingScore = (upvotes - downvotes) * (comments * 0.5) / (age_in_hours + 1)
```
Emphasizes engagement velocity.

---

## Privacy & Security

### What We Store
- Username (auto-generated or custom)
- Hashed password (bcrypt, 12 rounds)
- Hashed recovery token (SHA-256)
- Post/comment content and metadata
- Vote history (for preventing duplicate votes)

### What We DON'T Store
- Email addresses
- Phone numbers
- IP addresses (beyond rate limiting cache)
- Tracking cookies
- Analytics data

### Recovery Token Security
- Tokens are 64-character hex strings (256-bit entropy)
- Stored as SHA-256 hash in database
- Single-use for recovery (invalidated after use)
- New token generated after recovery
- Can be regenerated once per 24 hours

---

## Development Setup

### Prerequisites
- Node.js 20+
- PostgreSQL 15+
- npm or yarn

### Environment Variables
```env
# Database
DATABASE_URL=postgresql://user:password@localhost:5432/lambrk

# JWT
JWT_SECRET=your-secret-key-change-in-production
JWT_REFRESH_SECRET=your-refresh-secret-key
JWT_EXPIRES_IN=7d
JWT_REFRESH_EXPIRES_IN=30d

# Services
AUTH_SERVICE_PORT=4401
POSTS_SERVICE_PORT=4402
COMMUNITIES_SERVICE_PORT=4403
INTERACTIONS_SERVICE_PORT=4404
MEDIA_SERVICE_PORT=4405
GATEWAY_PORT=4400

# CORS
CORS_ORIGIN=http://localhost:3000

# Media Storage (Cloudinary example)
CLOUDINARY_CLOUD_NAME=your-cloud-name
CLOUDINARY_API_KEY=your-api-key
CLOUDINARY_API_SECRET=your-api-secret
```

### Quick Start
```bash
# Install dependencies
npm run install:all

# Setup database
npm run migrate:dev

# Start all services
npm run dev:all

# Or start individually
npm run dev:auth
npm run dev:posts
npm run dev:communities
npm run dev:interactions
npm run dev:media
npm run dev:gateway
```

---

## Testing

### Create Anonymous Account
```bash
curl -X POST http://localhost:4400/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{}'
```

### Login
```bash
curl -X POST http://localhost:4400/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "username": "lambrk-abc123",
    "password": "GeneratedP@ssw0rd123"
  }'
```

### Create Post
```bash
curl -X POST http://localhost:4400/api/posts \
  -H "Authorization: Bearer YOUR_ACCESS_TOKEN" \
  -F "image=@/path/to/image.jpg" \
  -F "caption=Check this out!" \
  -F "altText=Cool image" \
  -F "communityId=global"
```

---

## Support & Contributing

For issues, feature requests, or contributions, please visit the GitHub repository.

**License:** ISC

---

**Last Updated:** February 4, 2026
