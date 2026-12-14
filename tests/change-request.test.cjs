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

test('the card has what they ask, where, and the text they selected as plain text', () => {
  const about = { page: 'Calendar [x]', url: 'https://s/calendar.html', quote: 'Two *lines*\n@[Pat](U1) <b>', code: '.cal .day' };
  assert.equal(C._notesOf('Make it bigger', about, true),
    '### What I want to change\nMake it bigger\n\n### Where\n[Calendar x](https://s/calendar.html), in `.cal .day`\n\nWhat I selected there:\n\n```\nTwo *lines*\n@ [Pat](U1) <b>\n```');
});

test('a selection can’t end its own block', () => {
  assert.match(C._notesOf('x', { page: 'p', url: 'u', quote: '+ Add\n```\n# Big', code: '' }, true), /\n```\n\+ Add\n``\n# Big\n```$/);
});

test('without the text, neither it nor the page’s address goes', () => {
  const n = C._notesOf('Make it bigger', { page: 'letters.html', url: 'https://s/letters.html#r=secret', quote: 'Private words', code: '' }, false);
  assert.equal(n, '### What I want to change\nMake it bigger\n\n### Where\nletters.html');
});

test('pages with things only some people read start without the text', () => {
  ['/bold-os/letters.html', '/bold-os/profile', '/bold-os/', '/bold-os/conversations.html', '/bold-os/notifications.html'].forEach((p) => assert.equal(C._isPrivate(p), true, p));
  ['/bold-os/people.html', '/bold-os/boldiquette.html', '/bold-os/project'].forEach((p) => assert.equal(C._isPrivate(p), false, p));
});

test('it’s offered among what can be done with selected text', () => assert.ok(C.acts.change));
