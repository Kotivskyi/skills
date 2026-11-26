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

test('rejects a bad capacity', () => {
  assert.throws(() => new Cache(0), RangeError);
  assert.throws(() => new Cache(-1), RangeError);
  assert.throws(() => new Cache(1.5), RangeError);
  assert.throws(() => new Cache(), RangeError);
});

test('evicts the least recently used entry', () => {
  const cache = new Cache(2);
  cache.set('a', 1).set('b', 2);
  cache.get('a');
  cache.set('c', 3);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.size, 2);
});

test('set of an existing key refreshes it without eviction', () => {
  const cache = new Cache(2);
  cache.set('a', 1).set('b', 2).set('a', 10);
  cache.set('c', 3);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.get('a'), 10);
});

test('has does not refresh an entry', () => {
  const cache = new Cache(2);
  cache.set('a', 1).set('b', 2);
  cache.has('a');
  cache.set('c', 3);
  assert.equal(cache.has('a'), false);
});

test('delete removes an entry and reports it', () => {
  const cache = new Cache(3);
  cache.set('a', 1);
  assert.equal(cache.delete('a'), true);
  assert.equal(cache.delete('a'), false);
  assert.equal(cache.size, 0);
});
