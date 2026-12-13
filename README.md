# Lambrk Backend - Privacy-First Image/GIF Social Network

> **Architecture (v3):** one Node process and one PostgreSQL database (`lambrk`). Code lives in `src/modules/{auth,posts,communities,interactions,media,admin}`; same URLs and port (4400) as before. Run `./run.sh` (dev) or `./run.sh --prod`; see [docs/LIGHTSAIL.md](docs/LIGHTSAIL.md) for the 512 MB Lightsail setup.


A modern microservices-based backend for Lambrk - a privacy-first, Reddit-like social network focused exclusively on image/GIF posts with anonymous authentication.

## 📚 Documentation

- **[Quick Start Guide](./QUICK_SETUP_GUIDE.md)** - Get up and running in 5 minutes
- **[API Documentation](./LAMBRK_API_DOCUMENTATION.md)** - Complete API reference with all endpoints
- **[Implementation Status](./IMPLEMENTATION_STATUS.md)** - Current development progress and next steps

## Table of Contents

- [Architecture](#architecture)
- [Features](#features)
- [Services](#services)
- [Prerequisites](#prerequisites)
- [Quick Setup](#quick-setup)
- [Environment Variables](#environment-variables)
- [Database Setup](#database-setup)
- [Running the Services](#running-the-services)
- [Docker Setup](#docker-setup)
- [Project Structure](#project-structure)

## Architecture

The project follows a microservices architecture with 6 specialized services:

- **API Gateway** (Port 4400): Request routing and rate limiting
- **Auth Service** (Port 4401): Anonymous authentication with recovery tokens
- **Posts Service** (Port 4402): Image/GIF posts with feed algorithms
- **Communities Service** (Port 4403): Community management and moderation
- **Interactions Service** (Port 4404): Votes, comments, saves, notifications, reports
- **Media Service** (Port 4405): Image upload and optimization
- **Shared Package**: Common utilities and middleware
- **PostgreSQL Database**: Shared database with Prisma ORM

## Features

### Privacy-First Authentication
- **Anonymous Accounts**: No email/phone required, auto-generated credentials
- **Recovery Tokens**: 64-char hex tokens shown only once with QR codes
- **JWT Tokens**: Access (7d) + Refresh (30d) with secure cookies
- **Password Recovery**: Single-use recovery tokens with automatic regeneration

### Content Types
- **Images**: High-quality image posts with automatic optimization
- **GIFs**: Animated GIF support with thumbnail generation
- **Captions**: Optional text captions (max 500 characters)
- **Alt Text**: Required accessibility descriptions for all images

### User Interactions
- **Toggle Voting**: Upvote/downvote system for posts and comments
- **Threaded Comments**: Nested comments with image replies
- **Save Posts**: Personal collection of saved content
- **Notifications**: Reply notifications and mentions
- **Reports**: Content reporting for illegal material
- **Communities**: User-created communities with moderation tools

### Feed Algorithms
- **Hot Feed**: `(upvotes - downvotes) / ((age_hours + 2) ^ 1.5)`
- **New Feed**: Chronological post ordering
- **Trending**: Time-based trending with engagement weighting
- **Community Feeds**: Filtered content by community

### Technical Features
- Microservices architecture for scalability
- TypeScript for type safety
- PostgreSQL with materialized views
- Rate limiting and DDoS protection
- Docker support for easy deployment
- Comprehensive API documentation

## Services

1. **API Gateway** (Port 4400) - Request routing and rate limiting
2. **Auth Service** (Port 4401) - Anonymous authentication with recovery tokens
3. **Posts Service** (Port 4402) - Image/GIF posts and feed algorithms
4. **Communities Service** (Port 4403) - Community management and moderation
5. **Interactions Service** (Port 4404) - Votes, comments, saves, notifications
6. **Media Service** (Port 4405) - Image upload and optimization

## Prerequisites

- Node.js 20+ and npm
- PostgreSQL 15+
- Docker and Docker Compose (recommended)

## Quick Setup

For detailed setup instructions, see [QUICK_SETUP_GUIDE.md](./QUICK_SETUP_GUIDE.md).

```bash
# 1. Install all dependencies
npm run install:all

# 2. Generate Prisma client and run migrations
npx prisma generate
npm run migrate:dev

# 3. Start all services
npm run dev:all

# 4. Test anonymous account creation
curl -X POST http://localhost:4400/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{}'
```

## Detailed Setup

### 1. Clone and Install Dependencies

```bash
# Install all dependencies (root and all services)
npm run install:all
```

### 2. Environment Configuration

Copy the example environment files and configure them:

```bash
# Root level
cp .env.example .env

# Auth service
cp services/auth-service/.env.example services/auth-service/.env

# Video service
cp services/video-service/.env.example services/video-service/.env

# Gateway
cp gateway/.env.example gateway/.env
```

### 3. Database Setup

Start PostgreSQL database:

```bash
# Using Docker Compose
docker-compose up postgres -d

# Or use your local PostgreSQL instance
```

### 4. Run Migrations

```bash
# Build shared package first
cd shared
npm run build

# Run auth service migrations
cd ../services/auth-service
npm run build
npm run migrate

# Run video service migrations
cd ../video-service
npm run build
npm run migrate
```

### 5. Start Services

```bash
# From root directory - start all services concurrently
npm run dev:all

# Or start individually:
npm run dev:auth      # Auth service on port 4401
npm run dev:video     # Video service on port 4402
npm run dev:gateway   # API Gateway on port 4400
```

## Environment Variables

### Root `.env`

```env
POSTGRES_HOST=localhost
POSTGRES_PORT=5432
POSTGRES_USER=lambrk_user
POSTGRES_PASSWORD=lambrk_password
POSTGRES_DB=lambrk

JWT_SECRET=your-super-secret-jwt-key-change-in-production
JWT_EXPIRES_IN=7d
JWT_REFRESH_SECRET=your-super-secret-refresh-key-change-in-production
JWT_REFRESH_EXPIRES_IN=30d

GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret
GOOGLE_CALLBACK_URL=http://localhost:4401/api/auth/google/callback

AUTH_SERVICE_PORT=4401
VIDEO_SERVICE_PORT=4402
GATEWAY_PORT=4400

AUTH_SERVICE_URL=http://localhost:4401
VIDEO_SERVICE_URL=http://localhost:4402

CORS_ORIGIN=http://localhost:4400
```

## Database Setup

The database uses PostgreSQL with the following schema:

### Users Table
- `id` (UUID, Primary Key)
- `username` (VARCHAR, Unique)
- `email` (VARCHAR, Unique)
- `password` (VARCHAR, Hashed)
- `google_id` (VARCHAR, Unique, Nullable)
- `first_name`, `last_name`, `avatar` (VARCHAR/TEXT)
- `created_at`, `updated_at` (TIMESTAMP)

### Videos Table
- `id` (UUID, Primary Key)
- `title` (VARCHAR)
- `description` (TEXT)
- `url` (TEXT)
- `thumbnail_url` (TEXT)
- `duration` (INTEGER)
- `user_id` (UUID, Foreign Key to users)
- `views`, `likes` (INTEGER)
- `status` (VARCHAR: 'draft', 'published', 'processing')
- `created_at`, `updated_at` (TIMESTAMP)

## Running the Services

### Development Mode

```bash
# Start all services
npm run dev:all

# Individual services
cd services/auth-service && npm run dev
cd services/video-service && npm run dev
cd gateway && npm run dev
```

### Production Mode

```bash
# Build all services
npm run build

# Start services
cd services/auth-service && npm start
cd services/video-service && npm start
cd gateway && npm start
```

## API Documentation

For complete API documentation with detailed request/response examples, error codes, and data models, see **[API_DOCUMENTATION.md](./API_DOCUMENTATION.md)**.

### Quick Reference

**Base URLs:**
- API Gateway: `http://localhost:4400`
- Auth Service: `http://localhost:4401`
- Video Service: `http://localhost:4402`

**Authentication:**
Include JWT token in Authorization header:
```
Authorization: Bearer <access_token>
```

**Main Endpoints:**

**Auth Service:**
- `POST /api/auth/signup` - User registration
- `POST /api/auth/signin` - User login
- `POST /api/auth/refresh-token` - Refresh access token
- `GET /api/auth/profile` - Get user profile (requires auth)
- `GET /api/auth/google` - Google OAuth login

**Video Service:**
- `GET /api/videos` - Get all videos
- `GET /api/videos/my-videos` - Get user's videos (requires auth)
- `GET /api/videos/:id` - Get video by ID
- `POST /api/videos` - Create video (requires auth)
- `PUT /api/videos/:id` - Update video (requires auth)
- `DELETE /api/videos/:id` - Delete video (requires auth)
- `POST /api/videos/:id/views` - Increment views
- `POST /api/videos/:id/likes` - Increment likes

For detailed API documentation including request/response examples, validation rules, and error codes, please refer to [API_DOCUMENTATION.md](./API_DOCUMENTATION.md).


## Docker Setup

### Using Docker Compose

Start all services with Docker:

```bash
docker-compose up -d
```

This will start:
- PostgreSQL database
- Auth service
- Video service
- API Gateway

### Individual Docker Containers

Build and run individual services:

```bash
# Auth service
cd services/auth-service
docker build -t lambrk-auth-service .
docker run -p 4401:4401 lambrk-auth-service

# Video service
cd services/video-service
docker build -t lambrk-video-service .
docker run -p 4402:4402 lambrk-video-service

# Gateway
cd gateway
docker build -t lambrk-gateway .
docker run -p 4400:4400 lambrk-gateway
```

## Project Structure

```
lambrk-backend/
├── shared/                    # Shared utilities and types
│   ├── src/
│   │   ├── database/         # PostgreSQL connection pool
│   │   ├── utils/           # JWT, password hashing, errors
│   │   └── middleware/      # Auth & error handling middleware
│   └── package.json
├── services/
│   ├── auth-service/        # Authentication microservice
│   │   ├── src/
│   │   │   ├── models/      # User model
│   │   │   ├── queries/     # Database queries
│   │   │   ├── services/    # Auth business logic
│   │   │   ├── controllers/ # Request handlers
│   │   │   ├── routes/      # API routes
│   │   │   ├── config/      # Database & Passport config
│   │   │   └── migrations/  # Database migrations
│   │   └── package.json
│   └── video-service/       # Video microservice
│       ├── src/
│       │   ├── models/      # Video model
│       │   ├── queries/     # Database queries
│       │   ├── services/    # Video business logic
│       │   ├── controllers/ # Request handlers
│       │   ├── routes/      # API routes
│       │   ├── config/      # Database config
│       │   └── migrations/  # Database migrations
│       └── package.json
├── gateway/                  # API Gateway
│   ├── src/
│   │   └── index.ts         # Proxy middleware
│   └── package.json
├── docker-compose.yml        # Docker orchestration
├── package.json              # Root workspace config
└── README.md                 # This file
```

## Development

### Building the Project

```bash
# Build all services
npm run build

# Build individual service
cd services/auth-service && npm run build
```

### Running Migrations

```bash
# Auth service
cd services/auth-service
npm run build
npm run migrate

# Video service
cd services/video-service
npm run build
npm run migrate
```

### Testing

```bash
# Run tests for all services
npm test
```

## License

ISC

