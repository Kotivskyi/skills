'use strict';

// Turns a title into a URL slug.
function slugify(title) {
  return String(title).toLowerCase().replace(/ /g, '-');
}

module.exports = { slugify };
