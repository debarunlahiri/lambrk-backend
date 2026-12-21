> **Outdated.** This describes an earlier design (separate services). Use [the API reference](docs/API.md), [encryption](docs/ENCRYPTION.md) and the [README](README.md).

# Lambrk Backend - Quick Setup Guide

## 🚀 Quick Start

### Prerequisites
- Node.js 20+
- PostgreSQL 15+
- npm or yarn

### 1. Install Dependencies
```bash
# Install all dependencies (root and all services)
npm run install:all
```

### 2. Environment Setup
```bash
# Copy environment files
cp .env.example .env
cp services/auth-service/.env.example services/auth-service/.env
cp services/posts-service/.env.example services/posts-service/.env
cp services/communities-service/.env.example services/communities-service/.env
cp services/interactions-service/.env.example services/interactions-service/.env
cp services/media-service/.env.example services/media-service/.env
cp gateway/.env.example gateway/.env
```

### 3. Database Setup
```bash
# Generate Prisma client
npx prisma generate

# Run database migrations
npm run migrate:dev

# (Optional) Create seed data
npx prisma db seed
```

### 4. Start All Services
```bash
# Start all microservices
npm run dev:all
```

### 5. Test the API
```bash
# Test health endpoint
curl http://localhost:4400/health

# Create anonymous account
curl -X POST http://localhost:4400/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{}'
```

## 📁 Project Structure

```
lambrk-backend/
├── services/
│   ├── auth-service/          # Anonymous authentication
│   ├── posts-service/         # Image/GIF posts & feeds
│   ├── communities-service/   # Community management
│   ├── interactions-service/  # Votes, comments, saves
│   └── media-service/         # Image upload & optimization
├── gateway/                   # API Gateway (port 4400)
├── shared/                    # Shared utilities
├── prisma/                    # Database schema & migrations
└── docs/                      # Documentation
```

## 🔧 Service Ports

- **API Gateway**: 4400
- **Auth Service**: 4401
- **Posts Service**: 4402
- **Communities Service**: 4403
- **Interactions Service**: 4404
- **Media Service**: 4405

## 📝 Environment Variables

### Required Variables
```env
# Database
DATABASE_URL=postgresql://user:password@localhost:5432/lambrk

# JWT
JWT_SECRET=your-super-secret-jwt-key
JWT_REFRESH_SECRET=your-super-secret-refresh-key

# Service Ports
AUTH_SERVICE_PORT=4401
POSTS_SERVICE_PORT=4402
COMMUNITIES_SERVICE_PORT=4403
INTERACTIONS_SERVICE_PORT=4404
MEDIA_SERVICE_PORT=4405
GATEWAY_PORT=4400

# CORS
CORS_ORIGIN=http://localhost:3000
```

### Optional Variables
```env
# Media Storage (Cloudinary)
CLOUDINARY_CLOUD_NAME=your-cloud-name
CLOUDINARY_API_KEY=your-api-key
CLOUDINARY_API_SECRET=your-api-secret
```

## 🧪 Testing

### Create Anonymous Account
```bash
curl -X POST http://localhost:4400/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"customUsername": "my-username"}'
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
# First get your access token from login response
ACCESS_TOKEN="your-access-token-here"

curl -X POST http://localhost:4400/api/posts \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -F "image=@/path/to/your/image.jpg" \
  -F "caption=Check out this cool image!" \
  -F "altText=A beautiful sunset over mountains" \
  -F "communityId=global"
```

### Get Feed
```bash
curl -X GET "http://localhost:4400/api/posts/feed?sort=hot&limit=10"
```

## 🔍 API Documentation

See [LAMBRK_API_DOCUMENTATION.md](./LAMBRK_API_DOCUMENTATION.md) for complete API reference.

## 🐛 Troubleshooting

### Common Issues

1. **Port Already in Use**
   ```bash
   # Find process using port
   lsof -i :4400
   
   # Kill process
   kill -9 <PID>
   ```

2. **Database Connection Failed**
   ```bash
   # Check PostgreSQL is running
   pg_isready
   
   # Verify connection string
   psql "postgresql://user:password@localhost:5432/lambrk"
   ```

3. **Prisma Client Not Generated**
   ```bash
   npx prisma generate
   ```

4. **Migration Failed**
   ```bash
   # Reset database (WARNING: deletes all data)
   npx prisma migrate reset
   
   # Re-run migrations
   npm run migrate:dev
   ```

### Development Tips

- Use `npm run dev:auth` to start only auth service for faster debugging
- Check service logs for detailed error messages
- Use Prisma Studio to inspect database: `npx prisma studio`
- All services auto-restart on file changes during development

## 🚀 Production Deployment

### Build All Services
```bash
npm run build
```

### Start Production Services
```bash
# Using PM2 (recommended)
pm2 start ecosystem.config.js

# Or manually
npm start
```

### Environment Setup for Production
- Use strong, unique JWT secrets
- Configure proper database connection
- Set up media storage (Cloudinary/S3)
- Configure CORS for your domain
- Set up proper logging and monitoring

## 📚 Additional Resources

- [API Documentation](./LAMBRK_API_DOCUMENTATION.md)
- [Implementation Status](./IMPLEMENTATION_STATUS.md)
- [Prisma Documentation](https://www.prisma.io/docs)
- [Express.js Documentation](https://expressjs.com/)

## 🆘 Support

For issues, feature requests, or questions:
1. Check the troubleshooting section above
2. Review the API documentation
3. Check GitHub issues
4. Contact the development team

---

**Happy coding with Lambrk! 🎉**
