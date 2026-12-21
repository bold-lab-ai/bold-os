const test = require('node:test');
const assert = require('node:assert/strict');
const Rotas = require('../functions/rota-kinds');
const { rotaChangelog } = require('../functions/index.js')._internal;

test('a call that names no rota is for the group meetings', () => {
  assert.equal(Rotas.pageOf(undefined), 'group-meetings.html');
  assert.equal(Rotas.pageOf(''), 'group-meetings.html');
  assert.equal(Rotas.pageOf('reading-group.html'), 'reading-group.html');
  assert.equal(Rotas.FIRST, 'group-meetings.html');
});

test('only the pages in the table are rotas', () => {
  assert.equal(Rotas.rotaOf('group-meetings.html').one, 'group meeting');
  assert.equal(Rotas.rotaOf('reading-group.html').one, 'reading group');
  assert.equal(Rotas.rotaOf('events.html'), null);
  assert.equal(Rotas.rotaOf('toString'), null);
  assert.equal(Rotas.rotaOf(undefined), null);
  assert.equal(Object.keys(Rotas.ROTAS).filter(page => Rotas.ROTAS[page].first).length, 1);
});

test('the group meetings keep their slot ids; another rota’s start with its series', () => {
  assert.equal(Rotas.slotId('group-meetings.html', 'group-meetings-abc', '2099-01-05', 2), '2099-01-05-slot-2');
  assert.equal(Rotas.slotId('reading-group.html', 'reading-group', '2099-01-05', 1), 'reading-group-2099-01-05-slot-1');
  assert.notEqual(Rotas.slotId('group-meetings.html', 'a', '2099-01-05', 1), Rotas.slotId('reading-group.html', 'b', '2099-01-05', 1));
});

test('a season with no series is the group meetings’; one with a series is that series’ alone', () => {
  assert.equal(Rotas.ownsSeason('group-meetings.html', 'gm', { label: 'Old' }), true);
  assert.equal(Rotas.ownsSeason('reading-group.html', 'rg', { label: 'Old' }), false);
  assert.equal(Rotas.ownsSeason('reading-group.html', 'rg', { series: 'rg' }), true);
  assert.equal(Rotas.ownsSeason('group-meetings.html', 'gm', { series: 'rg' }), false);
  assert.equal(Rotas.ownsSeason('group-meetings.html', 'gm', { series: 'gm' }), true);
  assert.equal(Rotas.ownsSeason('group-meetings.html', 'gm', null), false);
});

test('messages name the rota', () => {
  assert.equal(Rotas.capital('group meeting'), 'Group meeting');
  assert.equal(Rotas.capital(''), '');
});

test('the changelog lists a slot’s change only where members see its meeting', () => {
  const slot = { seriesId: 'rg', meetingId: '2099-01-05', slotNumber: 1 };
  const series = { page: 'reading-group.html', hidden: false }, meeting = { date: '2099-01-05', seasonId: 's' }, season = { publicationState: 'published' };
  assert.deepEqual(rotaChangelog(slot, 'Talk details updated', series, meeting, season),
    { date: '2099-01-05', slotNumber: 1, page: 'reading-group.html', title: 'Reading group 2099-01-05, slot 1', anonymous: false, visibleTo: 'internal' });
  // It carries its series' audience (BOLD-internal where the series names none): who may read the entry.
  assert.equal(rotaChangelog(slot, '', { ...series, visibleTo: 'staff' }, meeting, season).visibleTo, 'staff');
  assert.equal(rotaChangelog(slot, '', { ...series, visibleTo: 'nonsense' }, meeting, season).visibleTo, 'internal');
  assert.equal(rotaChangelog(slot, '', { page: 'group-meetings.html' }, meeting, season).title, 'Group meeting 2099-01-05, slot 1');
  // A declined slot says not who declined it.
  assert.equal(rotaChangelog(slot, 'Slot opened', series, meeting, season).anonymous, true);
  // Hidden, not a rota's, no meeting on the rota for that date, or a season still a draft: not listed.
  assert.equal(rotaChangelog(slot, '', { page: 'reading-group.html', hidden: true }, meeting, season), null);
  assert.equal(rotaChangelog(slot, '', { page: 'events.html' }, meeting, season), null);
  assert.equal(rotaChangelog(slot, '', null, meeting, season), null);
  assert.equal(rotaChangelog(slot, '', series, null, season), null);
  assert.equal(rotaChangelog(slot, '', series, meeting, null), null);
  assert.equal(rotaChangelog(slot, '', series, meeting, { publicationState: 'draft' }), null);
});

// The pages: one template makes every rota's, and hands the script its row.
const fs = require('node:fs'), path = require('node:path');
const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('each rota has a page, made from the one template with its row on #rota', () => {
  assert.deepEqual(Rotas.all.map(r => r.page), ['group-meetings.html', 'reading-group.html']);
  for (const r of Rotas.all) {
    assert.match(r.page, /^[a-z0-9-]+\.html$/);
    assert.ok(r.title && r.one && r.the && r.about, r.page + ' needs a title, what one meeting is called and how to speak of them');
  }
  assert.deepEqual(Rotas.all.filter(r => r.first).map(r => r.page), [Rotas.FIRST]);
  const template = source('src/pages/events/rotas.njk');
  assert.match(template, /pagination: \{ data: "rotas", size: 1, alias: "rota" \}/);
  assert.match(template, /permalink: "\{\{ rota\.page \}\}"/);
  assert.match(template, /id="rota" data-rota="\{\{ rota\.page \}\}" data-one="\{\{ rota\.one \}\}" data-the="\{\{ rota\.the \}\}" data-about="\{\{ rota\.about \}\}"/);
  assert.match(template, /area: "events"/);
  assert.equal(fs.existsSync(path.join(__dirname, '../src/pages/group-meetings.html')), false, 'the template makes group-meetings.html: a second file would clash');
  assert.match(source('src/_data/rotas.js'), /functions\/rota-kinds\.js/);
});

test('every page has the rota table, for Search’s sections and to send a rota’s series to its rota', () => {
  assert.match(source('eleventy.config.js'), /'functions\/rota-kinds\.js': 'assets\/js\/rota-kinds\.js'/);
  const base = source('src/_includes/layouts/base.njk');
  assert.ok(base.indexOf('assets/js/rota-kinds.js') >= 0 && base.indexOf('assets/js/rota-kinds.js') < base.indexOf('assets/js/search-box.js'));
  assert.equal(source('src/pages/events/series.njk').indexOf('rota-kinds.js'), -1, 'loaded once, by the layout');
  assert.match(source('src/assets/js/pages/series.js'), /BoldRotas\.rotaOf\(s\.page\) && !editMode\) \{ location\.replace\(s\.page\)/);
});

test('the table loads in a page as BoldRotas', () => {
  const sandbox = { self: {} };
  require('node:vm').runInNewContext(source('functions/rota-kinds.js'), sandbox);
  assert.equal(sandbox.self.BoldRotas.rotaOf('reading-group.html').title, 'Reading group');
  assert.equal(sandbox.self.BoldRotas.rotaOf('events.html'), null);
});

// ---------- a paper rota's slots ----------
test('only a paper rota’s slots carry a paper; the group meetings’ are left as they were', () => {
  assert.equal(Rotas.rotaOf('reading-group.html').paper, true);
  assert.ok(!Rotas.rotaOf('group-meetings.html').paper);
  assert.deepEqual(Rotas.all.map((r) => r.paper), [false, true]);
  assert.deepEqual(Rotas.paperOf('group-meetings.html', { paperUrl: 'https://example.org', abstract: 'a', why: 'w' }), {});
  assert.deepEqual(Rotas.paperOf('nothing.html', { why: 'w' }), {});
  assert.deepEqual(Rotas.paperOf('reading-group.html', { paperUrl: 'https://example.org', why: 'w', topic: 'not part of it' }), { paperUrl: 'https://example.org', abstract: '', why: 'w' });
  assert.deepEqual(Rotas.paperOf('reading-group.html', {}), { paperUrl: '', abstract: '', why: '' });
  assert.deepEqual(Rotas.paperOf('reading-group.html', null), { paperUrl: '', abstract: '', why: '' });
});

test('a paper is checked: its title, an HTTPS link, its abstract and why, each within its length', () => {
  const ok = { topic: 'T'.repeat(300), paperUrl: 'https://example.org/p', abstract: 'a'.repeat(5000), why: 'w'.repeat(600) };
  assert.equal(Rotas.paperProblem(ok), '');
  assert.equal(Rotas.paperProblem({}), '', 'nothing is required: a presenter fills it in over time');
  assert.equal(Rotas.paperProblem(undefined), '');
  assert.match(Rotas.paperProblem({ ...ok, topic: 'T'.repeat(301) }), /title to 300/);
  assert.match(Rotas.paperProblem({ ...ok, abstract: 'a'.repeat(5001) }), /abstract to 5000/);
  assert.match(Rotas.paperProblem({ ...ok, why: 'w'.repeat(601) }), /why you chose it to 600/);
  for (const bad of ['http://example.org/p', 'example.org/p', 'https://exa mple.org', 'javascript:alert(1)', 'https://' + 'x'.repeat(2000)])
    assert.match(Rotas.paperProblem({ ...ok, paperUrl: bad }), /HTTPS/, bad);
});

test('Search finds a paper by its abstract and why, and a talk as before', () => {
  const slot = { presenterSlackId: 'U1', topic: 'A paper', date: '2026-01-15', slotNumber: 1, paperUrl: 'https://example.org/p', abstract: 'Wombats', why: 'Quokkas' };
  assert.equal(Rotas.searchItems('reading-group.html', '', [], [slot], { U1: 'Test Person' })[1].text, 'Test Person A paper  Wombats Quokkas');
  assert.equal(Rotas.searchItems('group-meetings.html', '', [], [{ presenterSlackId: 'U1', topic: 'A talk', format: 'long', date: '2026-01-12', slotNumber: 1 }], { U1: 'Test Person' })[1].text, 'Test Person A talk long');
});

test('the rota template tells the page script when its rota is a paper rota', () => {
  assert.match(source('src/pages/events/rotas.njk'), /\{% if rota\.paper %\} data-paper="true"\{% endif %\}/);
});

test('only the reading group’s organisers set its presenters; the template tells the page script', () => {
  // Two switches: its own presenter pool, and open slots asked for. The reading group has both, the group meetings neither.
  assert.deepEqual(Rotas.all.map((r) => [r.pool, r.ask]), [[false, false], [true, true]]);
  assert.equal('assign' in Rotas.all[1], false);
  assert.deepEqual([{}, { pool: true }, { ask: true }, null].map(Rotas.arranged), [false, true, true, false]);
  assert.match(source('src/pages/events/rotas.njk'), /\{% if rota\.pool %\} data-pool="true"\{% endif %\}\{% if rota\.ask %\} data-ask="true"\{% endif %\}/);
});

// ---------- pushing presenters back a week ----------
// m('2099-01-05', 'A', '-'): a meeting with slot 1 taken and slot 2 open; '!' marks a slot that can't take anyone.
const m = (date, ...slots) => ({ date, slots: slots.map((x, i) => ({ id: date + '/' + (i + 1), slotNumber: i + 1, taken: /^[A-Z]/.test(x), fixed: x.endsWith('!') })) });

test('pushing back moves each meeting’s presenters to the next, up to the first with nobody on it', () => {
  const plan = Rotas.shiftPlan([m('d1', 'A'), m('d2', 'B'), m('d3', '-'), m('d4', 'C')]);
  // The last first, so that applying them in order never overwrites someone not yet moved; d4 is beyond the gap.
  assert.deepEqual(plan, { moves: [{ from: 'd2/1', to: 'd3/1' }, { from: 'd1/1', to: 'd2/1' }] });
  assert.deepEqual(Rotas.shiftPlan([m('d1', 'A'), m('d2', '-')]), { moves: [{ from: 'd1/1', to: 'd2/1' }] });
});

test('each presenter keeps their slot number; an open slot beside them moves nobody', () => {
  assert.deepEqual(Rotas.shiftPlan([m('d1', 'A', '-', 'C'), m('d2', '-', '-', '-')]), { moves: [{ from: 'd1/1', to: 'd2/1' }, { from: 'd1/3', to: 'd2/3' }] });
});

test('pushing back is refused, whole, when there is nowhere to go', () => {
  assert.match(Rotas.shiftPlan([]).error, /No such meeting/);
  assert.match(Rotas.shiftPlan([m('d1', '-'), m('d2', '-')]).error, /Nobody presents/);
  assert.match(Rotas.shiftPlan([m('d1', 'A')]).error, /Add a meeting with open slots after the last one/);
  assert.match(Rotas.shiftPlan([m('d1', 'A'), m('d2', 'B')]).error, /Add a meeting/);
  assert.match(Rotas.shiftPlan([m('d1', 'A', 'B'), m('d2', '-')]).error, /The meeting on d2 has no slot 2/);
  // A swap or offer pending on someone who would move; a BOLD discussion where they would land.
  assert.match(Rotas.shiftPlan([m('d1', 'A!'), m('d2', '-')]).error, /pending on d1/);
  assert.match(Rotas.shiftPlan([m('d1', 'A'), m('d2', '-!')]).error, /Slot 1 on d2 is a BOLD discussion or has a change pending/);
  assert.match(Rotas.shiftPlan([m('d1', 'A'), m('d2', 'B!'), m('d3', '-')]).error, /pending on d2/);
});

// ---------- the order a rota is drawn in ----------
// A stand-in for Math.random that gives these numbers in turn.
const dice = (...values) => { let i = 0; return () => values[i++ % values.length]; };
const person = (id, institution) => ({ id, institution });

test('whoever never presented comes first, in the random order; the rest by when they last presented', () => {
  const pool = [person('a'), person('b'), person('c'), person('d'), person('e')];
  const last = { a: '2026-03-02', c: '2025-11-10', e: '2026-05-18' };
  // b draws 0.9 and d draws 0.1: d before b. Then c (longest ago), a, and e, the most recent, last.
  assert.deepEqual(Rotas.draftOrder(pool, last, dice(0.5, 0.9, 0.5, 0.1, 0.5)), ['d', 'b', 'c', 'a', 'e']);
  assert.deepEqual(Rotas.draftOrder(pool, last, dice(0.5, 0.1, 0.5, 0.9, 0.5)), ['b', 'd', 'c', 'a', 'e']);
});

test('the most recent presenters come last whatever their institutions', () => {
  const pool = [person('new1', 'X'), person('old1', 'X'), person('old2', 'X'), person('old3', 'Y')];
  const last = { old1: '2026-01-05', old2: '2026-02-02', old3: '2026-03-02' };
  assert.deepEqual(Rotas.draftOrder(pool, last, dice(0.5)), ['new1', 'old1', 'old2', 'old3']);
});

test('two who last presented the same day are ordered by the draw', () => {
  const pool = [person('a'), person('b')], last = { a: '2026-01-05', b: '2026-01-05' };
  assert.deepEqual(Rotas.draftOrder(pool, last, dice(0.9, 0.1)), ['b', 'a']);
  assert.deepEqual(Rotas.draftOrder(pool, last, dice(0.1, 0.9)), ['a', 'b']);
});

test('among those who never presented, institutions are mixed', () => {
  // Drawn in the order a, b, c, d, e, f: three of X then three of Y.
  const pool = [person('a', 'X'), person('b', 'X'), person('c', 'X'), person('d', 'Y'), person('e', 'Y'), person('f', 'Y')];
  assert.deepEqual(Rotas.draftOrder(pool, {}, dice(0.1, 0.2, 0.3, 0.4, 0.5, 0.6)), ['a', 'd', 'b', 'e', 'c', 'f']);
  // Too many of one to keep apart: as far as it goes, then the rest in their drawn order.
  const lopsided = [person('a', 'X'), person('b', 'X'), person('c', 'X'), person('d', 'Y')];
  assert.deepEqual(Rotas.draftOrder(lopsided, {}, dice(0.1, 0.2, 0.3, 0.4)), ['a', 'd', 'b', 'c']);
  // Institutions compare whatever their case or spacing; someone with none recorded clashes with nobody.
  assert.deepEqual(Rotas.draftOrder([person('a', 'UCL'), person('b', ' ucl '), person('c', 'Oxford')], {}, dice(0.1, 0.2, 0.3)), ['a', 'c', 'b']);
  assert.deepEqual(Rotas.draftOrder([person('a', ''), person('b', ''), person('c', 'X')], {}, dice(0.1, 0.2, 0.3)), ['a', 'b', 'c']);
});

test('everyone in the pool is drawn exactly once, whatever the draw', () => {
  const pool = Array.from({ length: 25 }, (_, i) => person('p' + i, ['X', 'Y', 'Z'][i % 3]));
  const last = Object.fromEntries(pool.filter((_, i) => i % 4 === 0).map((p, i) => [p.id, '2026-0' + (1 + i % 9) + '-01']));
  for (let run = 0; run < 50; run++) {
    const order = Rotas.draftOrder(pool, last);   // Math.random, as on the server
    assert.deepEqual(order.slice().sort(), pool.map((p) => p.id).sort());
    // Never-presented all before anyone who has; those in date order.
    const firstOld = order.findIndex((id) => last[id]);
    assert.ok(order.slice(firstOld).every((id) => last[id]));
    const dates = order.slice(firstOld).map((id) => last[id]);
    assert.deepEqual(dates, dates.slice().sort());
  }
  assert.deepEqual(Rotas.draftOrder([], {}), []);
  assert.deepEqual(Rotas.draftOrder(undefined, undefined), []);
  assert.deepEqual(Rotas.draftOrder([person('a'), person('a'), null, {}], {}), ['a'], 'someone listed twice is drawn once');
});

test('never having presented outranks institutional balance: those who haven’t all come first, even from one institution', () => {
  // Three who never presented, all at X; two who have, at Y, who would break the run of X up if balance came first.
  const pool = [person('new1', 'X'), person('old1', 'Y'), person('new2', 'X'), person('old2', 'Y'), person('new3', 'X')];
  const order = Rotas.draftOrder(pool, { old1: '2026-01-05', old2: '2026-02-02' }, dice(0.3, 0.5, 0.1, 0.5, 0.2));
  assert.deepEqual(order, ['new2', 'new3', 'new1', 'old1', 'old2']);
});

// ---------- what a rota sends ----------
test('each rota message is a feature of its own: listed under Pilots, grouped in Settings, and one people can turn off', () => {
  const index = source('functions/index.js'), rota = source('functions/group-rota.js');
  const kinds = require('../functions/notify-kinds').KINDS.flatMap((k) => k.items.flatMap((i) => i.features));
  for (const key of ['rota-published', 'rota-turn', 'rota-organisers']) {
    assert.match(index, new RegExp("'" + key + "': '"), key + ' in PILOTS');
    assert.match(rota, new RegExp("'" + key + "'"), key + ' sent by the rota');
    assert.match(source('src/assets/js/pages/settings.js'), new RegExp("'" + key + "'"), key + ' in a Settings group');
    assert.ok(kinds.includes(key), key + ' in a notification kind');
  }
  // Each goes through pilotSlack, so it starts in pilot; none posts to Slack directly.
  assert.match(rota, /pilotSlack\(botToken\.value\(\), TELLS\[kind\]\[0\], TELLS\[kind\]\[1\]/);
  assert.doesNotMatch(rota, /chat\.postMessage/);
  // The morning's reminders are the server's own: not something the agents' API can call.
  assert.match(index, /k !== 'groupRotaTurns' && k !== 'groupRotaTurnReminders'/);
  // Monday's ask goes at 09:00, Wednesday's and Friday's reminders at 12:00, London time.
  assert.match(rota, /groupRotaTurns: onSchedule\(\{ schedule: '0 9 \* \* 1', timeZone: 'Europe\/London'/);
  assert.match(rota, /groupRotaTurnReminders: onSchedule\(\{ schedule: '0 12 \* \* 3,5', timeZone: 'Europe\/London'/);
});

// ---------- the announcement draft ----------
const paper = { name: 'Ada Example', title: 'A Paper', paperUrl: 'https://example.org/p', abstract: 'It finds things.', why: 'It bears on our work.' };

test('the announcement says when, who and what, then why, the link and the abstract', () => {
  assert.equal(Rotas.announcement('reading-group.html', paper, '2026-12-21', '2026-12-14'),
    '@channel next Monday (21st December), Ada Example will present A Paper at the reading group. Ada says: “It bears on our work.”\n\nPaper: https://example.org/p\n\nAbstract: It finds things.');
});

test('a fortnight or more ahead it is the date alone, with no brackets', () => {
  assert.match(Rotas.announcement('reading-group.html', paper, '2026-12-21', '2026-12-07'), /^@channel on Monday 21st December, Ada Example will present/);
  assert.match(Rotas.announcement('reading-group.html', paper, '2026-12-21', '2026-12-08'), /^@channel next Monday \(21st December\), /);
});

test('the day is said as someone would: today, tomorrow, next weekday', () => {
  const said = (date, today) => Rotas.dayPhrase(date, today);
  assert.equal(said('2026-12-21', '2026-12-21'), 'today');
  assert.equal(said('2026-12-21', '2026-12-20'), 'tomorrow');
  assert.equal(said('2026-12-21', '2026-12-19'), 'next Monday');   // two days before
  assert.equal(said('2026-12-21', '2026-12-18'), 'next Monday');   // the Friday before
  assert.equal(said('2026-12-21', '2026-12-15'), 'next Monday');   // six days before
  assert.equal(said('2026-12-21', '2026-12-14'), 'next Monday');   // a week before
  assert.equal(said('2026-12-21', '2026-12-08'), 'next Monday');   // thirteen days
  assert.equal(said('2026-12-21', '2026-12-07'), 'on Monday');     // a fortnight or more
  assert.equal(said('2026-12-21', '2026-12-25'), 'on Monday');     // already held
  assert.equal(said('2026-12-24', '2026-12-21'), 'next Thursday');
});

test('dates carry their ordinal: 1st, 2nd, 3rd, 4th, 11th to 13th, 21st to 23rd, 31st', () => {
  const day = (date) => /\((\d+\w\w) /.exec(Rotas.announcement('reading-group.html', paper, date, date))[1];
  assert.deepEqual(['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-11', '2026-03-12', '2026-03-13', '2026-03-21', '2026-03-22', '2026-03-23', '2026-03-30', '2026-03-31'].map(day),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '30th', '31st']);
});

test('what the presenter hasn’t given yet is left out, not written as blank', () => {
  assert.equal(Rotas.announcement('reading-group.html', { name: 'Ada Example', title: 'A Paper' }, '2026-12-21', '2026-12-20'),
    '@channel tomorrow (21st December), Ada Example will present A Paper at the reading group.');
  assert.equal(Rotas.announcement('reading-group.html', { name: 'Ada Example', title: 'A Paper', abstract: '  Spaces around.  ' }, '2026-12-21', '2026-12-20'),
    '@channel tomorrow (21st December), Ada Example will present A Paper at the reading group.\n\nAbstract: Spaces around.');
  assert.match(Rotas.announcement('reading-group.html', {}, '2026-12-21', '2026-12-20'), /someone will present a paper at the reading group\.$/);
  assert.equal(Rotas.announcement('nothing.html', paper, '2026-12-21', '2026-12-20'), '');
  assert.equal(Rotas.announcement('reading-group.html', paper, 'not a date', '2026-12-20'), '');
});

test('moving the rotas’ changes out of the site’s changelog: each goes with its series and that series’ audience', () => {
  const { planEntry } = require('../scripts/migrate-rota-changelog.cjs');
  const gm = { id: 'gm', page: 'group-meetings.html', visibleTo: 'internal' }, rg = { id: 'rg', page: 'reading-group.html', visibleTo: 'staff' };
  const byPage = new Map([[gm.page, gm], [rg.page, rg]]), byId = new Map([['gm', gm], ['rg', rg]]);
  const entry = { collection: 'groupRotaSlots', docId: 's', at: 1, title: 'A slot' };
  // By its slot's series; a slot from before slots named one, or deleted since, by its page (none: the first rota's).
  assert.deepEqual(planEntry({ ...entry, page: 'group-meetings.html' }, { seriesId: 'rg' }, byPage, byId).move, { ...entry, page: 'group-meetings.html', series: 'rg', visibleTo: 'staff' });
  assert.deepEqual(planEntry({ ...entry, page: 'reading-group.html' }, null, byPage, byId).move, { ...entry, page: 'reading-group.html', series: 'rg', visibleTo: 'staff' });
  assert.deepEqual(planEntry(entry, {}, byPage, byId).move, { ...entry, series: 'gm', visibleTo: 'internal' });
  // A series that names no audience is BOLD-internal's, as everywhere.
  assert.equal(planEntry(entry, null, new Map([[gm.page, { id: 'gm', page: gm.page }]]), new Map()).move.visibleTo, 'internal');
  // Nothing is kept of a hidden series, or of a rota with no series.
  assert.equal(planEntry(entry, null, new Map([[gm.page, { ...gm, hidden: true }]]), new Map()).drop, 'its series is hidden');
  assert.equal(planEntry({ ...entry, page: 'reading-group.html' }, null, new Map([[gm.page, gm]]), new Map()).drop, 'no rota series for it');
});
