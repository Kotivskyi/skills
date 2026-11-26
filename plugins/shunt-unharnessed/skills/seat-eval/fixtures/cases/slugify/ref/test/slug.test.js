'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { slugify } = require('../src/slug');

test('lowercases and joins words with a dash', () => {
  assert.equal(slugify('Hello World'), 'hello-world');
});

test('turns accented letters into ASCII', () => {
  assert.equal(slugify('Crème Brûlée'), 'creme-brulee');
  assert.equal(slugify('Ångström Über'), 'angstrom-uber');
});

test('collapses runs of other characters into one dash', () => {
  assert.equal(slugify('a  &  b'), 'a-b');
  assert.equal(slugify('one__two--three'), 'one-two-three');
});

test('trims dashes at both ends', () => {
  assert.equal(slugify('  Hello!  '), 'hello');
  assert.equal(slugify('--x--'), 'x');
});

test('gives an empty string when nothing is left', () => {
  assert.equal(slugify('!!!'), '');
  assert.equal(slugify(''), '');
});

test('keeps digits', () => {
  assert.equal(slugify('Top 10 Tips 2026'), 'top-10-tips-2026');
});
