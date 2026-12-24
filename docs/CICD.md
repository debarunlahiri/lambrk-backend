# CI/CD

`.github/workflows/ci-cd.yml` runs on every pull request and push to `main`.

1. **Test and build**: install, check formatting, typecheck, run the unit tests and the API tests against
   PostgreSQL, build, apply the Prisma schema to an empty database, start the API and check `/health`.
2. **Deploy** (pushes to `main` only): send the built `dist/` to the server over SSH, where
   `scripts/deploy.sh` moves the checkout to that commit, installs dependencies if they changed, backs up
   the database and syncs the schema if it changed, restarts the PM2 app and checks `/health`. If any step
   fails, the previous version is put back.

A schema change that would lose data is refused. Apply such a change by hand. A rollback keeps new columns.

To undo a release, revert the commit on `main`. Re-running an old workflow does not move the server back.

## Tests

```bash
npm test
```

The API tests empty the database they are given, so it must have `test` in its name. It is created if missing:

```bash
TEST_DATABASE_URL="postgresql://$(whoami)@localhost:5432/lambrk_test?schema=public" npm run test:integration
```

Both need Node 22 or newer. Email and push notifications are switched off while they run.

## One-time setup

Make a key used only for deploys (not the Lightsail key):

```bash
ssh-keygen -t ed25519 -N "" -C github-actions-deploy -f lambrk-deploy-key
```

On the server, install the script and allow the key to run only that script:

```bash
install -D -m 700 ~/lambrk-backend/scripts/deploy.sh ~/bin/lambrk-deploy   # or scp it there
echo 'command="/home/ubuntu/bin/lambrk-deploy",restrict <contents of lambrk-deploy-key.pub>' >> ~/.ssh/authorized_keys
```

In GitHub, under Settings → Environments → `production`, add these secrets:

| Secret | Value |
| --- | --- |
| `DEPLOY_HOST` | the server's static IP |
| `DEPLOY_USER` | `ubuntu` |
| `DEPLOY_SSH_KEY` | the whole private key file |
| `DEPLOY_KNOWN_HOSTS` | `<server IP> <contents of /etc/ssh/ssh_host_ed25519_key.pub on the server>` |

Limit the environment to the `main` branch. The Lightsail firewall must allow SSH (port 22) from
GitHub's runners.

`~/bin/lambrk-deploy` is a copy. After changing `scripts/deploy.sh`, install it again.
