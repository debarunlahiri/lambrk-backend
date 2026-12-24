/**
 * The API over HTTP against a real, empty PostgreSQL database named by TEST_DATABASE_URL.
 * Everything in that database is deleted. Email and push are switched off.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ChildProcess, execFileSync, spawn } from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PrismaClient } from '@prisma/client';

const url = process.env.TEST_DATABASE_URL ?? '';
// A wrong address here would wipe real data, so the database has to say it is for tests.
if (!/\/[^/?]*test[^/?]*(\?|$)/.test(url))
  throw new Error('Set TEST_DATABASE_URL to a database with "test" in its name');

// This file runs from .test-build/test/integration.
const root = path.resolve(__dirname, '../../..');
const port = 4000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'lambrk-test-'));
// An unusable key file: without it the app would fall back to the real one and could push to real phones.
const noPush = path.join(scratch, 'no-firebase.json');
fs.writeFileSync(noPush, '{}');

const env = {
  ...process.env,
  DATABASE_URL: url,
  SERVER_PORT: String(port),
  JWT_SECRET: 'test-secret',
  JWT_REFRESH_SECRET: 'test-refresh-secret',
  ADMIN_JWT_SECRET: 'test-admin-secret',
  SMTP_HOST: '',
  GEMINI_API_KEY: '',
  FIREBASE_SERVICE_ACCOUNT_PATH: noPush,
  ADMIN_UPLOAD_DIR: path.join(scratch, 'admin'),
  UPLOAD_DIR: path.join(scratch, 'media'),
  CHAT_UPLOAD_DIR: path.join(scratch, 'chat'),
  SAFETY_UPLOAD_DIR: path.join(scratch, 'safety'),
};

const db = new PrismaClient({ datasources: { db: { url } } });
const admin = { email: 'admin@test.example', password: 'test-admin-password' };
const WEB = 'http://admin.test.example';
let server: ChildProcess;
let log = '';

async function call(
  method: string,
  route: string,
  body?: unknown,
  token?: string,
  headers: Record<string, string> = {},
) {
  const res = await fetch(base + route, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json: any = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, headers: res.headers, body: json };
}

/** The six digits from the newest email to [to], which is only written to the log. */
async function emailedCode(to: string) {
  for (let i = 0; i < 50; i++) {
    const mail = log
      .split('[mail] ')
      .reverse()
      .find((m) => m.includes(`To: ${to}`));
    const code = mail?.match(/\b\d{6}\b/)?.[0];
    if (code) return code;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`No code was sent to ${to}`);
}

async function newAccount(username: string) {
  const email = `${username}@test.example`;
  const password = 'correct horse battery';
  const registered = await call('POST', '/api/auth/register', { username, email, password, dateOfBirth: '1990-01-01' });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  const verified = await call('POST', '/api/auth/verify-email', { username, code: await emailedCode(email) });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  return { id: verified.data.user.id, username, email, password, token: verified.data.accessToken as string };
}

const chatKey = () =>
  generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    .publicKey.export({ type: 'spki', format: 'der' })
    .toString('base64');

before(async () => {
  execFileSync('npx', ['prisma', 'db', 'push', '--force-reset', '--skip-generate'], { cwd: root, env, stdio: 'pipe' });
  execFileSync('node', ['scripts/set-admin.js'], {
    cwd: root,
    env,
    input: `${admin.email}\n${admin.password}\n${WEB}\n`,
  });
  // Started away from the repository, so no setting from a developer's .env reaches it.
  server = spawn('node', [path.resolve(__dirname, '../../src/index.js')], { cwd: scratch, env });
  server.stdout!.on('data', (d) => (log += d));
  server.stderr!.on('data', (d) => (log += d));
  for (let i = 0; ; i++) {
    if (
      await fetch(`${base}/health`).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    if (i > 150 || server.exitCode !== null) throw new Error(`The server did not start:\n${log}`);
    await new Promise((r) => setTimeout(r, 200));
  }
});

after(async () => {
  server?.kill();
  await db.$disconnect();
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe('admin', () => {
  let token = '';

  test('signs in with the account set by the script, and not with a wrong password', async () => {
    assert.equal((await call('POST', '/api/admin/login', { email: admin.email, password: 'wrong' })).status, 401);
    const ok = await call('POST', '/api/admin/login', admin);
    assert.equal(ok.status, 200);
    token = ok.data.accessToken;
  });

  test('answers browsers only from the addresses kept in the database', async () => {
    const preflight = (origin: string) =>
      call('OPTIONS', '/api/admin/users', undefined, undefined, {
        Origin: origin,
        'Access-Control-Request-Method': 'GET',
      });
    assert.equal((await preflight(WEB)).headers.get('access-control-allow-origin'), WEB);
    assert.equal((await preflight('http://elsewhere.example')).headers.get('access-control-allow-origin'), null);
  });

  test('is closed to people', async () => {
    const user = await newAccount('outsider');
    for (const route of ['/api/admin/users', `/api/admin/users/${user.id}`, '/api/admin/settings']) {
      assert.equal((await call('GET', route)).status, 401, route);
      assert.equal((await call('GET', route, undefined, user.token)).status, 401, route);
    }
  });

  test('lists, filters and shows accounts without their secrets', async () => {
    const user = await newAccount('findme');
    const found = await call('GET', '/api/admin/users?user=findm&sort=joined', undefined, token);
    assert.equal(found.data.total, 1);
    assert.equal((await call('GET', '/api/admin/users?q=%25', undefined, token)).data.total, 0);
    const detail = await call('GET', `/api/admin/users/${user.id}`, undefined, token);
    assert.equal(detail.status, 200);
    for (const secret of ['password', 'recoveryToken', 'recoveryTokenHash', 'dateOfBirth', 'firebaseUid']) {
      assert.equal(secret in detail.data, false, secret);
    }
    for (const kind of ['posts', 'comments', 'reports', 'flags', 'security', 'crashes']) {
      assert.equal(
        (await call('GET', `/api/admin/users/${user.id}/activity/${kind}`, undefined, token)).status,
        200,
        kind,
      );
    }
  });

  test('a ban needs a reason and stops the account signing in', async () => {
    const user = await newAccount('troublemaker');
    assert.equal((await call('POST', `/api/admin/users/${user.id}/ban`, { banned: true }, token)).status, 400);
    const banned = await call('POST', `/api/admin/users/${user.id}/ban`, { banned: true, reason: 'spam' }, token);
    assert.equal(banned.status, 200);
    const login = await call('POST', '/api/auth/login', { username: user.username, password: user.password });
    assert.notEqual(login.status, 200);
  });
});

describe('chat key reset', () => {
  test('replacing a key needs the emailed code, and others are told', async () => {
    const me = await newAccount('keyholder');
    const friend = await newAccount('keyfriend');
    const save = (publicKey: string, resetToken?: string) =>
      call('PUT', '/api/e2ee/keys/me', { publicKey, backup: null, resetToken }, me.token);
    assert.equal((await save(chatKey())).status, 200);
    const chat = await call('POST', '/api/conversations/direct', { username: friend.username }, me.token);
    const chatId = chat.data?.conversation?.id;
    assert.ok(chatId, JSON.stringify(chat.body));

    const next = chatKey();
    assert.equal((await save(next)).status, 403, 'a signed-in session alone is not enough');

    // The sign-up code was a moment ago, and codes are spaced a minute apart.
    await db.emailOtp.deleteMany({ where: { userId: me.id } });
    assert.equal((await call('POST', '/api/e2ee/keys/me/reset', {}, me.token)).status, 200);
    const code = await emailedCode(me.email);
    const wrong = code === '000000' ? '111111' : '000000';
    assert.notEqual((await call('POST', '/api/e2ee/keys/me/reset/verify', { code: wrong }, me.token)).status, 200);
    const verified = await call('POST', '/api/e2ee/keys/me/reset/verify', { code }, me.token);
    assert.equal(verified.status, 200, JSON.stringify(verified.body));

    assert.equal((await save(next, verified.data.token)).status, 200);
    assert.equal((await save(chatKey(), verified.data.token)).status, 403, 'a pass is good for one replacement');

    const seen = await call('GET', `/api/e2ee/conversations/${chatId}`, undefined, friend.token);
    assert.deepEqual(
      seen.data.keyChanges.map((c: any) => c.userId),
      [me.id],
    );
  });
});

describe('API keys', () => {
  test('reach only what is external and on the key, only to read, until revoked', async () => {
    const token = (await call('POST', '/api/admin/login', admin)).data.accessToken;
    const made = await call('POST', '/api/admin/api-keys', { name: 'partner', scopes: ['posts'] }, token);
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const { id, key } = made.data;
    const get = (route: string, headers: Record<string, string> = { 'X-API-Key': key }) =>
      call('GET', route, undefined, undefined, headers);

    assert.equal((await get('/api/posts/feed')).status, 403, 'everything starts internal');
    await call('POST', '/api/admin/apis/posts', { external: true }, token);
    await call('POST', '/api/admin/apis/search', { external: true }, token);
    assert.equal((await get('/api/posts/feed')).status, 200);
    assert.equal((await get('/api/search?q=a')).status, 403, 'not on this key');
    assert.equal((await get('/api/conversations')).status, 403);
    assert.equal((await get('/api/posts/feed', { 'X-API-Key': 'lk_made-up' })).status, 401);
    assert.equal((await call('POST', '/api/posts', {}, undefined, { 'X-API-Key': key })).status, 403);

    const listed = await call('GET', '/api/admin/api-keys', undefined, token);
    assert.equal(JSON.stringify(listed.body).includes(key), false, 'the key can not be read back');
    assert.equal((await call('POST', `/api/admin/api-keys/${id}/revoke`, {}, token)).status, 200);
    assert.equal((await get('/api/posts/feed')).status, 401);
  });
});

describe('announcements by key', () => {
  test('need a key that may send them, and the API opened', async () => {
    const token = (await call('POST', '/api/admin/login', admin)).data.accessToken;
    const keyFor = async (scope: string) =>
      (await call('POST', '/api/admin/api-keys', { name: scope, scopes: [scope] }, token)).data.key as string;
    const send = (key?: string) =>
      call('POST', '/api/external/announcements', { title: '' }, undefined, key ? { 'X-API-Key': key } : {});
    const sender = await keyFor('announcements');

    assert.equal((await send()).status, 401);
    assert.equal((await send(sender)).status, 403, 'not opened yet');
    await call('POST', '/api/admin/apis/announcements', { external: true }, token);
    assert.equal((await send(await keyFor('posts'))).status, 403, 'not on that key');
    // Reaches the sender, which refuses the empty title before anything is pushed.
    assert.equal((await send(sender)).status, 400);
  });
});

describe('sign-up', () => {
  test('keeps an optional gender, and ignores what is not a choice', async () => {
    for (const [username, gender, kept] of [
      ['chose', 'NONBINARY', 'NONBINARY'],
      ['odd_one', 'ROBOT', null],
    ] as const) {
      const body = { username, email: `${username}@test.example`, password: 'correct horse battery', gender };
      const made = await call('POST', '/api/auth/register', { ...body, dateOfBirth: '1990-01-01' });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      assert.equal((await db.user.findUnique({ where: { username } }))?.gender, kept);
    }
  });
});

describe('server files', () => {
  test('every stored file is listed, and private ones have no address', async () => {
    const token = (await call('POST', '/api/admin/login', admin)).data.accessToken;
    fs.writeFileSync(path.join(scratch, 'media', 'images', 'photo.jpg'), 'x'.repeat(2000));
    fs.writeFileSync(path.join(scratch, 'chat', 'secret.bin'), 'x');
    fs.writeFileSync(path.join(scratch, 'media', 'tmp', 'half.mp4'), 'x');
    const list = async (query = '') => (await call('GET', `/api/admin/files?${query}`, undefined, token)).data;

    const all = await list('sort=size&dir=desc');
    assert.deepEqual(
      all.files.map((f: any) => f.id),
      ['media/images/photo.jpg', 'chat/secret.bin'],
    );
    assert.equal(all.totalSize, 2001);
    assert.equal(all.files[0].url, '/uploads/images/photo.jpg');
    assert.equal(all.files[1].url, null);
    assert.equal((await list('folder=chat')).total, 1);
    assert.equal((await list('type=image&sizeMin=2')).total, 1);
    assert.equal((await list('q=nothing-like-this')).total, 0);
    assert.equal((await call('GET', '/api/admin/files')).status, 401);
  });
});

describe('child safety report attachments', () => {
  const send = async (details: string, type: string, count: number) => {
    const form = new FormData();
    form.append('details', details);
    for (let i = 0; i < count; i++) form.append('files', new Blob(['seen here'], { type }), `note-${i}.txt`);
    const res = await fetch(`${base}/api/safety/report`, { method: 'POST', body: form });
    return res.status;
  };
  const stored = () => fs.readdirSync(path.join(scratch, 'safety')).length;

  test('are kept privately, and only an admin can download them', async () => {
    assert.equal(await send('too short', 'text/plain', 1), 400);
    assert.equal(await send('A long enough account of it', 'application/zip', 1), 400);
    assert.equal(await send('A long enough account of it', 'text/plain', 6), 400);
    assert.equal(stored(), 0, 'nothing is left from a refused report');
    assert.equal(await send('A long enough account of it', 'text/plain', 2), 201);
    assert.equal(stored(), 2);

    const token = (await call('POST', '/api/admin/login', admin)).data.accessToken;
    const list = await call('GET', '/api/admin/reports/safety', undefined, token);
    const files = list.data.reports[0].attachments;
    assert.equal(files.length, 2);
    assert.equal('storedName' in files[0], false);
    const route = `${base}/api/admin/reports/safety/files/${files[0].id}`;
    assert.equal((await fetch(route)).status, 401);
    const file = await fetch(route, { headers: { Authorization: `Bearer ${token}` } });
    assert.match(file.headers.get('content-disposition') ?? '', /^attachment/);
    assert.equal(await file.text(), 'seen here');
    const all = await call('GET', '/api/admin/files?q=note', undefined, token);
    assert.equal(all.data.total, 0, 'evidence is not listed with the server files');
  });
});

describe('view counting', () => {
  const views = async (id: string) => (await db.post.findUniqueOrThrow({ where: { id } })).viewCount;

  test('one person counts once, whichever screen reports it', async () => {
    const creator = await newAccount('viewcreator');
    const viewer = await newAccount('viewwatcher');
    const clip = await db.post.create({
      data: {
        userId: creator.id,
        isLoopMix: true,
        videoUrl: '/uploads/videos/a.mp4',
        durationMs: 20_000,
        altText: '',
        fileSize: 1,
      },
    });
    const watch = (token: string, watchedMs: number) =>
      call('POST', `/api/posts/${clip.id}/watch`, { watchedMs }, token);
    const progress = () =>
      call(
        'PUT',
        `/api/videos/${clip.id}/progress`,
        { positionMs: 12_000, durationMs: 20_000, watchedMs: 12_000 },
        viewer.token,
      );

    await watch(viewer.token, 3_000);
    await watch(creator.token, 15_000);
    assert.equal(await views(clip.id), 0, 'too short, and your own');
    await Promise.all([watch(viewer.token, 15_000), watch(viewer.token, 15_000), progress()]);
    await watch(viewer.token, 15_000);
    assert.equal(await views(clip.id), 1);

    // Half an hour later it is a new view.
    await db.videoWatch.updateMany({
      where: { postId: clip.id },
      data: { viewedAt: new Date(Date.now() - 31 * 60_000) },
    });
    await watch(viewer.token, 15_000);
    assert.equal(await views(clip.id), 2);

    const mine = await call('GET', `/api/analytics/posts/${clip.id}`, undefined, creator.token);
    assert.equal(mine.data.views, 2);
  });
});
