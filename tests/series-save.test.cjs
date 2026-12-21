// Saving a recurring event (functions/series.js), the group meetings' above all: they had an invite of their
// own (`ownInvite`), and taking its link out has BOLD.OS make the invite, with a new Google Meet.
const test = require('node:test');
const assert = require('node:assert/strict');

const GONE = { gone: true };
class HttpsError extends Error { constructor(code, message){ super(message); this.code = code; } }

function setUp(doc, opts){
  const docs = { 'eventSeries/gm': JSON.parse(JSON.stringify(doc)) }, calls = [];
  const clean = (d) => JSON.parse(JSON.stringify(d));
  const ref = {
    get: async () => ({ exists: true, data: () => clean(docs['eventSeries/gm']) }),
    // As Firestore's update: each field named is replaced whole.
    update: async (p) => { Object.keys(p).forEach((k) => { if (p[k] === GONE) delete docs['eventSeries/gm'][k]; else docs['eventSeries/gm'][k] = clean(p[k]); }); },
  };
  const db = {
    collection: (name) => ({
      doc: () => ref,
      get: async () => ({ docs: name === 'members' ? [{ id: 'in@x.org', data: () => ({ email: 'in@x.org', group: 'internal' }) }, { id: 'as@x.org', data: () => ({ email: 'as@x.org', group: 'associate' }) }] : [] }),
      where: () => ({ get: async () => ({ docs: [], size: 0 }) }),
    }),
    batch: () => ({ update(){}, commit: async () => {} }),
  };
  const series = require('../functions/series')({
    db, HttpsError, FieldValue: { delete: () => GONE }, crypto: require('node:crypto'), logger: { error(){}, warn(){} },
    onCall: (o, h) => h, onDocumentWritten: (o, h) => h, onSchedule: (o, h) => h,
    callerEmail: () => 'org@x.org', isFullWrite: async () => false, access: { requireAccess: async () => {}, seesIt: async () => true },
    rolesEmails: async () => [], groupOf: (m) => m.group, googleAddressesFor: async (l) => l, CAL: 'CAL', SITE_URL: 'https://x/',
    googleFetch: async (method, url, body) => {
      calls.push({ method, url, body });
      if (opts && opts.failPatch && method === 'PATCH') throw new Error('no');
      return { id: 'ev1', htmlLink: 'L', hangoutLink: 'https://meet.google.com/new', start: { dateTime: '2027-01-04T11:00:00' } };
    },
    syncMoves: async (id, meeting, moved) => { calls.push({ moves: moved }); return moved; },
    eventConference: (m) => (m.link ? { location: m.link } : { conferenceData: {} }), eventTimes: () => ({}), seriesStart: () => '2027-01-04',
    openMeetOnce: async (ev) => ({ ev, code: 'new' }), isCalendarLimit: () => false,
    normalizeMeeting: (m) => { const out = { day: m.day, time: m.time, minutes: m.minutes, every: m.every }; if (m.link) out.link = m.link; return out; },
  });
  const save = (change) => series.eventSeries({ data: Object.assign({ action: 'save', id: 'gm', kind: 'meeting', title: 'Group Meetings', visibleTo: 'everyone',
    organisers: ['org@x.org'], invite: { mode: 'group', group: 'internal' }, meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1 } }, change) });
  return { save, calls, doc: () => docs['eventSeries/gm'] };
}
const OLD = 'https://meet.google.com/old';
const rota = { id: 'gm', title: 'Group Meetings', kind: 'meeting', page: 'group-meetings.html', ownInvite: true, hidden: false, visibleTo: 'everyone',
  organisers: ['org@x.org'], invite: { mode: 'group', group: 'internal' }, meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1, link: OLD }, meetUrl: OLD,
  meetingMoved: { '2026-12-21': { cancelled: true } } };

test('the group meetings save, keeping their own invite while they have its link', async () => {
  const t = setUp(rota);
  await t.save({ description: 'New words', meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1, link: 'https://meet.google.com/other' } });
  assert.equal(t.doc().description, 'New words');
  assert.equal(t.doc().ownInvite, true);
  assert.equal(t.doc().meetUrl, 'https://meet.google.com/other');
  assert.deepEqual(t.calls, []);
});

test('without its link BOLD.OS makes the invite: a new Meet, cancelled dates first, then its guests', async () => {
  const t = setUp(rota);
  await t.save({});
  const d = t.doc();
  assert.equal(d.ownInvite, undefined);
  assert.equal(d.meeting.link, undefined);
  assert.equal(d.meetUrl, 'https://meet.google.com/new');
  assert.equal(d.eventId, 'ev1');
  assert.equal(d.error, undefined);
  assert.deepEqual(d.eventMoved, rota.meetingMoved);
  assert.deepEqual(d.guests, ['in@x.org', 'org@x.org']);
  assert.deepEqual(t.calls.map((c) => c.method || 'moves'), ['POST', 'moves', 'PATCH']);
  assert.deepEqual(t.calls[0].body.attendees, []);
  assert.deepEqual(t.calls[2].body, { attendees: [{ email: 'in@x.org' }, { email: 'org@x.org' }] });
});

test('when adding its guests fails, the event is kept, with the error, to try again', async () => {
  const t = setUp(rota, { failPatch: true });
  await t.save({});
  assert.equal(t.doc().eventId, 'ev1');
  assert.equal(t.doc().guests, undefined);
  assert.match(t.doc().error, /Google Calendar/);
});

test('the group meetings stay a weekly meeting', async () => {
  const t = setUp(rota);
  await assert.rejects(t.save({ kind: 'editions', cadence: { every: 1, unit: 'week' }, inviteGroup: 'none' }), /Keep the group meeting weekly/);
  await assert.rejects(t.save({ meeting: { day: 'MO', time: '11:00', minutes: 60, every: 2 } }), /Keep the group meeting weekly/);
  assert.deepEqual(t.doc(), rota);
});
