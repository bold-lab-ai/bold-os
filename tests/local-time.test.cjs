// Each person's timezone is their Slack profile's (functions/local-time.js; people/{slackId}.tz, 2026-11-27):
// a London meeting's time where they are.
// Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const L = require('../functions/local-time.js');
const { slackTz } = require('../functions/index.js')._internal;

const at = (iso) => Date.parse(iso);
const pick = (x) => ({ date: x.date, time: x.time });
const NY = 'America/New_York', TOKYO = 'Asia/Tokyo';

test('a timezone this runtime doesn’t know, or none, is London', () => {
  assert.strictEqual(L.zone(NY), NY);
  assert.strictEqual(L.zone('Nowhere/Else'), L.LONDON);
  assert.strictEqual(L.zone(''), L.LONDON);
  assert.strictEqual(L.zone(undefined), L.LONDON);
});

test('the clock somewhere, and the instant a clock shows a time, across a change of clocks', () => {
  assert.deepStrictEqual(L.at('Pacific/Auckland', at('2026-11-27T12:00:00Z')), { date: '2026-11-28', day: 'SA', hour: 1, minute: 0, time: '01:00' });
  assert.strictEqual(L.instant('2026-01-15', '09:00', L.LONDON), at('2026-01-15T09:00:00Z'));
  assert.strictEqual(L.instant('2026-07-01', '09:00', L.LONDON), at('2026-07-01T08:00:00Z'));
  assert.strictEqual(L.instant('2026-07-01', '09:00', NY), at('2026-07-01T13:00:00Z'));
  // The day the UK's clocks go back: 09:00 is already winter time.
  assert.strictEqual(L.instant('2026-10-25', '09:00', L.LONDON), at('2026-10-25T09:00:00Z'));
});

test('a London meeting where its reader is: the time, and the day when it’s another', () => {
  const now = at('2026-11-27T12:00:00Z');
  const m = { day: 'MO', time: '14:00', minutes: 60 };
  assert.deepStrictEqual(L.meetingIn(m, NY, now), { day: 'MO', time: '09:00', end: '10:00', differs: true });
  assert.deepStrictEqual(L.meetingIn({ day: 'MO', time: '23:30', minutes: 60 }, TOKYO, now), { day: 'TU', time: '08:30', end: '09:30', differs: true });
  assert.deepStrictEqual(L.meetingIn({ day: 'MO', time: '01:00', minutes: 30 }, NY, now), { day: 'SU', time: '20:00', end: '20:30', differs: true });
});

test('where the clock reads as London’s, or the timezone isn’t known, it’s London’s time', () => {
  const now = at('2026-11-27T12:00:00Z'), m = { day: 'MO', time: '14:00', minutes: 90 };
  const london = { day: 'MO', time: '14:00', end: '15:30', differs: false };
  assert.deepStrictEqual(L.meetingIn(m, L.LONDON, now), london);
  assert.deepStrictEqual(L.meetingIn(m, 'Europe/Lisbon', now), london);
  assert.deepStrictEqual(L.meetingIn(m, 'Nowhere/Else', now), london);
  assert.deepStrictEqual(L.meetingIn(m, '', now), london);
  assert.strictEqual(L.meetingIn({ day: 'MO', time: '', minutes: 60 }, NY, now).differs, false);
});

test('the two places’ clocks don’t change together: the time is its next date’s', () => {
  const m = { day: 'MO', time: '14:00', minutes: 60 };
  // The UK goes back on 25 Oct 2026, the US on 1 Nov: on Monday 26 Oct New York is 4 hours behind, not 5.
  assert.strictEqual(L.meetingIn(m, NY, at('2026-10-25T12:00:00Z')).time, '10:00');
  assert.strictEqual(L.meetingIn(m, NY, at('2026-11-01T12:00:00Z')).time, '09:00');
});

test('one London date and time where its reader is', () => {
  assert.deepStrictEqual(L.fromLondon('2026-11-30', '14:00', TOKYO), { date: '2026-11-30', day: 'MO', hour: 23, minute: 0, time: '23:00' });
  assert.strictEqual(L.fromLondon('2026-11-30', '20:00', TOKYO).date, '2026-12-01');
});

test('and back to London: what a meeting dropped on the Calendar is saved as', () => {
  // A day shift each way.
  assert.deepStrictEqual(pick(L.toLondon('2026-12-01', '08:30', TOKYO)), { date: '2026-11-30', time: '23:30' });
  assert.deepStrictEqual(pick(L.toLondon('2026-11-29', '20:00', NY)), { date: '2026-11-30', time: '01:00' });
  // There and back, across each place's change of clocks (UK 25 Oct 2026, US 1 Nov 2026) and in half-hour zones.
  for (const tz of [NY, TOKYO, 'Asia/Kolkata', 'Asia/Kathmandu', 'Pacific/Auckland', L.LONDON]) {
    for (const date of ['2026-10-24', '2026-10-26', '2026-10-31', '2026-11-02', '2026-03-30', '2026-07-01']) {
      for (const time of ['00:15', '09:00', '14:00', '23:45']) {
        const h = L.fromLondon(date, time, tz);
        assert.deepStrictEqual(pick(L.toLondon(h.date, h.time, tz)), { date, time }, tz + ' ' + date + ' ' + time);
      }
    }
  }
  // Between the two changes New York is 4 hours behind London, not 5.
  assert.deepStrictEqual(pick(L.toLondon('2026-10-26', '10:00', NY)), { date: '2026-10-26', time: '14:00' });
  assert.deepStrictEqual(pick(L.toLondon('2026-11-02', '09:00', NY)), { date: '2026-11-02', time: '14:00' });
});

test('Slack’s timezone is kept only if it’s one this runtime knows', () => {
  assert.strictEqual(slackTz({ tz: NY }), NY);
  assert.strictEqual(slackTz({ tz: 'Nowhere/Else' }), '');
  assert.strictEqual(slackTz({}), '');
  assert.strictEqual(slackTz(null), '');
});

// The pages' wording (project-fields.js), loaded as the page loads it.
function fields(tz){
  const ctx = { BoldLocalTime: L, BOLD: tz === undefined ? {} : { timeZone: () => tz }, Date: class extends Date {
    static now(){ return at('2026-11-27T12:00:00Z'); }
  } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/project-fields.js'), 'utf8'), ctx);
  return ctx;
}

test('a meeting’s text where its reader is, with London’s time beside it', () => {
  const m = { day: 'MO', time: '14:00', minutes: 60, every: 2, until: '2026-12-18' };
  assert.strictEqual(fields(NY).meetingTextLocal(m), 'Mondays, 09:00–10:00 your time (14:00 London), every 2 weeks, until 18 Dec 2026');
  assert.strictEqual(fields(TOKYO).meetingTextLocal({ day: 'MO', time: '23:30', minutes: 60, every: 1 }), 'Tuesdays, 08:30–09:30 your time (Mondays 23:30 London)');
});

test('in London, or before the timezone is known, it’s the text as entered', () => {
  const m = { day: 'MO', time: '14:00', minutes: 60, every: 1 };
  assert.strictEqual(fields(L.LONDON).meetingTextLocal(m), 'Mondays, 14:00–15:00');
  assert.strictEqual(fields(L.LONDON).meetingTextLocal(m, ' · London time'), 'Mondays, 14:00–15:00 · London time');
  assert.strictEqual(fields(undefined).meetingTextLocal(m), 'Mondays, 14:00–15:00');
  // What a form asks to confirm stays London's.
  assert.strictEqual(fields(NY).meetingText(m), 'Mondays, 14:00–15:00');
  assert.strictEqual(fields(NY).meetingTextLocal(m, ' · London time'), 'Mondays, 09:00–10:00 your time (14:00 London)');
});

test('the meeting form and what it asks to confirm say London time to whoever isn’t on London’s clock', () => {
  const m = { day: 'MO', time: '14:00', minutes: 60, every: 1 };
  assert.strictEqual(fields(NY).meetingTextLondon(m), 'Mondays, 14:00–15:00, London time');
  assert.strictEqual(fields(L.LONDON).meetingTextLondon(m), 'Mondays, 14:00–15:00');
  assert.strictEqual(fields(undefined).meetingTextLondon(m), 'Mondays, 14:00–15:00');
  const form = (tz) => { const c = fields(tz); c.BOLD.escapeHtml = String; c.BOLD.linkNote = () => ''; return c.meetingEntryHtml(m); };
  assert.match(form(NY), /<span class="meeting-zone">London time<\/span>/);
  assert.doesNotMatch(form(L.LONDON), /meeting-zone/);
});
