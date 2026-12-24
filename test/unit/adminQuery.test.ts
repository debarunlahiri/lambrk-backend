import { test } from 'node:test';
import assert from 'node:assert/strict';

import { dayRange, numberRange, orderOf, text, ticked } from '../../src/modules/admin/listQuery';
import { pageOf } from '../../src/modules/admin/utils';

test('filters ignore what is empty or malformed', () => {
  assert.equal(ticked(''), undefined);
  assert.equal(ticked('all'), undefined);
  assert.deepEqual(ticked('a,,b'), ['a', 'b']);
  assert.equal(text('  x  '), 'x');
  assert.equal(text('x'.repeat(500)).length, 100);
  assert.equal(numberRange({ sizeMin: '-1', sizeMax: '1e9' }, 'size'), undefined);
  assert.equal(dayRange({ dateFrom: 'yesterday' }, 'date'), undefined);
});

test('a day range includes its last day', () => {
  assert.deepEqual(dayRange({ dateFrom: '2026-01-01', dateTo: '2026-01-01' }, 'date'), {
    gte: new Date('2026-01-01T00:00:00Z'),
    lt: new Date('2026-01-02T00:00:00Z'),
  });
  assert.deepEqual(numberRange({ sizeMin: '2', sizeMax: '5' }, 'size', 1000), { gte: 2000, lte: 5000 });
});

test('sorting is limited to the listed columns', () => {
  const columns = { date: 'createdAt', name: 'originalName' };
  assert.deepEqual(orderOf({ sort: 'name', dir: 'asc' }, columns, 'date'), [{ originalName: 'asc' }, { id: 'asc' }]);
  for (const sort of ['passwordHash', '__proto__', 'toString']) {
    assert.deepEqual(orderOf({ sort }, columns, 'date'), [{ createdAt: 'desc' }, { id: 'asc' }], sort);
  }
});

test('a page is always a sensible size', () => {
  assert.deepEqual(pageOf({ query: {} } as any), { limit: 25, offset: 0 });
  assert.deepEqual(pageOf({ query: { limit: '100000', offset: '-5' } } as any), { limit: 100, offset: 0 });
});
