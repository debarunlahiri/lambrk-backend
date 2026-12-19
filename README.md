# Lambrk Backend

One Node.js (Express, TypeScript) process and one PostgreSQL database (`lambrk`) serving the Lambrk Android app and website.

## Documentation

- [API reference](docs/API.md)
- [End-to-end encryption](docs/ENCRYPTION.md)
- [Lightsail deployment](docs/LIGHTSAIL.md)
- [CI/CD](docs/CICD.md)

## Run

```bash
./run.sh
```

`./run.sh --prod` runs the production build; `./stop.sh` stops it. The port is `SERVER_PORT`, default 4400. `run.sh` also brings the database up to date with `prisma/schema.prisma` using `prisma db push`, which refuses changes that would lose data.

## Configuration (`.env`)

| Variables | For |
| --- | --- |
| `DATABASE_URL`, `POSTGRES_*` | Database |
| `JWT_SECRET`, `JWT_REFRESH_SECRET`, expiry settings | Sign-in tokens |
| `FIREBASE_*`, `FIREBASE_SERVICE_ACCOUNT_PATH` | Google sign-in and push |
| `SMTP_*`, `MAIL_*` | Verification email (empty `SMTP_HOST` logs emails instead) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Optional AI features |
| `GOOGLE_PLACES_API_KEY` | Place suggestions |
| `ADMIN_*` | Admin account and origins |
| `CORS_ORIGIN`, `FRONTEND_URL`, `TRUST_PROXY` | Web client and proxy |

Keep `.env` and service account JSON files out of version control.

## Layout

| Folder | Holds |
| --- | --- |
| `src/modules/*` | One folder per feature (auth, posts, messages, e2ee, safety and so on) |
| `src/middleware` | Sign-in, age check, rate limits, security headers |
| `src/realtime` | WebSocket |
| `src/utils` | Encryption checks, privacy, karma, link previews |
| `prisma/schema.prisma` | The database, source of truth |

## Jobs while running

Feed ranking and karma every minute, unverified sign-up cleanup every six hours, expired story removal, and search embedding backfill.
