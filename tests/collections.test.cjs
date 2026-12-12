// The lists of BOLD.OS (functions/collections.js): one description each, and everything added to one is on probation.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const L = require('../functions/collections.js');
const B = require('../functions/branches.js');
const P = require('../functions/list-items.js');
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

const DAY = 86400000, NOW = 1800000000000;
test('something added is on probation for 7 days, from when people can see it', () => {
  const x = { probation: P.starts(false, NOW, 'Ana', ' Handy ') };
  assert.deepStrictEqual(x.probation, { at: NOW, by: 'Ana', why: 'Handy', until: NOW + 7 * DAY });
  assert.strictEqual(L.onProbation(x, NOW + 6 * DAY), true);
  assert.strictEqual(L.onProbation(x, NOW + 7 * DAY), false);   // over by itself
  assert.strictEqual(L.onProbation({}, NOW), false);            // kept, or from before
  // A hidden event waits for its release, which starts its days once.
  const ev = { hidden: true, probation: P.starts(true, NOW, 'Ana', '') };
  assert.strictEqual(L.onProbation(ev, NOW), false);
  assert.strictEqual(P.release(ev, NOW + 30 * DAY).until, NOW + 37 * DAY);
  assert.strictEqual(P.release(x, NOW), null);
  assert.strictEqual(P.release({}, NOW), null);
});

test('anyone BOLD-internal keeps it or objects, but not whoever added it', () => {
  const x = { createdBy: 'Ana@x.org', probation: P.starts(false, NOW, 'Ana', '') };
  assert.strictEqual(P.cannotJudge(x, 'ben@x.org', false, 'internal', NOW), '');
  assert.strictEqual(P.cannotJudge(x, 'pi@x.org', true, 'exec', NOW), '');
  assert.match(P.cannotJudge(x, 'ana@x.org', true, 'exec', NOW), /You added it/);
  assert.match(P.cannotJudge(x, 'ben@x.org', false, 'associate', NOW), /BOLD-internal/);
  assert.match(P.cannotJudge(x, 'ben@x.org', false, 'internal', NOW + 8 * DAY), /over/);
  assert.match(P.cannotJudge({ createdBy: 'ana@x.org', probation: P.starts(true, NOW, 'Ana', '') }, 'ben@x.org', false, 'internal', NOW), /isn’t released/);
});

test('nobody skips the probation: the rules refuse a direct addition, PIs’ and admins’ too', () => {
  const rules = read('firebase/firestore.rules');
  ['events/{slug}', 'guides/{slug}', 'gpuServers/{serverId}'].forEach((m) => {
    const at = rules.indexOf('match /' + m + ' {');
    assert.match(rules.slice(at, at + 2600).match(/allow create[^;]*;/)[0], /^allow create: if false;$/, m);
  });
  assert.match(rules, /match \/eventSeries\/\{id\} \{[\s\S]{0,400}allow write: if false;/);
  assert.match(rules, /get\('probation', null\) == resource\.data\.get\('probation', null\)/);
});

test('events and guides are checked as they’re added', () => {
  const e = (o) => L.checkEvent(Object.assign({ title: 'Party', startDate: '2027-07-01' }, o));
  assert.deepStrictEqual([e().value.endDate, e().value.visibleTo, e().value.inviteGroup], ['2027-07-01', 'internal', 'none']);
  assert.match(e({ hidden: false }).error, /no “hidden”/);
  assert.match(e({ startDate: '2027-02-31' }).error, /starts/);
  assert.match(e({ endDate: '2027-06-30' }).error, /after/);
  const g = (parts) => L.checkGuide({ title: 'Rooms', parts });
  assert.strictEqual(g([{ id: 'a', title: 'Ask', body: 'Ask.' }]).value.parts.length, 1);
  assert.match(g([{ id: 'a', title: 'A', body: ' ' }]).error, /title and its text/);
  assert.match(g([{ id: 'a', title: 'A', body: 'x' }, { id: 'a', title: 'B', body: 'y' }]).error, /id of its own/);
});

test('changing or removing an item of a list is proposed on a branch; adding isn’t', () => {
  assert.strictEqual(B.pageKey('events', 'x'), null);
  assert.strictEqual(B.pageKey('list_nothing', 'x'), null);
  assert.throws(() => B.validChange('guides/x', { kind: 'new', after: { title: 'x' }, note: 'x' }), /Unknown kind/);
  assert.strictEqual(B.areaOf('list_meeting-rooms/blue', () => ''), 'meeting-rooms');
});

test('the server and the pages name the same lists in Who can do what', () => {
  L.all.forEach((d) => assert.ok(access.PAGES.some((p) => p[0] === d.area), d.key));
});

// lists.js in a page: what's listed, in which order, the menu and the page alike.
function page(me, full){
  const ctx = { window: {}, BoldCollections: L, document: { addEventListener: () => {} }, location: { search: '' }, BOLD: { escapeHtml: (t) => t, GUIDE_PAGES: { 'get-started-at-bold': 'get-started.html' }, isFullWrite: () => full, getAuth: () => ({ currentUser: { email: me } }), visibleLevels: () => ['public', 'internal'] } };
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
