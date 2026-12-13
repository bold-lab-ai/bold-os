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
    { date: '2099-01-05', slotNumber: 1, page: 'reading-group.html', title: 'Reading group 2099-01-05, slot 1', anonymous: false });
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
  assert.deepEqual(Rotas.all.map((r) => r.assign), [false, true]);
  assert.match(source('src/pages/events/rotas.njk'), /\{% if rota\.assign %\} data-assign="true"\{% endif %\}/);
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
