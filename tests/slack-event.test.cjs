// /event in Slack: reading an announcement into an event (functions/slack-event.js) — the dates (the
// year guessed when it isn't given), the kind (a series or a one-off), the preview, and reading it back.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const E = require('../functions/slack-event.js');

const TODAY = '2026-12-17';
const SERIES = [{ id: 'collaboration-week', title: 'Collaboration week' }, { id: 'festival', title: 'The Festival' }];
const blk = (v, id) => v.blocks.find((b) => b.block_id === id);
const values = (o) => ({
  title: { v: { value: o.title } },
  kind: { v: { selected_option: { value: o.kind } } },
  start: { v: { selected_date: o.start } },
  end: { v: { selected_date: o.end } },
  place: { v: { value: o.place } },
  description: { v: { value: o.description } },
  visible: { v: { selected_option: { value: o.visible } } },
});

test('the dates: no year, so the next upcoming one; a one-day one ends on its first day', () => {
  assert.deepStrictEqual(E.datesOf({ startDate: '2027-03-03', endDate: '2027-03-05' }, TODAY), { startDate: '2027-03-03', endDate: '2027-03-05' });
  assert.deepStrictEqual(E.datesOf({ startDate: '2027-03-03' }, TODAY), { startDate: '2027-03-03', endDate: '2027-03-03' });
  // "3rd to 5th of March" read this year is in the past → next year.
  assert.deepStrictEqual(E.datesOf({ startDate: '2026-03-03', endDate: '2026-03-05' }, TODAY), { startDate: '2027-03-03', endDate: '2027-03-05' });
  // The end can't be before the start.
  assert.deepStrictEqual(E.datesOf({ startDate: '2027-03-05', endDate: '2027-03-03' }, TODAY), { startDate: '2027-03-05', endDate: '2027-03-05' });
  assert.strictEqual(E.datesOf({ startDate: 'not a date' }, TODAY).startDate, null);
});

test('the kind: an existing series, else a one-off; without a series list, a one-off', () => {
  assert.strictEqual(E.normalize({ title: 'BOLD Collaboration Week II', seriesId: 'collaboration-week', category: '' }, { series: SERIES, today: TODAY }).kind, 'collaboration-week');
  assert.strictEqual(E.normalize({ title: 'A talk', seriesId: '', category: 'talk' }, { series: SERIES, today: TODAY }).kind, 'talk');
  assert.strictEqual(E.normalize({ title: 'A talk', seriesId: 'nope', category: 'seminar' }, { series: SERIES, today: TODAY }).kind, 'seminar');
  assert.strictEqual(E.normalize({ title: 'A talk', seriesId: 'nope', category: 'weird' }, { series: SERIES, today: TODAY }).kind, 'other');
  assert.strictEqual(E.normalize({ title: 'A talk', category: 'talk' }, { series: [], today: TODAY }).kind, 'talk');
  assert.strictEqual(E.normalize({ title: 'x', category: 'nope' }, { series: [], today: TODAY }).kind, 'other');
});

test('normalize keeps what was read and caps the long fields', () => {
  const p = E.normalize({ title: 'BOLD Collaboration Week II', startDate: '2026-03-03', endDate: '2026-03-05', place: 'Oxford',
    description: 'Save the date. More info very shortly.', seriesId: 'collaboration-week' }, { series: SERIES, today: TODAY });
  assert.strictEqual(p.title, 'BOLD Collaboration Week II');
  assert.deepStrictEqual([p.startDate, p.endDate], ['2027-03-03', '2027-03-05']);
  assert.strictEqual(p.place, 'Oxford');
  assert.match(p.description, /Save the date/);
  assert.strictEqual(E.normalize({ title: 'x'.repeat(300) }, { series: SERIES, today: TODAY }).title.length, 120);
});

test('the prompt names today, the recurring events and the announcement', () => {
  const p = E.parsePrompt({ text: 'Hello: save the date, Collaboration Week II, 3rd to 5th of March.', today: TODAY, series: SERIES });
  assert.match(p.user, /2026-12-17/);
  assert.match(p.user, /collaboration-week: Collaboration week/);
  assert.match(p.user, /3rd to 5th of March/);
  assert.match(p.system, /"seriesId"/);
});

test('a multi-day event carries "(Agenda TBC)" until the agenda is in; a one-day one does not', () => {
  assert.strictEqual(E.eventDescription('Save the date.', true), 'Save the date.\n\n' + E.AGENDA_TBC);
  assert.strictEqual(E.eventDescription('', true), E.AGENDA_TBC);
  assert.strictEqual(E.eventDescription('A single talk.', false), 'A single talk.');
  // It is not added twice when the description already says so.
  assert.strictEqual(E.eventDescription('Save the date.\n\n' + E.AGENDA_TBC, true), 'Save the date.\n\n' + E.AGENDA_TBC);
});

test('the dates as words', () => {
  assert.strictEqual(E.whenText('2027-03-03', '2027-03-03'), '3 March 2027');
  assert.strictEqual(E.whenText('2027-03-03', '2027-03-05'), '3–5 March 2027');
  assert.strictEqual(E.whenText('2027-03-30', '2027-04-02'), '30 March – 2 April 2027');
  assert.strictEqual(E.whenText('2026-12-30', '2027-01-02'), '30 December 2026 – 2 January 2027');
});

test('the preview, while it reads: the callback, its words, and the note', () => {
  const v = E.previewView({ p: { description: 'My announcement', kind: 'other', visible: 'internal' }, series: SERIES, meta: { email: 'a@b.org', channel: 'C1' }, reading: true });
  assert.strictEqual(v.callback_id, E.CALLBACK);
  assert.deepStrictEqual(JSON.parse(v.private_metadata), { email: 'a@b.org', channel: 'C1' });
  assert.strictEqual(blk(v, 'description').element.initial_value, 'My announcement');
  assert.match(v.blocks[v.blocks.length - 1].elements[0].text, /Reading/);
});

test('the preview, filled: the parse shows, and the effects say what creating it sets off', () => {
  const p = E.normalize({ title: 'BOLD Collaboration Week II', startDate: '2027-03-03', endDate: '2027-03-05', seriesId: 'collaboration-week' }, { series: SERIES, today: TODAY });
  const v = E.previewView({ p, series: SERIES, meta: {} });
  assert.strictEqual(blk(v, 'title').element.initial_value, 'BOLD Collaboration Week II');
  assert.strictEqual(blk(v, 'kind').element.initial_option.value, 'collaboration-week');
  assert.strictEqual(blk(v, 'start').element.initial_date, '2027-03-03');
  assert.strictEqual(blk(v, 'end').element.initial_date, '2027-03-05');
  assert.match(blk(v, 'description').element.initial_value, /Agenda TBC/);
  assert.match(v.blocks[v.blocks.length - 1].elements[0].text, /3–5 March 2027/);
  assert.match(v.blocks[v.blocks.length - 1].elements[0].text, /BOLD-internal and above/);
  // The kind's options hold the one-offs and the recurring events.
  const groups = blk(v, 'kind').element.option_groups.map((g) => g.label.text).join(' / ');
  assert.match(groups, /One-off/);
  assert.match(groups, /An existing series/);
});

test('reading the preview back', () => {
  const f = E.viewFrom(values({ title: 'Week II', kind: 'collaboration-week', start: '2027-03-03', end: '2027-03-05', place: 'Oxford', description: 'More soon.', visible: 'internal' }), SERIES);
  assert.deepStrictEqual(f, { title: 'Week II', kind: 'collaboration-week', startDate: '2027-03-03', endDate: '2027-03-05', place: 'Oxford', description: 'More soon.', visible: 'internal' });
  // An empty end means the same day.
  assert.strictEqual(E.viewFrom(values({ title: 'A talk', kind: 'talk', start: '2027-03-03', end: '', place: '', description: '', visible: 'everyone' }), SERIES).endDate, '2027-03-03');
});

test('reading the preview back: what to fix goes back to the form', () => {
  assert.ok(E.viewFrom(values({ title: '', kind: 'talk', start: '2027-03-03', end: '', place: '', description: '', visible: 'internal' }), SERIES).errors.title);
  assert.ok(E.viewFrom(values({ title: 'x', kind: 'nope', start: '2027-03-03', end: '', place: '', description: '', visible: 'internal' }), SERIES).errors.kind);
  assert.ok(E.viewFrom(values({ title: 'x', kind: 'talk', start: '', end: '', place: '', description: '', visible: 'internal' }), SERIES).errors.start);
  assert.ok(E.viewFrom(values({ title: 'x', kind: 'talk', start: '2027-03-05', end: '2027-03-03', place: '', description: '', visible: 'internal' }), SERIES).errors.end);
  assert.ok(E.viewFrom(values({ title: 'x', kind: 'talk', start: '2027-03-03', end: '', place: '', description: '', visible: 'mars' }), SERIES).errors.visible);
  // A series kind is fine even though it is not a one-off.
  assert.ok(!E.viewFrom(values({ title: 'x', kind: 'festival', start: '2027-03-03', end: '', place: '', description: '', visible: 'internal' }), SERIES).errors);
});

test('who can see it, as words', () => {
  assert.strictEqual(E.visibleLabel('internal'), 'BOLD-internal and above');
  assert.strictEqual(E.visibleLabel('exec'), 'BOLD-exec');
  assert.strictEqual(E.visibleLabel('everyone'), 'Everyone signed in');
  assert.strictEqual(E.visibleLabel('nope'), 'nope');
});

test('the pilot note: what confirming would do (nothing is created until it is live)', () => {
  const t = E.outcomeText({ title: 'BOLD Collaboration Week II', kind: 'collaboration-week', startDate: '2027-03-03', endDate: '2027-03-05', visibleTo: 'internal' }, SERIES);
  assert.match(t, /BOLD Collaboration Week II/);
  assert.match(t, /Collaboration week/);     // the series' label, not an id
  assert.match(t, /3–5 March 2027/);
  assert.match(t, /BOLD-internal and above/); // the calendar invite's group
  assert.match(t, /Agenda TBC/);               // multi-day, no agenda yet
  assert.match(t, /probation/);
  assert.match(t, /Slack thread/);
  // A one-day one-off: no agenda note, and its own visibility.
  const o = E.outcomeText({ title: 'A talk', kind: 'talk', startDate: '2027-03-03', endDate: '2027-03-03', visibleTo: 'everyone' }, SERIES);
  assert.doesNotMatch(o, /Agenda TBC/);
  assert.match(o, /Everyone signed in/);
});

test('the preview says it is a pilot, and that nothing is created yet', () => {
  const p = E.normalize({ title: 'Week II', startDate: '2027-03-03', endDate: '2027-03-05', seriesId: 'collaboration-week' }, { series: SERIES, today: TODAY });
  const v = E.previewView({ p, series: SERIES, meta: {}, pilot: true });
  assert.match(v.blocks[v.blocks.length - 1].elements[0].text, /Pilot/);
  assert.match(v.blocks[v.blocks.length - 1].elements[0].text, /nothing is created/);
  // Not a pilot: it says it is creating it, and says nothing of a pilot.
  const l = E.previewView({ p, series: SERIES, meta: {} });
  assert.match(l.blocks[l.blocks.length - 1].elements[0].text, /Creating it/);
  assert.doesNotMatch(l.blocks[l.blocks.length - 1].elements[0].text, /Pilot/);
});
