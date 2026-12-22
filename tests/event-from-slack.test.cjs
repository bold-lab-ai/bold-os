// /event (functions/event-from-slack.js): the announcement's /event marker (its first or last word),
// the LLM's read of it, a channel's width, and its days' "(Agenda TBC)" title.
const test = require('node:test');
const assert = require('node:assert');
const F = require('../functions/event-from-slack');

test('/event is read at the start or the end of the message, never in the middle', () => {
  assert.deepStrictEqual(F.detect('/event Collaboration Week II, 14–16 May, Oxford'), { text: 'Collaboration Week II, 14–16 May, Oxford' });
  assert.deepStrictEqual(F.detect('Collaboration Week II, 14–16 May, Oxford /event'), { text: 'Collaboration Week II, 14–16 May, Oxford' });
  assert.deepStrictEqual(F.detect('Collaboration Week II\n14–16 May\nOxford\n/event'), { text: 'Collaboration Week II\n14–16 May\nOxford' });
  assert.strictEqual(F.detect('/event'), null, 'nothing to read');
  assert.strictEqual(F.detect('/event '), null, 'nothing to read');
  assert.strictEqual(F.detect('/eventx Collaboration Week II'), null, 'not the marker');
  assert.strictEqual(F.detect('Collaboration Week II /event more'), null, 'in the middle');
  assert.strictEqual(F.detect('x/event Collaboration Week II'), null, 'inside a word');
  assert.strictEqual(F.detect('Collaboration Week II /EVENT'), null, 'its own case');
  assert.strictEqual(F.detect('Collaboration Week II, 14–16 May, Oxford'), null, 'no marker');
});

test('a day is a real one, as given', () => {
  assert.strictEqual(F.realDay('2027-05-14'), '2027-05-14');
  assert.strictEqual(F.realDay(' 2027-02-28 '), '2027-02-28');
  assert.strictEqual(F.realDay('2027-02-30'), '');
  assert.strictEqual(F.realDay('2027-13-01'), '');
  assert.strictEqual(F.realDay('2027-0-14'), '');
  assert.strictEqual(F.realDay('May 14'), '');
  assert.strictEqual(F.realDay(''), '');
});

test('its read is kept to what it can be, and a series to one it was given', () => {
  const series = ['collaboration-week', 'festival'];
  const v = F.cleanParse({
    title: '  Collaboration Week II  ', start: '2027-05-14', end: '2027-05-16',
    place: 'Oxford', description: 'Agents all week.', agenda: 'https://bold-lab.ai/agents/agenda',
    series: 'collaboration-week' }, series);
  assert.deepStrictEqual(v, {
    title: 'Collaboration Week II', startDate: '2027-05-14', endDate: '2027-05-16',
    place: 'Oxford', description: 'Agents all week.', agenda: 'https://bold-lab.ai/agents/agenda', series: 'collaboration-week' });
  assert.strictEqual(F.cleanParse({ title: 'T', start: '2027-05-14' }, series).endDate, '2027-05-14', 'one day: it ends when it starts');
  assert.strictEqual(F.cleanParse({ title: 'T', start: '2027-05-14', series: 'nope' }, series).series, '', 'a series it was not given');
  assert.strictEqual(F.cleanParse({ title: 'T'.repeat(150), start: '2027-05-14' }, series).title.length, 120);
  assert.strictEqual(F.cleanParse({ title: 'T', start: '2027-05-14', agenda: 'a'.repeat(600) }, series).agenda.length, 500);
  assert.throws(() => F.cleanParse({ start: '2027-05-14' }, series), /title/i);
  assert.throws(() => F.cleanParse({ title: 'T' }, series), /day/);
  assert.throws(() => F.cleanParse({ title: 'T', start: 'May 14' }, series), /day/);
  assert.throws(() => F.cleanParse({ title: 'T', start: '2027-05-16', end: '2027-05-14' }, series), /before it starts/);
});

test('a reply’s agenda is what it says, or nothing', () => {
  assert.strictEqual(F.cleanAgenda({ agenda: 'Day 1: talks, Day 2: workshops' }), 'Day 1: talks, Day 2: workshops');
  assert.strictEqual(F.cleanAgenda({ agenda: ' ' }), '');
  assert.strictEqual(F.cleanAgenda(null), '');
  assert.strictEqual(F.cleanAgenda({ agenda: 'a'.repeat(600) }).length, 500);
});

test('a channel is wide enough when every BOLD-internal and above is in it', () => {
  const need = [
    { email: 'a@b.c', slackId: 'U1' },
    { email: 'd@e.f', slackId: 'U2' },
    { email: 'g@h.i', slackId: '' }
  ];
  assert.deepStrictEqual(F.missingInternals(need, ['U1', 'U2', 'U3']), ['g@h.i'], 'no Slack: can’t be in it');
  assert.deepStrictEqual(F.missingInternals(need, ['U1', 'U2', 'U3', 'U4']), ['g@h.i']);
  assert.deepStrictEqual(F.missingInternals([{ email: 'a@b.c', slackId: 'U1' }], ['U2']), ['a@b.c'], 'Slack ids as Slack has them');
  assert.deepStrictEqual(F.missingInternals([], ['U1']), []);
});

test('its days are marked “(Agenda TBC)” until the agenda is in', () => {
  assert.strictEqual(F.eventSummary({ title: 'Collaboration Week II', agendaTbc: true }), 'Collaboration Week II (Agenda TBC)');
  assert.strictEqual(F.eventSummary({ title: 'Collaboration Week II', agendaTbc: false }), 'Collaboration Week II');
  assert.strictEqual(F.eventSummary({ title: 'Collaboration Week II' }), 'Collaboration Week II');
  assert.strictEqual(F.eventSummary(null), '');
});

test('its days, in words, as the site says them', () => {
  assert.strictEqual(F.when('2027-05-14', '2027-05-16'), '14–16 May 2027');
  assert.strictEqual(F.when('2027-05-14'), '14 May 2027');
  assert.strictEqual(F.when('2027-05-30', '2027-06-02'), '30 May – 2 June 2027');
  assert.strictEqual(F.when('2027-05-14', '2028-01-02'), '14 May 2027 – 2 January 2028');
});
