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
