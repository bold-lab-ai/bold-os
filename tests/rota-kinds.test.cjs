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
