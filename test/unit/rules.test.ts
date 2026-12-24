import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ageOn, parseBirthDate } from '../../src/utils/age';
import { apiError, httpError } from '../../src/utils/apiError';
import { isThrowawayEmail } from '../../src/utils/throwawayEmail';
import { isEncrypted, MAX_ENCRYPTED_LENGTH } from '../../src/utils/e2ee';
import { checkLength } from '../../src/modules/messages/services/messageRules';
import { bestScore, hotNow } from '../../src/modules/posts/services/feedScores';

test('a birth date must be a real, past date', () => {
  assert.ok(parseBirthDate('2000-02-29'));
  for (const bad of ['2001-02-29', '2001-13-01', '01-01-2000', '1899-12-31', '2999-01-01', 5, null]) {
    assert.equal(parseBirthDate(bad), null, String(bad));
  }
});

test('age turns over on the birthday, not before', () => {
  const born = new Date('2008-03-10T00:00:00Z');
  assert.equal(ageOn(born, new Date('2026-03-09T23:59:59Z')), 17);
  assert.equal(ageOn(born, new Date('2026-03-10T00:00:00Z')), 18);
});

test('throwaway inboxes are recognised whatever the case', () => {
  assert.equal(isThrowawayEmail(' Someone@MAILINATOR.com '), true);
  assert.equal(isThrowawayEmail('someone@gmail.com'), false);
  assert.equal(isThrowawayEmail('not-an-email'), false);
});

test('an encrypted chat refuses plain text, and both kinds have a length limit', () => {
  assert.equal(isEncrypted('e2ee1:{}'), true);
  assert.equal(isEncrypted('hello'), false);
  assert.throws(() => checkLength('hello', true), { status: 409 });
  assert.doesNotThrow(() => checkLength('e2ee1:{}', true));
  assert.throws(() => checkLength(`e2ee1:${'a'.repeat(MAX_ENCRYPTED_LENGTH)}`, true), { status: 400 });
  assert.throws(() => checkLength('a'.repeat(2001), false), { status: 400 });
});

test('database errors never reach the client as written', () => {
  const error = Object.assign(new Error('SELECT * FROM users failed at /srv/app'), { code: 'P2002' });
  const original = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(apiError(error), { status: 409, message: 'That already exists.' });
  } finally {
    console.error = original;
  }
  assert.deepEqual(apiError(httpError(403, 'No')), { status: 403, message: 'No' });
});

test('feeds favour engagement, then newness', () => {
  const at = (hours: number) => new Date(Date.now() - hours * 3_600_000);
  const post = { netScore: 0, commentCount: 0, createdAt: at(1) };
  assert.ok(bestScore({ ...post, netScore: 100 }) > bestScore(post));
  assert.ok(bestScore(post) > bestScore({ ...post, createdAt: at(48) }));
  assert.ok(hotNow(post) > hotNow({ ...post, createdAt: at(48) }));
});
