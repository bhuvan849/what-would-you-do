import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stamped } from '../tools/stamp.js';

test('index.html points at the current version of every file (fix: npm run stamp)', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(html, stamped());
  assert.ok(html.indexOf('importmap') < html.indexOf('type="module"'), 'the map must come before the first module');
});
