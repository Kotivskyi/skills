'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Cache } = require('../src/cache');

test('stores and reads values', () => {
  const cache = new Cache(10);
  cache.set('a', 1);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.has('a'), true);
  assert.equal(cache.get('missing'), undefined);
});
