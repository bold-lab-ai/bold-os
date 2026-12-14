// Being on the page a notification points at settles it (the bell, bold.js settleUnread): the
// notification's link must work out, as the monitor works out the page's thing, to that page or
// item (monitor-things.js hrefThing, against pageThing).
// Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const T = require('../functions/monitor-things');

const BASE = 'https://bold-lab-ai.github.io/bold-os';
const HOSTS = ['bold-lab-ai.github.io', 'localhost:8150'];

test('a link to a page is that page', () => {
  assert.strictEqual(T.hrefThing(BASE + '/events.html', HOSTS), 'page:events.html');
  // The links are kept with the public address, even from the local site: it counts there too,
  // when the local site says so (the bell offers both hosts).
  assert.strictEqual(T.hrefThing(BASE + '/events.html', ['localhost:8150', 'bold-lab-ai.github.io']), 'page:events.html');
  assert.strictEqual(T.hrefThing(BASE + '/events.html', ['localhost:8150']), '', '…and not for a host that isn’t offered');
  assert.strictEqual(T.hrefThing('http://localhost:8150/events.html', ['localhost:8150']), 'page:events.html');
});

test('a link to an item is that item, whatever its anchor', () => {
  assert.strictEqual(T.hrefThing(BASE + '/guide.html?guide=ml-cycle#c=abc', HOSTS), 'guide:ml-cycle');
  assert.strictEqual(T.hrefThing(BASE + '/conversations.html#post=c1', HOSTS), 'conversation:c1');
  assert.strictEqual(T.hrefThing(BASE + '/project.html#id=p1', HOSTS), 'project:p1');
  assert.strictEqual(T.hrefThing(BASE + '/proposal.html?b=br1', HOSTS), 'change:br1');
});

test('a link elsewhere, or not a link, points at nothing', () => {
  assert.strictEqual(T.hrefThing('https://docs.google.com/document/d/1abc', HOSTS), '');
  assert.strictEqual(T.hrefThing('https://bold-os.example.com/events.html', HOSTS), '');
  assert.strictEqual(T.hrefThing('', HOSTS), '');
  assert.strictEqual(T.hrefThing(undefined, HOSTS), '');
  assert.strictEqual(T.hrefThing(BASE + '/events.html', []), '');
});

test('settling: the thing the link points at is the thing the visited page is', () => {
  const here = T.pageThing('/bold-os/guide.html', '?guide=ml-cycle', '#c=abc');
  assert.strictEqual(here, 'guide:ml-cycle');
  assert.strictEqual(T.hrefThing(BASE + '/guide.html?guide=ml-cycle', HOSTS), here, 'the same guide settles it');
  assert.notStrictEqual(T.hrefThing(BASE + '/guide.html?guide=other', HOSTS), here, 'another guide does not');
  assert.notStrictEqual(T.hrefThing(BASE + '/guides.html', HOSTS), here, 'the list does not');
});

test('a page never monitored settles nothing', () => {
  assert.strictEqual(T.pageThing('/bold-os/profile.html', '', ''), '');
  assert.strictEqual(T.hrefThing(BASE + '/profile.html', HOSTS), '');
});
