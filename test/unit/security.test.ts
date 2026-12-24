import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';
import jwt from 'jsonwebtoken';

import { allowedUrl, isPublicAddress } from '../../src/utils/linkPreview';
import { requireAdmin, signAdminToken } from '../../src/modules/admin/middleware/adminAuth';
import { requireResetToken } from '../../src/modules/e2ee/services/chatKeyResetService';

test('link previews never reach into the private network', () => {
  for (const address of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '169.254.169.254', '::1', 'fd00::1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress('93.184.216.34'), true);
  for (const url of [
    'file:///etc/passwd',
    'ftp://example.com',
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://user:pw@example.com/',
  ]) {
    assert.equal(allowedUrl(url), null, url);
  }
  assert.ok(allowedUrl('https://example.com/page'));
});

/** What requireAdmin does with a request carrying [authorization]. */
function admit(authorization?: string) {
  let status = 200;
  let passed = false;
  const res: any = { status: (s: number) => ((status = s), res), json: () => res };
  requireAdmin({ headers: { authorization } } as any, res, () => (passed = true));
  return { status, passed };
}

test('only an admin token opens the admin', () => {
  assert.equal(admit().status, 401);
  assert.equal(admit('Bearer nonsense').status, 401);
  // A user's token signed with the same secret has no admin audience.
  const user = jwt.sign(
    { userId: 'u', role: 'admin' },
    process.env.ADMIN_JWT_SECRET || process.env.JWT_SECRET || 'default-secret',
  );
  assert.equal(admit(`Bearer ${user}`).status, 401);
  assert.equal(admit(`Bearer ${signAdminToken('a', 'admin@test.example')}`).passed, true);
});

test('a chat key reset pass works only for its account and the key it was given for', () => {
  const secret = `${process.env.JWT_SECRET || 'default-secret'}:chat-key-reset`;
  const key = createHash('sha256').update('old-key').digest('hex');
  const pass = jwt.sign({ userId: 'me', key }, secret, { expiresIn: 60 });
  assert.doesNotThrow(() => requireResetToken('me', 'old-key', pass));
  assert.throws(() => requireResetToken('someone-else', 'old-key', pass), { status: 403 });
  assert.throws(() => requireResetToken('me', 'new-key', pass), { status: 403 });
  assert.throws(() => requireResetToken('me', 'old-key', undefined), { status: 403 });
  const expired = jwt.sign({ userId: 'me', key, exp: 1 }, secret);
  assert.throws(() => requireResetToken('me', 'old-key', expired), { status: 403 });
});
