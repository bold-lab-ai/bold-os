// Ask Sofya to change it (src/assets/js/change-request.js): the card it makes from what's asked and selected.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(){
  const acts = {}, window = { BOLD_OS_BOARD: 'b', BoldThings: require('../functions/monitor-things'), BoldSelect: { add: (k, a) => { acts[k] = a; } } };
  const ctx = vm.createContext({ window, BoldThings: window.BoldThings, BoldSelect: window.BoldSelect, BOLD: { agents: { name: () => 'Sofya' } }, location: { pathname: '/' }, document: {} });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/change-request.js'), 'utf8'), ctx);
  return Object.assign({ acts }, window.BoldChange);
}
const C = load();

test('the title is the first line of what they ask, shortened', () => {
  assert.equal(C._titleOf('\n- Show the date here\nand more'), 'Feature request: Show the date here');
  const long = C._titleOf('word '.repeat(100));
  assert.ok(long.length <= 140 && /word…$/.test(long));
});

const ABOUT = { page: 'Calendar [x]', url: 'https://s/calendar.html#r=secret', quote: 'Two *lines*\n@[Pat](U1) <b> pat@example.com', code: '.cal .day', heading: 'Today', html: '<p><selected>Two</selected></p>', source: ['src/pages/calendar.html'], device: '390 × 800' };
test('the card has what they ask, where, and what they selected, marked in its part of the page', () => {
  const n = C._notesOf('Make it bigger', ABOUT, true);
  assert.ok(n.startsWith('### What I want to change\nMake it bigger\n\n### Where\n[Calendar x](https://s/calendar.html#r=secret), under “Today”'));
  assert.ok(n.includes('```\nTwo *lines*\n@ [Pat](U1) <b> (email)\n```'));
  assert.ok(n.includes('- In the page: `.cal .day`\n- Drawn by: `src/pages/calendar.html`\n- Seen on: 390 × 800'));
  assert.ok(n.endsWith('```html\n<p><selected>Two</selected></p>\n```'));
});

test('a selection can’t end its own block', () => {
  assert.ok(C._notesOf('x', { page: 'p', url: 'u', quote: '+ Add\n```\n# Big' }, true).includes('```\n+ Add\n``\n# Big\n```'));
});

test('without the text, nothing of what the page says nor its address goes', () => {
  const n = C._notesOf('Make it bigger', ABOUT, false);
  assert.doesNotMatch(n, /secret|Two|Today|selected/);
  assert.match(n, /Seen on: 390/);
});

test('the page’s own files, its script first', () => {
  assert.deepEqual(Array.from(C._sourceOf({ input: './src/pages/x.html', scripts: ['markdown.js', 'pages/x.js'], css: 'x' })),
    ['src/pages/x.html', 'src/assets/js/pages/x.js', 'src/assets/js/markdown.js', 'src/assets/css/pages/x.css']);
});

test('pages with things only some people read start without the text', () => {
  ['/bold-os/letters.html', '/bold-os/profile', '/bold-os/', '/bold-os/conversations.html', '/bold-os/notifications.html'].forEach((p) => assert.equal(C._isPrivate(p), true, p));
  ['/bold-os/people.html', '/bold-os/boldiquette.html', '/bold-os/project'].forEach((p) => assert.equal(C._isPrivate(p), false, p));
});

test('it’s offered among what can be done with selected text', () => assert.ok(C.acts.change));
