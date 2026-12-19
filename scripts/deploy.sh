#!/usr/bin/env bash
# Production deploy, run on the server by GitHub Actions over SSH.
#
#   stdin                  dist.tar.gz, built by the CI job
#   SSH_ORIGINAL_COMMAND   the commit to deploy (or $1 when run by hand)
#
# Installed as ~/bin/lambrk-deploy and set as the forced command of the deploy key, so that key can do
# nothing else. It is a copy: after changing this file, install it on the server again (docs/CICD.md).
set -euo pipefail

APP_DIR="${APP_DIR:-$HOME/lambrk-backend}"
PM2_APP="${PM2_APP:-lambrk-backend}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/lambrk-db-backups}"
# The git remote pointing at GitHub on the server.
REMOTE="${REMOTE:-origin}"

log() { echo "[deploy] $*"; }
die() { log "ERROR: $*" >&2; exit 1; }

env_value() {
  grep -m1 -E "^$1=" "$APP_DIR/.env" 2>/dev/null | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true
}

healthy() {
  local port
  port="$(env_value SERVER_PORT)"
  for _ in $(seq 1 "${HEALTH_TRIES:-30}"); do
    curl -fsS -m 3 "http://127.0.0.1:${port:-4400}/health" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

install_if_changed() { # from to
  if [ ! -d node_modules ] || ! git diff --quiet "$1" "$2" -- package.json package-lock.json; then
    log "Installing dependencies"
    npm ci --no-audit --no-fund
  fi
}

# Only when the schema differs: dump the database first, then add the new tables and columns.
# sync-db.js never accepts data loss, so a destructive change stops the deploy here.
sync_database() {
  local stamp=node_modules/.lambrk-schema-hash url
  if [ "$(sha256sum prisma/schema.prisma | cut -d' ' -f1)" != "$(cat "$stamp" 2>/dev/null || true)" ]; then
    url="$(env_value DATABASE_URL)"
    if [ -n "$url" ] && command -v pg_dump >/dev/null; then
      mkdir -p "$BACKUP_DIR" && chmod 700 "$BACKUP_DIR" || return 1
      log "Backing up the database"
      (umask 077 && pg_dump "${url%%\?*}" | gzip > "$BACKUP_DIR/$(date -u +%Y%m%dT%H%M%SZ).sql.gz") || return 1
      ls -1t "$BACKUP_DIR"/*.sql.gz | tail -n +6 | xargs -r rm -f
    fi
  fi
  node scripts/sync-db.js
}

main() {
  local sha="${SSH_ORIGINAL_COMMAND:-${1:-}}"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "Expected a full commit id"

  exec 9>"$HOME/.lambrk-deploy.lock"
  flock -w 600 9 || die "Another deploy is still running"

  cd "$APP_DIR"
  git diff --quiet HEAD || die "Tracked files were edited on the server. Commit or discard them first."

  local previous
  previous="$(git rev-parse HEAD)"
  git fetch --quiet "$REMOTE" main
  git merge-base --is-ancestor "$sha" "$REMOTE/main" || die "$sha is not on main"
  # Re-running an old workflow must not move production backwards. To undo a change, revert it on main.
  if [ "$sha" != "$previous" ] && git merge-base --is-ancestor "$sha" "$previous"; then
    log "The server already has a newer commit; nothing to do"
    exit 0
  fi

  work="$(mktemp -d "$APP_DIR/.deploy.XXXXXX")"
  trap 'rm -rf "$work"' EXIT
  tar xzf - -C "$work"
  [ -f "$work/dist/index.js" ] || die "The upload has no dist/index.js"

  log "Updating ${previous:0:7} -> ${sha:0:7}"
  rm -rf dist.previous
  [ -d dist ] && cp -a dist dist.previous

  # Chained with && because bash ignores "set -e" inside an if condition.
  if ! { git merge --ff-only --quiet "$sha" &&
    install_if_changed "$previous" "$sha" &&
    sync_database &&
    rm -rf dist && mv "$work/dist" dist; }; then
    rollback "$previous" "$sha"
    die "Deploy failed; the previous version was restored"
  fi

  pm2 restart "$PM2_APP" >/dev/null
  if ! healthy; then
    pm2 logs "$PM2_APP" --lines 30 --nostream || true
    rollback "$previous" "$sha"
    die "The new version did not answer /health; the previous version was restored"
  fi
  # Once ever, and only after the new version is up: nothing is deleted by a deploy that rolls back.
  node scripts/e2ee-clear-old-chats.js || log "WARNING: old chats were not cleared; run 'node scripts/e2ee-clear-old-chats.js' by hand"
  log "Deployed ${sha:0:7}"
}

# Puts the code back. New database columns stay: the previous code ignores them.
rollback() { # previous failed
  log "Rolling back to ${1:0:7}"
  git reset --hard --quiet "$1"
  if [ -d dist.previous ]; then rm -rf dist && cp -a dist.previous dist; fi
  install_if_changed "$2" "$1"
  npx prisma generate >/dev/null
  pm2 restart "$PM2_APP" >/dev/null
  healthy || log "WARNING: the previous version is not answering either; check 'pm2 logs $PM2_APP'"
}

# Everything is read before it runs, so replacing this file during a deploy is harmless.
main "$@"; exit
