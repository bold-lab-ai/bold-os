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
  assert.deepStrictEqual(rooms.stores, [{ store: 'list_meeting-rooms', id: 'id', name: 'title', text: 'description', one: 'meeting room', open: 'meeting-room.html?id=', to: undefined }]);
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
  ['events/{slug}', 'guides/{slug}'].forEach((m) => {
    const at = rules.indexOf('match /' + m + ' {');
    assert.match(rules.slice(at, at + 2600).match(/allow create[^;]*;/)[0], /^allow create: if false;$/, m);
  });
  assert.match(rules, /match \/eventSeries\/\{id\} \{[\s\S]{0,400}allow write: if false;/);
  // An event's page writes its programme alone: its probation, and whether it's hidden, are the server's.
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['days', 'venues', 'proposalsOpen', 'updatedAt', 'updatedBy'\]\)/);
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

// ---------- the base item, and what only some collections' do (functions/item-kinds.js) ----------
const kindsOf = require('../functions/item-kinds.js');
const levels = { view: 'internal' };
const fakeAccess = { can: async () => true, levelOf: async () => levels.view, groupFor: async () => 'internal', seesIt: async (e, x) => x.visibleTo !== 'exec' };

test('a collection described by its fields alone is the base item, with everything it does', async () => {
  const k = kindsOf({ access: fakeAccess }, L.make(ROOMS)).of('list_meeting-rooms');
  assert.strictEqual(k.constructor, kindsOf.Item);
  const r = await k.checked({ after: { title: 'Blue room', place: 'Floor 3' } });
  assert.deepStrictEqual([r.id, r.value.place, r.next(2)], ['blue-room', 'Floor 3', 'blue-room-2']);
  assert.match((await k.checked({ after: { title: 'Blue' } })).error, /Where is needed/);
  assert.deepStrictEqual([k.title({ title: 'Blue' }, 'b'), k.href({}, 'b')], ['Blue', 'meeting-room.html?id=b']);
  assert.deepStrictEqual(k.people({ createdBy: 'Ina@X.org' }), ['ina@x.org']);
  assert.deepStrictEqual(k.people({ createdBy: 'import:clusters' }), [], 'what came with the site is nobody’s');
  assert.strictEqual(await k.openTo({}), 'internal');
});
test('every other collection is that item, with its own on top', async () => {
  const K = kindsOf({ access: fakeAccess });
  ['events', 'eventSeries', 'guides', 'gpuServers', 'list_clusters'].forEach((s) => assert.ok(K.of(s) instanceof kindsOf.Item, s));
  Object.keys(kindsOf.KINDS).forEach((s) => assert.ok(L.of(s), s + ' is a collection'));
  assert.strictEqual(K.of('members'), null);
  assert.deepStrictEqual(K.of('eventSeries').people({ createdBy: 'a@x', organisers: ['a@x', 'B@x'] }), ['a@x', 'b@x']);
  assert.strictEqual(K.of('gpuServers').title({ name: 'node-1' }, 'n'), 'node-1');
  assert.strictEqual(K.of('events').href({ page: 'event-festival.html' }, 'f'), 'event-festival.html');
  assert.strictEqual((await K.of('events').checked({ after: { title: 'Party', startDate: '2027-07-01' } })).made.hidden, true);
});
test('a hidden event, or one for fewer people than its page, isn’t open to whoever sees the page', async () => {
  const k = kindsOf({ access: fakeAccess }).of('events');
  assert.strictEqual(await k.openTo({ hidden: true }), 'none');
  assert.strictEqual(await k.openTo({ hidden: false, visibleTo: 'exec' }), 'exec');
  assert.strictEqual(await k.openTo({ hidden: false, visibleTo: 'public' }), 'internal');
  assert.strictEqual(await k.visible('z@x', { hidden: true, createdBy: 'a@x' }, false), false);
  assert.strictEqual(await k.visible('a@x', { hidden: true, createdBy: 'a@x' }, false), true);
  assert.strictEqual(await k.visible('z@x', { hidden: false, visibleTo: 'exec', createdBy: 'a@x' }, false), false);
});
test('any collection’s item has comments: one conversation, and the item’s use', () => {
  assert.deepStrictEqual(kindsOf.aboutItem('item/list_clusters/flair'), { store: 'list_clusters', id: 'flair', post: 'cm-item-list_clusters-flair' });
  ['item/members/a', 'item/list_clusters', 'item/list_clusters/../x', 'card/a/b', ''].forEach((on) => assert.strictEqual(kindsOf.aboutItem(on), null, on));
  const T = require('../functions/monitor-things.js'), M = require('../functions/monitor.js')._internal;
  assert.deepStrictEqual(['list_clusters-flair', 'events-party-1a2b', 'eventSeries-maths-1', 'gpuServers-node-1', 'nothing-x'].map((p) => T.itemOfPost('cm-item-' + p)), ['clusters:flair', 'event:party-1a2b', 'series:maths-1', 'gpu:node-1', '']);
  assert.strictEqual(T.itemOfPost('cm-card-a-b'), '');
  const uses = M.usesOf('conversations/cm-item-list_clusters-flair/messages/m1', { createdBy: 'A@x', at: 1 });
  assert.deepStrictEqual(uses.map((u) => u.thing + ' ' + u.did), ['conversation:cm-item-list_clusters-flair replied', 'clusters:flair commented']);
});
test('the Network knows every collection’s items: who added, changed, and proposed and decided', async () => {
  const { interactionsFor } = require('../functions/index.js')._internal, item = async () => ({ title: 'FLAIR' });
  const kinds = async (p, d) => (await interactionsFor(p, d, item)).map((x) => [x.kind, x.from, x.to, x.title, x.thing].join('|'));
  assert.deepStrictEqual(await kinds('list_clusters/flair', { title: 'FLAIR', createdBy: 'a@x', createdAt: 1 }), ['added|a@x||FLAIR|clusters:flair']);
  assert.deepStrictEqual(await kinds('list_clusters/flair/versions/v', { kind: 'created', by: { email: 'a@x' }, at: 1 }), []);
  assert.deepStrictEqual(await kinds('list_clusters/flair/versions/v', { kind: 'edited', by: { email: 'b@x' }, proposedBy: { email: 'a@x' }, at: 1 }), ['edited|a@x||FLAIR|clusters:flair']);
  assert.deepStrictEqual(await kinds('list_clusters/flair/proposals/p', { status: 'accepted', by: { email: 'a@x' }, decidedBy: 'b@x', at: 1, decidedAt: 2 }), ['proposed|a@x||FLAIR|clusters:flair', 'decided|b@x|a@x|FLAIR|clusters:flair']);
  assert.deepStrictEqual(await kinds('list_clusters/flair/proposals/p', { status: 'draft', by: { email: 'a@x' }, at: 1 }), []);
  assert.deepStrictEqual(await kinds('guides/g/versions/v', { kind: 'edited', by: { email: 'b@x' }, at: 1 }), ['edited|b@x||FLAIR|guide:g'], 'a guide’s editor is in its version’s `by`');
});
test('a field can be a person or a project', () => {
  const l = L.make({ kit: { title: 'Kit', one: 'thing', fields: [{ key: 'owner', type: 'person', required: true }, { key: 'for', type: 'project' }] } }).get('kit');
  assert.strictEqual(L.check(l, { title: 'x', owner: 'U123' }).value.owner, 'U123');
  assert.match(L.check(l, { title: 'x' }).error, /needed/);
  assert.match(L.check(l, { title: 'x', owner: 'a b<' }).error, /choose one/);
});
// What keeps it a base and not a copy: the shared code asks an item's kind, and never names a collection.
test('the shared code names no collection', () => {
  ['functions/list-items.js', 'src/assets/js/pages/list.js', 'src/assets/js/item.js', 'src/assets/js/pages/list-item.js'].forEach((f) => {
    const code = read(f).replace(/\/\/.*$/gm, '');
    L.all.forEach((d) => d.stores.map((s) => s.store).concat(d.key).forEach((n) => assert.ok(!new RegExp('[\'"]' + n + '[\'"]').test(code), f + ' names ' + n)));
  });
});
test('every item’s page has its comments', () => {
  ['src/pages/collection-items.njk', 'src/pages/events/event.njk', 'src/pages/events/series.njk'].forEach((p) => {
    const s = read(p);
    assert.match(s, /partials\/item-comments\.njk/, p); assert.match(s, /conversations/, p); assert.ok(/talk\.js|itemComments/.test(s), p);
  });
});

// ---------- the ones that were there before (2026-12-12: moved onto the base) ----------
test('a partnership’s acknowledgment is asked for as fields and kept as one map', () => {
  const d = L.get('partnerships'), ask = { name: 'EPSRC', contribution: 'A grant.', status: 'active' };
  assert.strictEqual(L.check(d, ask).value.ack, null);
  const r = L.check(d, Object.assign({ ackScope: 'person', ackTemplate: '{names} thank EPSRC', ackGrantId: 'E/1' }, ask));
  assert.deepStrictEqual(r.value.ack, { scope: 'person', grantId: 'E/1', template: '{names} thank EPSRC' });
  assert.strictEqual(d.flat(r.value).ackTemplate, '{names} thank EPSRC');
  assert.deepStrictEqual(L.check(d, r.value), r, 'checked again as it’s kept, it’s the same');
  assert.match(L.check(d, Object.assign({ ackScope: 'person', ackTemplate: 'Thanks' }, ask)).error, /names/);
  assert.match(L.check(d, Object.assign({ ackScope: 'lab' }, ask)).error, /Acknowledgment is needed/);
  assert.match(L.check(d, Object.assign({}, ask, { since: 'May' })).error, /YYYY/);
  assert.match(L.check(d, Object.assign({}, ask, { url: 'http://x.org' })).error, /https/);
});
test('a Service desk card opens what it names, unless it holds a file', () => {
  const s = L.get('service-desk'), to = s.stores[0].to;
  assert.deepStrictEqual([to({ href: 'letters.html' }), to({ href: 'letters.html', file: { path: 'x' } }), to({})], ['letters.html', '', '']);
  assert.match(L.check(s, { title: 'x', href: 'javascript:alert(1)' }).error, /starts with https/);
  assert.strictEqual(L.check(s, { title: 'x', href: 'letters.html#ask' }).value.href, 'letters.html#ask');
  assert.strictEqual('file' in L.check(s, { title: 'x' }).value, false, 'its file is saved by itself');
});
test('who changes an item at once is its collection’s to say', () => {
  const K = kindsOf({ access: fakeAccess }), why = (s, e, full) => K.of(s).cannotChange({ createdBy: 'A@x' }, e, full);
  assert.deepStrictEqual([why('experiments', 'a@x'), why('partnerships', 'z@x'), why('serviceDesk', 'p@x', true), why('experiments', 'p@x', true)], ['', '', '', '']);
  assert.match(why('experiments', 'z@x'), /propose/); assert.match(why('serviceDesk', 'a@x'), /Only PIs/);
  assert.match(K.of('serviceDesk').cannotAdd('a@x', false), /Only PIs/); assert.strictEqual(K.of('partnerships').cannotAdd('a@x', false), '');
  assert.deepStrictEqual(['experiments/a', 'partnerships/a', 'serviceDesk/a'].map((p) => B.pageKey(...p.split('/'))), ['experiments/a', null, null], 'proposals are for the collections that take them');
});
test('the rules know the page of every collection on the base', () => {
  const rules = read('firebase/firestore.rules'), map = /function listPage\(list\) \{[^}]*\{([^}]*)\}/.exec(rules)[1];
  L.all.filter((d) => d.own && !/^list_/.test(d.stores[0].store)).forEach((d) => assert.ok(map.includes("'" + d.stores[0].store + "': '" + d.area + "'"), d.key));
});
test('the types things had stay theirs, so their numbers do', () => {
  const T = require('../functions/monitor-things.js');
  assert.deepStrictEqual([T.TYPES['desk-card'].href('c 1'), T.TYPES.experiment.href('x')], ['service-desk-card.html?card=c%201', 'experiment.html?id=x']);
  assert.strictEqual(T.pageThing('/bold-os/service-desk-card.html', '?card=c1', ''), 'desk-card:c1');
  assert.strictEqual(T.pageThing('/bold-os/partnership.html', '?id=p', ''), 'partnerships:p');
});
