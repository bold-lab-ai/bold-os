// /meeting in Slack (#325): the form, reading it back, and the Calendar event.
const test = require('node:test');
const assert = require('node:assert');
const M = require('../functions/slack-meeting.js');

const NOW = Date.UTC(2026, 10, 11, 14, 10);   // Wed 11 Nov 2026, 14:10 London (GMT)
const blk = (v, id) => v.blocks.find((b) => b.block_id === id);
const values = (o) => ({
  title: { v: { value: o.title } },
  when: { v: { selected_date_time: o.when } },
  minutes: { v: { selected_option: o.minutes === undefined ? null : { value: String(o.minutes) } } },
  notes: { v: { value: o.notes || null } },
  link: { v: { value: o.link || null } },
});

test('everyone in the channel with a BOLD.OS address, once each; bots and outsiders counted, not invited', () => {
  const w = M.inviteesOf(['U1', 'U2', 'B1', 'U3', 'U4'], {
    U1: { email: 'Ana@Example.org', name: 'Ana' }, U2: { email: 'ben@example.org', name: 'Ben' }, U3: { email: 'ana@example.org', name: 'Ana again' }, U4: { email: 'nope' } });
  assert.deepStrictEqual(w, { emails: ['ana@example.org', 'ben@example.org'], names: ['Ana', 'Ben'], others: 2 });
});

test('the form names whom it invites and starts on the next whole hour', () => {
  const v = M.formView({ triggerId: 't', title: 'Reading group', channelId: 'C1', channelName: 'proj-x', names: ['Ben', 'Ana'], others: 1, now: NOW }).view;
  assert.strictEqual(v.callback_id, M.CALLBACK);
  assert.deepStrictEqual(JSON.parse(v.private_metadata), { channel: 'C1', name: 'proj-x', tz: 'Europe/London' });
  assert.strictEqual(blk(v, 'title').element.initial_value, 'Reading group');
  assert.strictEqual(blk(v, 'when').element.initial_date_time, Date.UTC(2026, 10, 11, 15) / 1000);
  assert.strictEqual(blk(v, 'minutes').element.initial_option.value, '60');
  const ctx = v.blocks[v.blocks.length - 1].elements[0].text;
  assert.match(ctx, /the 2 people in #proj-x/);
  assert.match(ctx, /Ana and Ben\./);
  assert.match(ctx, /1 member with no BOLD\.OS account/);
  // Less than 30 minutes to the next hour: the one after.
  assert.strictEqual(M.nextSlot(Date.UTC(2026, 10, 11, 14, 45)), Date.UTC(2026, 10, 11, 16) / 1000);
});

test('a long list of names is cut short', () => {
  const names = Array.from({ length: 80 }, (_, i) => 'Person number ' + String(i).padStart(2, '0'));
  const t = M.namesText(names, 200);
  assert.ok(t.length <= 200);
  assert.match(t, / and \d+ others$/);
});

test('the form read back, and what to fix', () => {
  const when = Date.UTC(2026, 10, 12, 14) / 1000;
  assert.deepStrictEqual(M.meetingOf(values({ title: ' Sync ', when, minutes: 30, notes: 'Agenda' }), NOW),
    { title: 'Sync', start: when * 1000, minutes: 30, notes: 'Agenda', link: '', every: 0 });
  const bad = M.meetingOf(values({ title: '', when: Date.UTC(2026, 10, 10) / 1000, minutes: 7, link: 'http://x' }), NOW);
  assert.deepStrictEqual(Object.keys(bad.errors).sort(), ['link', 'minutes', 'title', 'when']);
  assert.match(bad.errors.when, /past/);
  assert.ok(M.meetingOf(values({ title: 'x', when: Date.UTC(2028, 0, 1) / 1000, minutes: 60 }), NOW).errors.when);
});

test('the event: a Google Meet, or the link given; every guest can change it', () => {
  const m = { title: 'Sync', start: Date.UTC(2026, 10, 12, 14), minutes: 90, notes: 'Agenda', link: '' };
  const ev = M.eventOf(m, ['a@x.org', 'b@x.org'], 'req-1', 'Set up by Ana.');
  assert.strictEqual(ev.start.dateTime, '2026-11-12T14:00:00.000Z');
  assert.strictEqual(ev.end.dateTime, '2026-11-12T15:30:00.000Z');
  assert.deepStrictEqual(ev.attendees, [{ email: 'a@x.org' }, { email: 'b@x.org' }]);
  assert.strictEqual(ev.description, 'Agenda\n\nSet up by Ana.');
  assert.strictEqual(ev.conferenceData.createRequest.requestId, 'req-1');
  assert.strictEqual(ev.guestsCanModify, true);
  const own = M.eventOf(Object.assign({}, m, { link: 'https://zoom.us/j/1' }), [], 'r', '');
  assert.strictEqual(own.location, 'https://zoom.us/j/1');
  assert.strictEqual(own.conferenceData, undefined);
});

test('when, in London time across the clocks changing', () => {
  assert.strictEqual(M.whenText(Date.UTC(2026, 10, 12, 14), 60), 'Thu 12 Nov, 14:00–15:00 (London)');
  assert.strictEqual(M.whenText(Date.UTC(2026, 5, 4, 9), 30), 'Thu 4 Jun, 10:00–10:30 (London)');
});

test('what’s typed after /meeting fills the form in', () => {
  // NOW: Wed 11 Nov 2026, 14:10 in London.
  const p = (s, tz) => { const r = M.parseText(s, NOW, tz); return [r.title, r.start && new Date(r.start).toISOString().slice(0, 16), r.minutes]; };
  assert.deepStrictEqual(p('tomorrow at 1pm for 30min'), ['', '2026-11-12T13:00', 30]);
  assert.deepStrictEqual(p('Reading group tomorrow at 1pm for 30min'), ['Reading group', '2026-11-12T13:00', 30]);
  assert.deepStrictEqual(p('Sync on friday at 10:30 for 1h'), ['Sync', '2026-11-13T10:30', 60]);
  assert.deepStrictEqual(p('next monday 9am for 1.5 hours Planning'), ['Planning', '2026-11-23T09:00', 90]);
  assert.deepStrictEqual(p('wednesday 3pm'), ['', '2026-11-18T15:00', null]);   // today is Wednesday: next week's
  assert.deepStrictEqual(p('12 Nov at noon for an hour'), ['', '2026-11-12T12:00', 60]);
  assert.deepStrictEqual(p('Dec 3rd 16:00 for 1h30'), ['', '2026-12-03T16:00', 90]);
  assert.deepStrictEqual(p('at 2'), ['', '2026-11-12T14:00', null]);            // 14:00 has passed today
  assert.deepStrictEqual(p('at 3 for 45 mins'), ['', '2026-11-11T15:00', 45]);
  assert.deepStrictEqual(p('5/1 11am'), ['', '2027-01-05T11:00', null]);         // day/month; January is next year's
  assert.deepStrictEqual(p('tomorrow'), ['', '2026-11-12T10:00', null]);
  assert.deepStrictEqual(p('Paper chat'), ['Paper chat', null, null]);
  assert.deepStrictEqual(p('tomorrow at 1pm', 'America/New_York'), ['', '2026-11-12T18:00', null]);
  assert.deepStrictEqual(p('for 7min'), ['', null, null]);                        // not in 5s: the form's default
});

test('the form starts from what was typed', () => {
  const r = M.parseText('tomorrow at 1pm for 20min', NOW);
  const v = M.formView({ triggerId: 't', title: r.title, start: r.start, minutes: r.minutes, channelId: 'C1', channelName: 'x', names: ['Ana'], others: 0, now: NOW }).view;
  assert.strictEqual(blk(v, 'title').element.initial_value, undefined);
  assert.strictEqual(blk(v, 'when').element.initial_date_time, Date.UTC(2026, 10, 12, 13) / 1000);
  assert.strictEqual(blk(v, 'minutes').element.initial_option.value, '20');
  assert.ok(blk(v, 'minutes').element.options.some((o) => o.value === '20'));
});

test('Suggest a time: the button, what it found, and picking one', () => {
  const view = M.viewOf(Object.assign({ id: 'V1', hash: 'h', state: {} }, M.formView({ triggerId: 't', title: 'Sync', channelId: 'C1', channelName: 'x', names: ['Ana', 'Ben'], others: 0, now: NOW, tz: 'Europe/London' }).view));
  assert.strictEqual(view.id, undefined);
  assert.strictEqual(blk(view, 'sg_go').elements[0].action_id, M.SUGGEST);
  const ids = (v) => v.blocks.map((b) => b.block_id);
  const waiting = M.withSuggestions(view, { status: 'Looking…' });
  assert.deepStrictEqual(ids(waiting).slice(1, 5), ['minutes', 'when', 'sg_go', 'sg_note']);
  const a = Date.UTC(2026, 10, 12, 14), b = Date.UTC(2026, 10, 13, 10);
  const found = M.withSuggestions(waiting, { slots: [{ start: a, free: 2, of: 2, busy: [] }, { start: b, free: 1, of: 2, busy: ['Ben'] }], tz: 'Europe/London', fromCalendar: ['Ana'], none: ['Ben'], failed: [] });
  assert.strictEqual(ids(found).filter((x) => x === 'sg_note').length, 1);
  assert.match(blk(found, 'sg_note').elements[0].text, /No time suits everyone.*From the calendars of Ana.*Ben hasn’t added/);
  assert.deepStrictEqual(blk(found, 'sg_list').elements.map((e) => e.text.text), ['Thu 12 Nov, 14:00', 'Fri 13 Nov, 10:00 (1 of 2)']);
  // In New York, the same times.
  assert.strictEqual(M.slotText(a, 'America/New_York'), 'Thu 12 Nov, 09:00');
  // Picking one: When takes it, under a new block id; the form still reads it.
  const picked = M.withWhen(found, a);
  assert.strictEqual(blk(picked, 'when-' + a).element.initial_date_time, a / 1000);
  assert.ok(!blk(picked, 'when'));
  const vals = { title: { v: { value: 'Sync' } }, minutes: { v: { selected_option: { value: '30' } } }, ['when-' + a]: { v: { selected_date_time: a / 1000 } } };
  assert.strictEqual(M.meetingOf(vals, NOW).start, a);
  assert.strictEqual(M.minutesOf(vals), 30);
  assert.strictEqual(M.minutesOf({}), 60);
});

test('defaultTitle: what was typed, else the channel\'s name, never for a group DM', () => {
  assert.strictEqual(M.defaultTitle('Reading group', 'proj-x'), 'Reading group');
  assert.strictEqual(M.defaultTitle('', 'proj-x'), 'proj-x meeting');
  assert.strictEqual(M.defaultTitle('  ', 'proj-x'), 'proj-x meeting');
  assert.strictEqual(M.defaultTitle('', 'privategroup'), '');
  assert.strictEqual(M.defaultTitle(undefined, ''), '');
});

test('repeats: the form offers it, and the event recurs at its London time', () => {
  const v = M.formView({ triggerId: 't', title: 'Sync', channelId: 'C1', channelName: 'x', names: ['Ana'], others: 0, now: NOW }).view;
  assert.strictEqual(blk(v, 'repeat').element.initial_option.value, '0');
  const when = Date.UTC(2026, 10, 12, 14) / 1000;
  const vals = values({ title: 'Sync', when, minutes: 60 });
  vals.repeat = { v: { selected_option: { value: '2' } } };
  assert.strictEqual(M.meetingOf(vals, NOW).every, 2);
  vals.repeat = { v: { selected_option: { value: '9' } } };
  assert.ok(M.meetingOf(vals, NOW).errors.repeat);
  // 4 Jun 2026 09:00 UTC is 10:00 in London (summer time): kept as London's wall time.
  const ev = M.eventOf({ title: 'Sync', start: Date.UTC(2026, 5, 4, 9), minutes: 30, notes: '', link: '', every: 2 }, [], 'r', '');
  assert.deepStrictEqual(ev.recurrence, ['RRULE:FREQ=WEEKLY;INTERVAL=2']);
  assert.strictEqual(ev.start.dateTime, '2026-06-04T10:00:00');
  assert.strictEqual(ev.end.dateTime, '2026-06-04T10:30:00');
  assert.strictEqual(ev.start.timeZone, 'Europe/London');
  assert.strictEqual(M.eventOf({ title: 'x', start: Date.UTC(2026, 5, 4, 9), minutes: 30 }, [], 'r', '').recurrence, undefined);
  assert.strictEqual(M.whenText(Date.UTC(2026, 10, 12, 14), 60, 2), 'Thu 12 Nov, 14:00–15:00 (London), every 2 weeks');
});

test('the same check for BOLD.OS’s form and agents', () => {
  const ok = M.checkMeeting({ title: ' Co-supervision ', start: Date.UTC(2026, 10, 12, 14), minutes: '45', every: '1' }, NOW);
  assert.deepStrictEqual(ok, { title: 'Co-supervision', start: Date.UTC(2026, 10, 12, 14), minutes: 45, notes: '', link: '', every: 1 });
  const bad = M.checkMeeting({ title: '', start: NaN, minutes: 7, every: 5, link: 'ftp://x' }, NOW);
  assert.deepStrictEqual(Object.keys(bad.errors).sort(), ['link', 'minutes', 'repeat', 'title', 'when']);
});

test('what the Calendar page draws: once ends on its day; repeating keeps every', () => {
  assert.deepStrictEqual(M.calendarOf({ start: Date.UTC(2026, 5, 4, 9), minutes: 30, every: 0 }),
    { meeting: { day: 'TH', time: '10:00', minutes: 30, every: 1, until: '2026-06-04' }, eventStart: '2026-06-04' });
  assert.deepStrictEqual(M.calendarOf({ start: Date.UTC(2026, 10, 16, 14), minutes: 60, every: 2, link: 'https://zoom.us/j/1' }),
    { meeting: { day: 'MO', time: '14:00', minutes: 60, every: 2, link: 'https://zoom.us/j/1' }, eventStart: '2026-11-16' });
});

// ---------- changed from the Calendar ----------
const ONCE = { title: 'Options', start: Date.UTC(2026, 11, 14, 16), minutes: 30, link: '', every: 0 };   // Mon 14 Dec 2026, 16:00
const MORNING = Date.UTC(2026, 11, 14, 11);

test('a meeting changed: only what changed goes to Google', () => {
  const same = { title: 'Options', date: '2026-12-14', time: '16:00', minutes: 30 };
  assert.deepStrictEqual(M.changeOf(ONCE, same, MORNING), { patch: {}, event: {} });
  assert.deepStrictEqual(M.changeOf(ONCE, Object.assign({}, same, { title: ' Skills ' }), MORNING), { patch: { title: 'Skills' }, event: { summary: 'Skills' } });
  const c = M.changeOf(ONCE, Object.assign({}, same, { date: '2026-12-15', time: '17:00', minutes: 45 }), MORNING);
  assert.deepStrictEqual(c.patch, { start: Date.UTC(2026, 11, 15, 17), minutes: 45, meeting: { day: 'TU', time: '17:00', minutes: 45, every: 1, until: '2026-12-15' }, eventStart: '2026-12-15' });
  assert.deepStrictEqual(Object.keys(c.event), ['start', 'end']);
  assert.strictEqual(c.event.start.dateTime, '2026-12-15T17:00:00.000Z');
  assert.strictEqual(c.event.end.dateTime, '2026-12-15T17:45:00.000Z');
});

test('what a change refuses', () => {
  const to = { title: 'Options', date: '2026-12-14', time: '16:00', minutes: 30 };
  assert.match(M.changeOf(ONCE, Object.assign({}, to, { title: ' ' }), MORNING).error, /title/);
  assert.match(M.changeOf(ONCE, Object.assign({}, to, { time: '25:00' }), MORNING).error, /day and a time/);
  assert.match(M.changeOf(ONCE, Object.assign({}, to, { date: '' }), MORNING).error, /day and a time/);
  assert.match(M.changeOf(ONCE, Object.assign({}, to, { time: '09:00' }), MORNING).error, /past/);
  assert.match(M.changeOf(ONCE, Object.assign({}, to, { minutes: 7 }), MORNING).error, /how long/);
  assert.match(M.changeOf(ONCE, to, ONCE.start + 31 * 60000).error, /over/);
  // Under way: its title still changes.
  assert.deepStrictEqual(M.changeOf(ONCE, Object.assign({}, to, { title: 'New' }), ONCE.start + 20 * 60000).patch, { title: 'New' });
});

test('a repeating one changes from its next date, keeping its weeks and London time', () => {
  const rec = { title: 'Sync', start: Date.UTC(2026, 10, 30, 16), minutes: 30, link: '', every: 2 };   // Mondays 30 Nov, 14 Dec, 28 Dec…
  const to = { title: 'Sync', day: 'WE', time: '10:00', minutes: 30 };
  assert.strictEqual(M.changeOf(rec, to, MORNING).patch.eventStart, '2026-12-16');
  // On Monday evening the next is the 28th: that week's Wednesday.
  assert.strictEqual(M.changeOf(rec, to, Date.UTC(2026, 11, 14, 20)).patch.eventStart, '2026-12-30');
  // This week's date still to come, but the new time gone already: two weeks on.
  assert.strictEqual(M.changeOf(rec, Object.assign({}, to, { day: 'MO' }), MORNING).patch.eventStart, '2026-12-28');
  const summer = M.changeOf(rec, to, Date.UTC(2027, 3, 1, 9));
  assert.strictEqual(summer.event.start.dateTime, summer.patch.eventStart + 'T10:00:00');
  assert.strictEqual(summer.event.recurrence, undefined);
});
