'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCsvLine } = require('../src/csv');

test('splits plain fields', () => {
  assert.deepEqual(parseCsvLine('a,b,c'), ['a', 'b', 'c']);
});

test('keeps commas inside quoted fields', () => {
  assert.deepEqual(parseCsvLine('a,"b,c",d'), ['a', 'b,c', 'd']);
});

test('reads doubled quotes as one quote', () => {
  assert.deepEqual(parseCsvLine('"say ""hi"""'), ['say "hi"']);
  assert.deepEqual(parseCsvLine('x,"""",y'), ['x', '"', 'y']);
});

test('keeps empty fields', () => {
  assert.deepEqual(parseCsvLine('a,,b'), ['a', '', 'b']);
  assert.deepEqual(parseCsvLine(','), ['', '']);
  assert.deepEqual(parseCsvLine('""'), ['']);
});

test('keeps spaces in unquoted fields', () => {
  assert.deepEqual(parseCsvLine(' a , b '), [' a ', ' b ']);
});

test('throws on an unclosed quote', () => {
  assert.throws(() => parseCsvLine('a,"b'), /unclosed quote/);
});
