'use strict';

// A key-value cache.
class Cache {
  constructor() {
    this.map = new Map();
  }

  get(key) {
    return this.map.get(key);
  }

  set(key, value) {
    this.map.set(key, value);
    return this;
  }

  has(key) {
    return this.map.has(key);
  }
}

module.exports = { Cache };
