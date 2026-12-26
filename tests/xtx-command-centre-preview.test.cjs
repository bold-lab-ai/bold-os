const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const name = 'xtx-command-centre-preview';
const page = fs.readFileSync(path.join(root, 'src/pages', name + '.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'src/assets/js/pages', name + '.js'), 'utf8');

test('the XTX prototype is standalone, explicitly fictional, and not a production page', () => {
  assert.match(page, /^---\s*\npermalink: "xtx-command-centre-preview\.html"\nlayout: false\neleventyExcludeFromCollections: true\n---/);
  assert.match(page, /INTERACTIVE MOCKUP · FICTIONAL DATA/);
  assert.match(page, /All identities, job records, node conditions and measurements are fictional examples/);
  assert.match(page, /name="robots" content="noindex,nofollow"/);
  assert.match(page, /connect-src 'none'; form-action 'none'/);
  assert.match(page, /Shared disk \/nfs\/example/);
  assert.match(page, /src="assets\/js\/pages\/xtx-command-centre-preview\.js"/);
  assert.doesNotMatch(page, /<script[^>]*>\s*[^<]+/);
});

test('the fixture cannot call live APIs and includes only fictional infrastructure details', () => {
  for (const contents of [page, script]) {
    assert.doesNotMatch(contents, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|firebase)\b/);
    assert.doesNotMatch(contents, /\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    assert.doesNotMatch(contents, /[\w.+-]+@[\w.-]+\.\w+/);
    assert.doesNotMatch(contents, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
  }
  assert.match(script, /STOP_THRESHOLD=10, VOTE_WINDOW_MS=48\*60\*60\*1000/);
});
