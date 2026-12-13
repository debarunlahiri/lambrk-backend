# Running Lambrk on a 512 MB AWS Lightsail instance

The backend is a single Node process (`dist/index.js`) and one PostgreSQL database, `lambrk`.
Memory budget: Node ~70 MB + V8 heap (capped at 256 MB) + Prisma engine ~40 MB + sharp/libvips while resizing.

## 1. Add swap (once). Lightsail 512 MB instances ship without it
```bash
sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
echo 'vm.swappiness=20' | sudo tee /etc/sysctl.d/99-swap.conf
```

## 2. PostgreSQL: keep it small (`/etc/postgresql/*/main/postgresql.conf`)
```
shared_buffers = 64MB
max_connections = 20
work_mem = 4MB
maintenance_work_mem = 32MB
effective_cache_size = 192MB
```
The API uses 5 connections (`PRISMA_CONNECTION_LIMIT`). Running Postgres on the same box is the biggest RAM cost; if
memory is still tight, use Lightsail's managed database instead.

## 3. Build once, run compiled JS (never `npm run dev` in production: ts-node-dev alone uses ~150 MB)
```bash
npm ci && npm run build       # builds dist/ (prisma generate + tsc)
npm run db:push               # creates/updates tables in the "lambrk" database
npm start                     # node --max-old-space-size=256 dist/index.js
```
`./run.sh --prod` does the same including the database checks. If the box is very small, build on your computer
or a bigger machine and copy `dist/` + `node_modules`, since `tsc` needs more RAM than the server does.

## 4. Keep it running (systemd)
```ini
# /etc/systemd/system/lambrk.service
[Unit]
Description=Lambrk API
After=network.target postgresql.service

[Service]
WorkingDirectory=/home/ubuntu/lambrk-backend
ExecStart=/usr/bin/node --max-old-space-size=256 dist/index.js
Environment=NODE_ENV=production
Restart=always
MemoryMax=420M

[Install]
WantedBy=multi-user.target
```
`sudo systemctl enable --now lambrk`

## What keeps memory and CPU low
- Uploads (up to 100 MB videos) are streamed to disk, never buffered in RAM.
- One Prisma pool, `sharp` limited to 1 thread with no cache, `firebase-admin` loaded only at the first Google sign-in.
- Images/videos are plain static files with 7-day caching and range requests; no per-request work.
- `GET /health` reports the process memory (`rss`) so you can watch it.

## Moving old data into the single database
`./scripts/merge-into-single-db.sh` (copies `lambrk_node` into `lambrk`, leaving the old one untouched).
