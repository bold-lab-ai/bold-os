// Two rotas meeting on the same day (the group meetings and the reading group): neither sees nor changes
// the other's slots, seasons or meetings. Against the Firestore emulator, with Slack mocked, as
// tests/group-rota-functions.cjs: `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-two-series.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-two-rotas' });
const db = admin.firestore();
const sends = [];
const rota = require('../functions/group-rota')({
  db, admin, HttpsError, onCall: (opts, fn) => fn || opts, onSchedule: (opts, fn) => fn,
  signedInEmail: r => r.email, requireAccess: async () => {}, seesEvent: async () => true, rolesEmails: async () => [],
  groupFor: async email => (await db.collection('members').doc(email).get()).data()?.category || 'pan',
  isFullWrite: async () => false, viewingAs: () => '',
  pilotSlack: async (_token, key, _label, message) => { sends.push({ key, ...message }); return { pilot: true }; },
  botToken: { value: () => 'mock-token' }, logger: { error: () => {}, warn: () => {} }
});
const RG = 'reading-group.html';
const req = (email, data) => ({ email, data });
const code = async (fn, r, want) => assert.rejects(() => fn(r), e => { assert.equal(e.code, want, e.message); return true; });
const slot = async id => (await db.collection('groupRotaSlots').doc(id).get()).data();
const ids = xs => xs.map(x => x.id).sort();
(async () => {
  const gm = 'group-meetings-test', rg = 'reading-group-test', one = 'one@example.org', two = 'two@example.org', boss = 'admin@example.org';
  const series = (id, page, title) => db.collection('eventSeries').doc(id).set({ id, kind: 'meeting', meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1 },
    invite: { mode: 'group', group: 'internal' }, page, title, hidden: false, visibleTo: 'internal', organisers: [boss] });
  // Before the reading group's series has its page, its rota isn't there; the group meetings' is.
  await series(gm, 'group-meetings.html', 'Group meetings');
  for (const [id, email] of [['U1', one], ['U2', two], ['UA', boss]]) {
    await db.collection('people').doc(id).set({ email, slackId: id, name: id });
    await db.collection('members').doc(email).set({ category: 'internal' });
  }
  await code(rota.groupRotaSnapshot, req(one, { rota: RG }), 'failed-precondition');
  await code(rota.groupRotaSnapshot, req(one, { rota: 'events.html' }), 'invalid-argument');
  await series(rg, RG, 'Reading group');

  // A season each. One without a series is the group meetings' (as every season from before).
  await db.collection('groupMeetingSeasons').doc('gm-season').set({ label: 'Group season', publicationState: 'published' });
  await rota.groupRotaSaveSeason(req(boss, { rota: RG, id: 'rg-season', label: 'Reading season', publicationState: 'published' }));
  assert.equal((await db.collection('groupMeetingSeasons').doc('rg-season').get()).data().series, rg);
  // Neither takes the other's season, nor saves over it.
  await code(rota.groupRotaSaveSeason, req(boss, { rota: RG, id: 'gm-season', label: 'Mine now', publicationState: 'published' }), 'already-exists');
  await code(rota.groupRotaSaveSeason, req(boss, { id: 'rg-season', label: 'Mine now', publicationState: 'published' }), 'already-exists');
  assert.equal((await db.collection('groupMeetingSeasons').doc('gm-season').get()).data().label, 'Group season');
  const day = '2099-01-05', next = '2099-01-12';
  await code(rota.groupRotaSaveMeeting, req(boss, { rota: RG, date: day, seasonId: 'gm-season', slotCount: 1 }), 'failed-precondition');
  await code(rota.groupRotaSaveMeeting, req(boss, { date: day, seasonId: 'rg-season', slotCount: 1 }), 'failed-precondition');

  // The same Monday on both: each its own meeting and slots, under ids that can't meet.
  await rota.groupRotaSaveMeeting(req(boss, { date: day, seasonId: 'gm-season', slotCount: 2 }));
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: day, seasonId: 'rg-season', slotCount: 1 }));
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: next, seasonId: 'rg-season', slotCount: 1 }));
  const g1 = day + '-slot-1', g2 = day + '-slot-2', r1 = rg + '-' + day + '-slot-1', r2 = rg + '-' + next + '-slot-1';
  assert.equal((await slot(g1)).seriesId, gm);
  assert.equal((await slot(r1)).seriesId, rg);
  assert.equal((await db.collection('groupRotaMeetings').doc(rg + '-' + day).get()).data().series, rg);
  // Changing how many slots one has leaves the other's alone.
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: day, seasonId: 'rg-season', slotCount: 2 }));
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: day, seasonId: 'rg-season', slotCount: 1 }));
  assert.equal((await db.collection('groupRotaSlots').where('seriesId', '==', gm).get()).size, 2);
  assert.equal((await db.collection('groupRotaSlots').where('seriesId', '==', rg).get()).size, 2);
  await code(rota.groupRotaCreateSlot, req(boss, { rota: RG, date: day, slotNumber: 1 }), 'already-exists');
  assert.equal((await rota.groupRotaCreateSlot(req(boss, { rota: RG, date: day, slotNumber: 2 }))).id, rg + '-' + day + '-slot-2');
  await rota.groupRotaDeleteSlot(req(boss, { rota: RG, slotId: rg + '-' + day + '-slot-2' }));

  // What each page gets: its own meetings, slots and seasons; and which rota it is.
  const gSnap = await rota.groupRotaSnapshot(req(one, {})), rSnap = await rota.groupRotaSnapshot(req(one, { rota: RG }));
  assert.deepEqual(ids(gSnap.slots), [g1, g2]);
  assert.deepEqual(ids(rSnap.slots), [r1, r2].sort());
  assert.deepEqual(ids(gSnap.seasons), ['gm-season']);
  assert.deepEqual(ids(rSnap.seasons), ['rg-season']);
  assert.deepEqual(gSnap.meetings.map(m => m.date), [day]);
  assert.deepEqual(rSnap.meetings.map(m => m.date).sort(), [day, next]);
  assert.equal((await rota.groupRotaAccess(req(one, {}))).rota, 'group-meetings.html');
  assert.equal((await rota.groupRotaAccess(req(one, { rota: RG }))).rota, RG);
  assert.equal((await rota.groupRotaPage(req(one, { rota: RG }))).access.seriesId, rg);

  // A slot is acted on through its own rota only. (The reading group's organisers put its presenters on.)
  const put = async (id, slotId) => rota.groupRotaAssign(req(boss, { rota: RG, slotId, revision: (await slot(slotId)).revision, presenterSlackId: id }));
  await code(rota.groupRotaClaim, req(one, { slotId: r1 }), 'failed-precondition');
  await code(rota.groupRotaAssign, req(boss, { rota: RG, slotId: g1, revision: 0, presenterSlackId: 'U1' }), 'not-found');
  // Presenting at one on a day doesn't stop you presenting at the other the same day.
  await rota.groupRotaClaim(req(one, { slotId: g1 }));
  await put('U1', r1);
  assert.equal((await slot(g1)).presenterSlackId, 'U1');
  assert.equal((await slot(r1)).presenterSlackId, 'U1');
  await code(rota.groupRotaClaim, req(one, { slotId: g2 }), 'failed-precondition'); // twice at the same meeting, still not
  await code(rota.groupRotaEdit, req(one, { rota: RG, slotId: g1, revision: 1, topic: 'Wrong rota' }), 'not-found');
  await rota.groupRotaEdit(req(one, { rota: RG, slotId: r1, revision: 1, topic: 'A paper', projectId: '', slidesUrl: '' }));
  assert.equal((await slot(r1)).topic, 'A paper');
  assert.equal((await slot(g1)).topic, '');

  // A swap stays within a rota; its message names the rota and links its page.
  await put('U2', r2);
  await rota.groupRotaClaim(req(two, { slotId: g2 }));
  await code(rota.groupRotaRequestSwap, req(one, { slotId: g1, otherSlotId: r2 }), 'failed-precondition');
  await code(rota.groupRotaRequestSwap, req(one, { rota: RG, slotId: r1, otherSlotId: g2 }), 'failed-precondition');
  const swap = await rota.groupRotaRequestSwap(req(one, { rota: RG, slotId: r1, otherSlotId: r2 }));
  assert.equal(sends.at(-1).key, 'rota-swaps');
  assert.equal(sends.at(-1).text, 'Reading group swap: please confirm or decline.');
  assert.match(sends.at(-1).blocks[0].text.text, /requests a reading group swap: 2099-01-05 for 2099-01-12/);
  assert.match(sends.at(-1).blocks[0].text.text, /bold-os\/reading-group\.html\|rota>/);
  // The click in Slack names no rota: it's found from the slot.
  assert.equal(await rota.slackAction({ user: { id: 'U2' }, actions: [{ action_id: 'rota_swap_confirm', value: swap.id }] }), true);
  assert.equal((await db.collection('groupRotaSwaps').doc(swap.id).get()).data().status, 'confirmed');
  assert.equal((await slot(r1)).presenterSlackId, 'U2');
  assert.equal((await slot(r2)).presenterSlackId, 'U1');
  assert.equal((await slot(r2)).topic, 'A paper');
  assert.equal((await slot(g1)).presenterSlackId, 'U1'); // the group meetings', untouched
  assert.equal((await slot(g2)).presenterSlackId, 'U2');
  // The group meetings' own swap says what it always said.
  await rota.groupRotaSaveMeeting(req(boss, { date: next, seasonId: 'gm-season', slotCount: 1 }));
  await rota.groupRotaClaim(req(two, { slotId: next + '-slot-1' }));
  const own = await rota.groupRotaRequestSwap(req(one, { slotId: g1, otherSlotId: next + '-slot-1' }));
  assert.equal(sends.at(-1).text, 'Group meeting swap: please confirm or decline.');
  assert.match(sends.at(-1).blocks[0].text.text, /bold-os\/group-meetings\.html\|rota>/);
  assert.equal((await rota.groupRotaCancelSwap(req(one, { id: own.id }))).status, 'cancelled');

  // An offer, the same: its rota's name and page, accepted from Slack.
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: '2099-01-19', seasonId: 'rg-season', slotCount: 1 }));
  const r3 = rg + '-2099-01-19-slot-1';
  const offer = await rota.groupRotaOfferShort(req(boss, { rota: RG, slotId: r3, recipientSlackId: 'U2' }));
  assert.equal(sends.at(-1).text, 'A reading group presentation slot on Monday 19 January is offered to you. <https://bold-lab-ai.github.io/bold-os/reading-group.html?date=2099-01-19&slot=1|Accept or decline it on the rota>.');
  assert.equal(sends.at(-1).blocks[0].text.text, sends.at(-1).text);
  await rota.slackAction({ user: { id: 'U2' }, actions: [{ action_id: 'rota_offer_accept', value: offer.id }] });
  assert.equal((await slot(r3)).presenterSlackId, 'U2');

  // Removing one's meeting leaves the other's that day and its slots.
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: '2099-01-26', seasonId: 'rg-season', slotCount: 1 }));
  await rota.groupRotaSaveMeeting(req(boss, { date: '2099-01-26', seasonId: 'gm-season', slotCount: 1 }));
  await db.collection('groupRotaSlots').doc('2099-01-26-slot-1').update({ revision: 3 }); // the group meetings', touched
  await rota.groupRotaDeleteMeeting(req(boss, { rota: RG, date: '2099-01-26' }));
  assert.equal((await db.collection('groupRotaMeetings').doc(rg + '-2099-01-26').get()).exists, false);
  assert.equal((await db.collection('groupRotaSlots').doc(rg + '-2099-01-26-slot-1').get()).exists, false);
  assert.equal((await db.collection('groupRotaMeetings').doc(gm + '-2099-01-26').get()).exists, true);
  assert.equal((await db.collection('groupRotaSlots').doc('2099-01-26-slot-1').get()).exists, true);

  // The group meetings' Monday reminder lists its own slots only, and links its own page.
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  const base = new Date(parts.year + '-' + parts.month + '-' + parts.day + 'T12:00:00Z'); base.setUTCDate(base.getUTCDate() + 7);
  const soon = base.toISOString().slice(0, 10);
  for (const id of [gm, rg]) await db.collection('groupRotaMeetings').doc(id + '-' + soon).set({ series: id, date: soon, seasonId: id === gm ? 'gm-season' : 'rg-season', status: 'scheduled', location: '', origin: 'site' });
  const blank = { meetingId: soon, date: soon, slotNumber: 1, projectId: '', slidesUrl: '', outcome: 'unconfirmed', revision: 0 };
  await db.collection('groupRotaSlots').doc(soon + '-slot-1').set({ ...blank, seriesId: gm, presenterSlackId: 'U1', topic: 'Group talk' });
  await db.collection('groupRotaSlots').doc(rg + '-' + soon + '-slot-1').set({ ...blank, seriesId: rg, presenterSlackId: 'U2', topic: 'Reading paper' });
  await db.collection('groupRotaConfig').doc('current').set({ reminderChannelId: 'C1', remindersEnabled: true });
  await rota.groupRotaReminder();
  assert.equal(sends.at(-1).key, 'rota-reminders');
  assert.match(sends.at(-1).text, /Group talk/);
  assert.doesNotMatch(sends.at(-1).text, /Reading paper/);
  assert.match(sends.at(-1).text, /bold-os\/group-meetings\.html$/);

  // Hiding one series hides its rota, not the other's.
  await db.collection('eventSeries').doc(rg).update({ hidden: true });
  await code(rota.groupRotaSnapshot, req(one, { rota: RG }), 'permission-denied');
  assert.equal((await rota.groupRotaSnapshot(req(one, {}))).slots.length > 0, true);
  console.log('Two rotas on the same day: separate slots, seasons, meetings, swaps, offers and reminder passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
