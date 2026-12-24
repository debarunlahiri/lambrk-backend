# Lambrk Backend

One Node.js (Express, TypeScript) process and one PostgreSQL database (`lambrk`) serving the Lambrk Android app and website.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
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
| `ADMIN_*` | Optional admin limits; the account itself is in the database ([docs/ADMIN.md](docs/ADMIN.md)) |
| `CORS_ORIGIN`, `FRONTEND_URL`, `TRUST_PROXY` | Web client and proxy |

Keep `.env` and service account JSON files out of version control.

## Layout

| Folder | Holds |
| --- | --- |
| `src/modules/*` | One folder per feature, split into `routes/`, `controllers/`, `services/`, `repositories/` and `templates/` |
| `src/repositories` | Database queries for code outside the modules |
| `src/middleware` | Sign-in, age check, rate limits, security headers |
| `src/realtime` | WebSocket |
| `src/utils` | Encryption checks, privacy, karma, link previews |
| `prisma/schema.prisma` | The database, source of truth |
| `scripts/` | Database sync, checks and deployment |
| `docs/` | Current docs; `docs/archive/` holds old notes |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for what belongs in each layer.

## Tests

`npm test` for the unit tests; the API tests are described in [docs/CICD.md](docs/CICD.md#tests).

## Code style

Prettier (`.prettierrc.json`) and `.editorconfig`. Run `npm run format`, or `npm run format:check` to only report.

## Jobs while running

Feed ranking and karma every minute, unverified sign-up cleanup every six hours, expired story removal, and search embedding backfill.
