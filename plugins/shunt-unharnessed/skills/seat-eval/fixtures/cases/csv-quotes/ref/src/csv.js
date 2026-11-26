'use strict';

// Splits one CSV line into its fields (RFC 4180 quoting, one line only).
function parseCsvLine(line) {
  const text = String(line);
  const fields = [];
  let field = '';
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === ',') {
      fields.push(field);
      field = '';
    } else {
      field += ch;
    }
    i += 1;
  }
  if (quoted) throw new Error('unclosed quote in CSV line');
  fields.push(field);
  return fields;
}

module.exports = { parseCsvLine };
