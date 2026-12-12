// The lists of BOLD.OS (functions/collections.js): one description each, and everything added to one is a proposal.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const L = require('../functions/collections.js');
const B = require('../functions/branches.js');
const access = require('../functions/access.js');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const ROOMS = { 'meeting-rooms': { title: 'Meeting rooms', one: 'meeting room', fields: [
  { key: 'place', label: 'Where', required: true }, { key: 'seats', label: 'Seats', type: 'number' }, { key: 'screen', label: 'Screen', type: 'check' },
  { key: 'campus', label: 'Campus', type: 'select', options: ['London', 'Oxford'] }, { key: 'link', label: 'Booking page', type: 'url' }] } };
const rooms = L.make(ROOMS).get('meeting-rooms');

test('a new list needs only its title, what one is called and its fields', () => {
  assert.deepStrictEqual([rooms.page, rooms.itemPage, rooms.add, rooms.area, rooms.menu, rooms.plural], ['meeting-rooms.html', 'meeting-room.html', 'meeting-room.html?new', 'meeting-rooms', 'items', 'meeting rooms']);
  assert.deepStrictEqual(rooms.stores, [{ store: 'list_meeting-rooms', id: 'id', one: 'meeting room', open: 'meeting-room.html?id=' }]);
  assert.deepStrictEqual(rooms.search, ['title', 'description', 'place', 'campus']);
});

test('a description that can’t work says so as the site is built', () => {
  const bad = (d) => () => L.make({ rooms: Object.assign({ title: 'Rooms', one: 'room' }, d) });
  assert.throws(() => L.make({ Rooms: { title: 'Rooms', one: 'room' } }), /lowercase/);
  assert.throws(bad({ one: '' }), /what one is called/);
  assert.throws(bad({ one: 'rooms' }), /different pages/);
  assert.throws(bad({ fields: [{ key: 'title' }] }), /can’t be called/);
  assert.throws(bad({ fields: [{ key: 'x', type: 'colour' }] }), /can’t be colour/);
  assert.throws(bad({ fields: [{ key: 'x', type: 'select' }] }), /options/);
  assert.throws(bad({ area: 'people' }), /its own page/);
});

test('an item is checked by its fields', () => {
  assert.deepStrictEqual(L.check(rooms, { title: ' Blue ', place: 'Floor 3', seats: '8' }).value, { title: 'Blue', description: '', place: 'Floor 3', seats: 8, screen: false, campus: '', link: '' });
  const err = (o) => L.check(rooms, Object.assign({ title: 'Blue', place: 'Floor 3' }, o)).error;
  assert.match(err({ title: '' }), /title/);
  assert.match(err({ place: '' }), /Where is needed/);
  assert.match(err({ seats: 'many' }), /number/);
  assert.match(err({ campus: 'Paris' }), /options/);
  assert.match(err({ link: 'javascript:alert(1)' }), /https/);
  assert.match(err({ createdBy: 'x' }), /has no “createdBy”/);
});

test('every list can be added to by a proposal, and only so', () => {
  L.stores.forEach((s) => assert.strictEqual(B.pageKey(s, 'x'), s + '/x'));
  const v = B.validChange('events/party', { kind: 'new', after: { title: 'Party', startDate: '2027-07-01' }, note: 'New event: Party' });
  assert.deepStrictEqual([v.after.endDate, v.after.visibleTo, v.after.inviteGroup], ['2027-07-01', 'internal', 'none']);
  assert.throws(() => B.validChange('events/party', { kind: 'new', after: { title: 'Party', startDate: '2027-07-01', hidden: false }, note: 'x' }), /no “hidden”/);
  assert.throws(() => B.validChange('events/party', { kind: 'new', after: { title: 'Party', startDate: '2027-02-31' }, note: 'x' }), /starts/);
  assert.throws(() => B.validChange('events/party', { kind: 'delete', note: 'x' }), /Unknown kind/);   // an event's own page deletes it
  // The rules: nobody makes one directly, PIs and admins included.
  const rules = read('firebase/firestore.rules');
  ['events/{slug}', 'guides/{slug}'].forEach((m) => {
    const at = rules.indexOf('match /' + m + ' {');
    assert.match(rules.slice(at, at + 2600).match(/allow create[^;]*;/)[0], /^allow create: if false;$/, m);
  });
  assert.match(rules, /match \/eventSeries\/\{id\} \{[\s\S]{0,400}allow write: if false;/);
});

test('a new guide is the first commit on its branch, and its parts add to it', () => {
  const ana = { email: 'ana@x.org', name: 'Ana' }, page = 'guides/rooms';
  const n = B.validChange(page, { kind: 'new', after: { title: 'Rooms', description: 'Book one', parts: [{ id: 'a', title: 'Ask', body: 'Ask.' }] }, note: 'New guide: Rooms' });
  const q1 = B.withCommit(null, page, 'b', n, ana, 1);
  assert.strictEqual(B.isNew(q1), true);
  const q2 = B.withCommit(q1, page, 'b', B.validChange(page, { kind: 'add', partId: 'c', after: { title: 'Then', body: 'Go.' }, note: 'More' }), ana, 2);
  const q3 = B.withCommit(q2, page, 'b', B.validChange(page, { kind: 'about', after: { title: 'Meeting rooms', description: 'Book one' }, note: 'Clearer' }), ana, 3);
  assert.deepStrictEqual(B.addOf(page, q3), { page, title: 'Meeting rooms', text: 'Book one' });
  assert.throws(() => B.withCommit(q3, page, 'b', n, ana, 4), /on this branch already/);
  assert.strictEqual(B.isNew(B.withCommit(null, page, 'b', B.validChange(page, { kind: 'remove', partId: 'a', note: 'x' }), ana, 1)), false);
  assert.throws(() => B.validChange(page, { kind: 'new', after: { title: 'R', parts: [{ id: 'a', title: 'A', body: ' ' }] }, note: 'x' }), /title and its text/);
});

test('the server and the pages name the same lists in Who can do what', () => {
  L.all.forEach((d) => assert.ok(access.PAGES.some((p) => p[0] === d.area), d.key));
});

// lists.js in a page: what's listed, in which order, the menu and the page alike.
function page(me, full){
  const ctx = { window: {}, BoldCollections: L, BOLD: { GUIDE_PAGES: { 'get-started-at-bold': 'get-started.html' }, isFullWrite: () => full, getAuth: () => ({ currentUser: { email: me } }), visibleLevels: () => ['public', 'internal'] } };
  ctx.window = ctx; vm.runInNewContext(read('src/assets/js/lists.js'), ctx);
  return ctx.BoldLists;
}
test('a list’s rows: a series’ occurrences under it, oldest added first; a guide with its own page left out', () => {
  const lists = page('ana@x.org', false), ev = L.get('events');
  const rows = lists.rows(ev, { eventSeries: [{ _id: 's2', id: 's2', title: 'B', createdAt: 2 }, { _id: 's1', id: 's1', title: 'Z', createdAt: 1, page: 'festival.html' }],
    events: [{ _id: 'o', slug: 'o', title: 'Occurrence', series: 's1' }, { _id: 'p', slug: 'p', title: 'Part of one they can’t see', series: 'gone', hidden: true }] });
  const plain = (v) => JSON.parse(JSON.stringify(v));   // made in another realm (vm)
  assert.deepStrictEqual(plain(rows.map((r) => [r.title, r.href, r.group, r.hidden])), [['Z', 'festival.html', '', false], ['B', 'series.html?series=s2', '', false], ['Part of one they can’t see', 'event.html?event=p', 'Once', true]]);
  assert.deepStrictEqual(plain(lists.rows(L.get('guides'), { guides: [{ _id: 'b', slug: 'b', title: 'B' }, { _id: 'get-started-at-bold', slug: 'get-started-at-bold', title: 'Get started' }, { _id: 'a', slug: 'a', title: 'A' }] }).map((r) => r.title)), ['A', 'B']);
  assert.strictEqual(lists.matches(ev, { title: 'Party', data: { place: 'Oxford' } }, 'oxf'), true);
  assert.strictEqual(lists.matches(ev, { title: 'Party', data: { place: 'Oxford' } }, 'london'), false);
});
test('events are asked for as the rules allow: the released ones and their own, or all for a PI', () => {
  const asked = [], col = (name, w) => ({ where: (a, b, c) => col(name, w.concat([a + b + c])), get: () => { asked.push(name + ' ' + w.join('&')); return Promise.resolve({ docs: [] }); } });
  const db = { collection: (n) => col(n, []) };
  return page('ana@x.org', false).get(db, L.get('events')).then(() => {
    assert.deepStrictEqual(asked.splice(0).sort(), ['eventSeries hidden==false&visibleToinpublic,internal', 'eventSeries organisersarray-containsana@x.org', 'events createdBy==ana@x.org', 'events hidden==false&visibleToinpublic,internal']);
    return page('pi@x.org', true).get(db, L.get('events'));
  }).then(() => assert.deepStrictEqual(asked.sort(), ['eventSeries ', 'events ']));
});
