// A paper rota's slots (the reading group, rota-kinds.js `paper`): the presenter gives the paper's title, link,
// abstract and why; a swap carries them, a decline or a claim clears them, and the group meetings' slots never
// have them. Against the Firestore emulator, with Slack mocked, as tests/rota-two-series.emulator.cjs:
// `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-paper.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-rota-paper' });
const db = admin.firestore();
const rota = require('../functions/group-rota')({
  db, admin, HttpsError, onCall: (opts, fn) => fn || opts, onSchedule: (opts, fn) => fn,
  signedInEmail: r => r.email, requireAccess: async () => {}, seesEvent: async () => true, rolesEmails: async () => [],
  groupFor: async email => (await db.collection('members').doc(email).get()).data()?.category || 'pan',
  isFullWrite: async () => false, viewingAs: () => '',
  pilotSlack: async () => ({ pilot: true }), botToken: { value: () => 'mock-token' }, logger: { error: () => {}, warn: () => {} }
});
const RG = 'reading-group.html';
const req = (email, data) => ({ email, data });
const refused = async (fn, r, want, message) => assert.rejects(() => fn(r), e => { assert.equal(e.code, want, e.message); if (message) assert.match(e.message, message); return true; });
const slot = async id => (await db.collection('groupRotaSlots').doc(id).get()).data();
const PAPER = { topic: 'A long paper title', paperUrl: 'https://example.org/paper', abstract: 'What the paper **finds**.', why: 'It bears on what we do.' };
(async () => {
  const gm = 'gm-paper-test', rg = 'rg-paper-test', one = 'one@example.org', two = 'two@example.org', boss = 'admin@example.org';
  for (const [id, page] of [[gm, 'group-meetings.html'], [rg, RG]])
    await db.collection('eventSeries').doc(id).set({ id, kind: 'meeting', meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1 }, page, title: page, hidden: false, visibleTo: 'internal', organisers: [boss] });
  for (const [id, email] of [['U1', one], ['U2', two], ['UA', boss]]) {
    await db.collection('people').doc(id).set({ email, slackId: id, name: id });
    await db.collection('members').doc(email).set({ category: 'internal' });
  }
  await db.collection('groupMeetingSeasons').doc('gm-paper-season').set({ label: 'Group season', publicationState: 'published' });
  await rota.groupRotaSaveSeason(req(boss, { rota: RG, id: 'rg-paper-season', label: 'Reading season', publicationState: 'published' }));
  const day = '2099-02-02', next = '2099-02-09';
  await rota.groupRotaSaveMeeting(req(boss, { date: day, seasonId: 'gm-paper-season', slotCount: 1 }));
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: day, seasonId: 'rg-paper-season', slotCount: 1 }));
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: next, seasonId: 'rg-paper-season', slotCount: 1 }));
  const g1 = day + '-slot-1', r1 = rg + '-' + day + '-slot-1', r2 = rg + '-' + next + '-slot-1';
  // The reading group's organisers put its presenters on (nobody claims a slot there).
  const put = async (id, slotId) => rota.groupRotaAssign(req(boss, { rota: RG, slotId, revision: (await slot(slotId)).revision, presenterSlackId: id }));

  // A new reading group slot has its paper's fields, empty; a group meeting's has none of them.
  assert.deepEqual([(await slot(r1)).paperUrl, (await slot(r1)).abstract, (await slot(r1)).why], ['', '', '']);
  for (const k of ['paperUrl', 'abstract', 'why']) assert.equal(k in (await slot(g1)), false, k);

  // Its presenter gives the paper: a title longer than a talk's, the link, the abstract and why.
  await put('U1', r1);
  const long = 'T'.repeat(300);
  await rota.groupRotaEdit(req(one, { rota: RG, slotId: r1, revision: 1, ...PAPER, topic: long }));
  let v = await slot(r1);
  assert.deepEqual([v.topic, v.paperUrl, v.abstract, v.why, v.revision, v.changeNote], [long, PAPER.paperUrl, PAPER.abstract, PAPER.why, 2, 'Paper details updated']);
  await rota.groupRotaEdit(req(one, { rota: RG, slotId: r1, revision: 2, ...PAPER }));
  // What's refused: a longer title, a link that isn't HTTPS, too long an abstract or reason. Nothing is saved.
  await refused(rota.groupRotaEdit, req(one, { rota: RG, slotId: r1, revision: 3, ...PAPER, topic: 'T'.repeat(301) }), 'invalid-argument', /title/);
  await refused(rota.groupRotaEdit, req(one, { rota: RG, slotId: r1, revision: 3, ...PAPER, paperUrl: 'http://example.org/paper' }), 'invalid-argument', /HTTPS/);
  await refused(rota.groupRotaEdit, req(one, { rota: RG, slotId: r1, revision: 3, ...PAPER, abstract: 'a'.repeat(5001) }), 'invalid-argument', /abstract/);
  await refused(rota.groupRotaEdit, req(one, { rota: RG, slotId: r1, revision: 3, ...PAPER, why: 'w'.repeat(601) }), 'invalid-argument', /why/);
  assert.equal((await slot(r1)).revision, 3);
  // Somebody else's paper isn't theirs to change.
  await refused(rota.groupRotaEdit, req(two, { rota: RG, slotId: r1, revision: 3, ...PAPER, why: 'Mine' }), 'permission-denied');

  // The page gets the paper with the slot.
  const shown = (await rota.groupRotaSnapshot(req(two, { rota: RG }))).slots.find(s => s.id === r1);
  assert.deepEqual([shown.topic, shown.paperUrl, shown.abstract, shown.why], [PAPER.topic, PAPER.paperUrl, PAPER.abstract, PAPER.why]);

  // The group meetings' talk is as it was: 140 characters, and no paper even if one is sent.
  await rota.groupRotaClaim(req(one, { slotId: g1 }));
  await refused(rota.groupRotaEdit, req(one, { slotId: g1, revision: 1, topic: 'T'.repeat(141) }), 'invalid-argument', /Check the topic, project and HTTPS slides URL/);
  await rota.groupRotaEdit(req(one, { slotId: g1, revision: 1, topic: 'A talk', ...{ paperUrl: PAPER.paperUrl, abstract: 'x', why: 'y' } }));
  v = await slot(g1);
  assert.deepEqual([v.topic, v.changeNote], ['A talk', 'Talk details updated']);
  for (const k of ['paperUrl', 'abstract', 'why']) assert.equal(k in v, false, k);
  const gShown = (await rota.groupRotaSnapshot(req(two, {}))).slots.find(s => s.id === g1);
  for (const k of ['paperUrl', 'abstract', 'why']) assert.equal(k in gShown, false, k);

  // A swap takes the paper with its presenter.
  await put('U2', r2);
  const swap = await rota.groupRotaRequestSwap(req(one, { rota: RG, slotId: r1, otherSlotId: r2 }));
  await rota.slackAction({ user: { id: 'U2' }, actions: [{ action_id: 'rota_swap_confirm', value: swap.id }] });
  v = await slot(r2);
  assert.deepEqual([v.presenterSlackId, v.topic, v.paperUrl, v.abstract, v.why], ['U1', PAPER.topic, PAPER.paperUrl, PAPER.abstract, PAPER.why]);
  v = await slot(r1);
  assert.deepEqual([v.presenterSlackId, v.topic, v.paperUrl, v.abstract, v.why], ['U2', '', '', '', '']);

  // With a paper, a slot isn't an untouched one: it can't become a discussion. Of a meeting to come, its
  // organisers still remove it, as any slot (tests/rota-assign.emulator.cjs); of one already held, they don't.
  await db.collection('groupRotaSlots').doc(r1).update({ presenterSlackId: '', abstract: 'Left behind' });
  await refused(rota.groupRotaConfigureSlot, req(boss, { rota: RG, slotId: r1, revision: (await slot(r1)).revision, slotType: 'discussion', topic: 'Talk' }), 'failed-precondition');
  await db.collection('groupRotaSlots').doc(r1).update({ revision: 0, origin: 'site', outcome: 'unconfirmed' });
  await db.collection('groupRotaSlots').doc('rg-paper-held').set({ ...(await slot(r1)), meetingId: '2020-01-06', date: '2020-01-06' });
  await db.collection('groupRotaMeetings').doc(rg + '-2020-01-06').set({ ...(await db.collection('groupRotaMeetings').doc(rg + '-' + (await slot(r1)).meetingId).get()).data(), date: '2020-01-06' });
  await refused(rota.groupRotaDeleteSlot, req(boss, { rota: RG, slotId: 'rg-paper-held' }), 'failed-precondition');

  // Declining opens the slot with no paper, and keeps what was declined (the paper too) with the reason.
  const before = await slot(r2);
  await rota.groupRotaRecuse(req(one, { rota: RG, slotId: r2, revision: before.revision, reason: 'Away that week' }));
  v = await slot(r2);
  assert.deepEqual([v.presenterSlackId, v.topic, v.paperUrl, v.abstract, v.why], ['', '', '', '', '']);
  const declined = (await db.collection('groupRotaDeclines').where('slotId', '==', r2).get()).docs[0].data();
  assert.deepEqual([declined.original.topic, declined.original.paperUrl, declined.original.abstract, declined.original.why], [PAPER.topic, PAPER.paperUrl, PAPER.abstract, PAPER.why]);
  // A group meeting's decline keeps what it always kept.
  await rota.groupRotaRecuse(req(one, { slotId: g1, revision: 2, reason: 'Away' }));
  const gDeclined = (await db.collection('groupRotaDeclines').where('slotId', '==', g1).get()).docs[0].data();
  assert.deepEqual(Object.keys(gDeclined.original).sort(), ['legacyMemberId', 'legacyName', 'presenterSlackId', 'projectId', 'slidesUrl', 'topic']);

  // Whoever is put on the open slot starts with no paper.
  await db.collection('groupRotaSlots').doc(r2).update({ why: 'Stale' });
  await put('U2', r2);
  assert.equal((await slot(r2)).why, '');

  console.log('Rota paper emulator test passed: a paper rota’s slots carry their paper; the group meetings’ are unchanged.');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
