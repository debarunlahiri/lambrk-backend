import { test } from 'node:test';
import assert from 'node:assert/strict';

import { APIS, apiFor } from '../../src/modules/apikeys/catalog';
import { openApi } from '../../src/modules/apikeys/openapi';

test('every API that can be opened is described for agents', () => {
  const spec = openApi(
    APIS.map((a) => a.id),
    'https://api.test.example',
  );
  const operations = Object.values(spec.paths).flatMap((path) => Object.values(path));
  assert.equal(operations.length, APIS.flatMap((a) => a.endpoints).length);
  assert.ok(operations.every((o: any) => o.operationId && o.summary));
  assert.deepEqual(Object.keys(openApi([], 'https://api.test.example').paths), []);
});

test('a key path matches only its own method', () => {
  assert.equal(apiFor('GET', '/api/posts/feed/'), 'posts');
  assert.equal(apiFor('HEAD', '/api/search'), 'search');
  assert.equal(apiFor('POST', '/api/external/announcements'), 'announcements');
  assert.equal(apiFor('POST', '/api/posts'), undefined);
  assert.equal(apiFor('GET', '/api/external/announcements'), undefined);
  assert.equal(apiFor('GET', '/api/conversations/abc'), undefined);
});
