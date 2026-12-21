// Where organisers set the presenters (the reading group, rota-kinds.js `assign`): they put someone on a slot
// (from the roster, or outside it by name), move a presenter with their paper, and record meetings already held.
// None of it on the group meetings' rota. Against the Firestore emulator, as tests/rota-paper.emulator.cjs:
// `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-organiser.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-rota-organiser' });
const db = admin.firestore();
const sends = [];
const rota = require('../functions/group-rota')({
  db, admin, HttpsError, onCall: (opts, fn) => fn || opts, onSchedule: (opts, fn) => fn,
  signedInEmail: r => r.email, requireAccess: async () => {}, seesEvent: async () => true, rolesEmails: async () => [],
  groupFor: async email => (await db.collection('members').doc(email).get()).data()?.category || 'pan',
  isFullWrite: async () => false, viewingAs: () => '',
  pilotSlack: async (...args) => { sends.push(args); return { pilot: true }; }, botToken: { value: () => 'mock-token' }, logger: { error: () => {}, warn: () => {} }
});
const RG = 'reading-group.html';
const req = (email, data) => ({ email, data });
const refused = async (fn, r, want, message) => assert.rejects(() => fn(r), e => { assert.equal(e.code, want, e.message); if (message) assert.match(e.message, message); return true; });
const slot = async id => (await db.collection('groupRotaSlots').doc(id).get()).data();
const who = v => [v.presenterSlackId, v.legacyName, v.topic, v.paperUrl, v.outcome];
(async () => {
  const gm = 'gm-organiser-test', rg = 'rg-organiser-test', one = 'one@example.org', boss = 'admin@example.org';
  // The reading group began on 2099-01-05 (a Monday) in this test's world: before it, no date is one of its own.
  for (const [id, page] of [[gm, 'group-meetings.html'], [rg, RG]])
    await db.collection('eventSeries').doc(id).set({ id, kind: 'meeting', meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1 }, eventStart: '2099-01-05', page, title: page, hidden: false, visibleTo: 'internal', organisers: [boss] });
  // U3 is in the roster but not BOLD-internal (a Master student, say): organisers may still put them on.
  for (const [id, email, category] of [['U1', one, 'internal'], ['U2', 'two@example.org', 'internal'], ['U3', 'three@example.org', 'pan'], ['UA', boss, 'internal']]) {
    await db.collection('people').doc(id).set({ email, slackId: id, name: id });
    await db.collection('members').doc(email).set({ category });
  }
  await db.collection('groupMeetingSeasons').doc('gm-organiser-season').set({ label: 'Group season', publicationState: 'published' });
  await rota.groupRotaSaveSeason(req(boss, { rota: RG, id: 'rg-organiser-season', label: 'Reading season', publicationState: 'published' }));
  const day = '2099-02-02', next = '2099-02-09';
  await rota.groupRotaSaveMeeting(req(boss, { date: day, seasonId: 'gm-organiser-season', slotCount: 1 }));
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: day, seasonId: 'rg-organiser-season', slotCount: 2 }));
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: next, seasonId: 'rg-organiser-season', slotCount: 1 }));
  const g1 = day + '-slot-1', r1 = rg + '-' + day + '-slot-1', r1b = rg + '-' + day + '-slot-2', r2 = rg + '-' + next + '-slot-1';

  // ---------- setting a presenter ----------
  // Setting one: by a rota's organisers, on any rota (tests/rota-assign.emulator.cjs). Moving: only where organisers set them.
  await refused(rota.groupRotaMove, req(boss, { slotId: g1, otherSlotId: r1, revision: 0, otherRevision: 0 }), 'failed-precondition', /claim their own slots/);
  await refused(rota.groupRotaAssign, req(one, { rota: RG, slotId: r1, revision: 0, presenterSlackId: 'U1' }), 'permission-denied');
  await refused(rota.groupRotaAssign, req(boss, { rota: RG, slotId: g1, revision: 0, presenterSlackId: 'U1' }), 'not-found');
  // Someone in the roster, whatever their group.
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: r1, revision: 0, presenterSlackId: 'U3' }));
  let v = await slot(r1);
  assert.deepEqual([...who(v), v.revision, v.changeNote], ['U3', '', '', '', 'unconfirmed', 1, 'Presenter set by an organiser']);
  // What's refused: a stale revision, someone not in the roster, both a person and a name, twice at one meeting.
  await refused(rota.groupRotaAssign, req(boss, { rota: RG, slotId: r1, revision: 0, presenterSlackId: 'U1' }), 'aborted');
  await refused(rota.groupRotaAssign, req(boss, { rota: RG, slotId: r1, revision: 1, presenterSlackId: 'UNOBODY' }), 'invalid-argument', /roster/);
  await refused(rota.groupRotaAssign, req(boss, { rota: RG, slotId: r1, revision: 1, presenterSlackId: 'U1', name: 'A Guest' }), 'invalid-argument', /not both/);
  await refused(rota.groupRotaAssign, req(boss, { rota: RG, slotId: r1, revision: 1, name: 'N'.repeat(121) }), 'invalid-argument');
  await refused(rota.groupRotaAssign, req(boss, { rota: RG, slotId: r1b, revision: 0, presenterSlackId: 'U3' }), 'failed-precondition', /already present/);
  // The presenter gives their paper; an organiser can fill it in for them, with no note needed here.
  await rota.groupRotaEdit(req('three@example.org', { rota: RG, slotId: r1, revision: 1, topic: 'Their paper', paperUrl: 'https://example.org/a' }));
  await rota.groupRotaEdit(req(boss, { rota: RG, slotId: r1, revision: 2, topic: 'Their paper', paperUrl: 'https://example.org/a', why: 'Added for them' }));
  assert.deepEqual([(await slot(r1)).why, (await slot(r1)).changeNote], ['Added for them', 'Filled in by an organiser']);
  // Setting the same person again keeps their paper; somebody else starts with none.
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: r1, revision: 3, presenterSlackId: 'U3' }));
  assert.equal((await slot(r1)).topic, 'Their paper');
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: r1, revision: 4, presenterSlackId: 'U1' }));
  assert.deepEqual(who(await slot(r1)), ['U1', '', '', '', 'unconfirmed']);
  assert.equal((await slot(r1)).why, '');
  // Someone outside the roster, by name; then nobody, which opens the slot.
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: r1b, revision: 0, name: '  A Guest ' }));
  assert.deepEqual(who(await slot(r1b)), ['', 'A Guest', '', '', 'unconfirmed']);
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: r1b, revision: 1 }));
  v = await slot(r1b);
  assert.deepEqual([...who(v), v.changeNote], ['', '', '', '', 'unconfirmed', 'Slot opened by an organiser']);
  // The group meetings' organiser still needs a note to correct someone's talk.
  await rota.groupRotaClaim(req(one, { slotId: g1 }));
  await refused(rota.groupRotaEdit, req(boss, { slotId: g1, revision: 1, topic: 'Fixed' }), 'invalid-argument', /audit note/);
  await rota.groupRotaEdit(req(boss, { slotId: g1, revision: 1, topic: 'Fixed', auditNote: 'Typo' }));
  assert.equal((await slot(g1)).changeNote, 'Administrator correction: Typo');

  // ---------- moving a presenter ----------
  await rota.groupRotaEdit(req(one, { rota: RG, slotId: r1, revision: 5, topic: 'One’s paper', paperUrl: 'https://example.org/one', abstract: 'Abstract', why: 'Why' }));
  // To an open slot: they and their paper go, and the slot they leave opens.
  await refused(rota.groupRotaMove, req(one, { rota: RG, slotId: r1, otherSlotId: r2, revision: 6, otherRevision: 0 }), 'permission-denied');
  await refused(rota.groupRotaMove, req(boss, { rota: RG, slotId: r1, otherSlotId: r2, revision: 5, otherRevision: 0 }), 'aborted');
  await refused(rota.groupRotaMove, req(boss, { rota: RG, slotId: r1, otherSlotId: r1, revision: 6, otherRevision: 6 }), 'invalid-argument');
  await refused(rota.groupRotaMove, req(boss, { rota: RG, slotId: r2, otherSlotId: r1, revision: 0, otherRevision: 6 }), 'failed-precondition', /no presenter to move/);
  await refused(rota.groupRotaMove, req(boss, { rota: RG, slotId: r1, otherSlotId: g1, revision: 6, otherRevision: 2 }), 'not-found');
  await rota.groupRotaMove(req(boss, { rota: RG, slotId: r1, otherSlotId: r2, revision: 6, otherRevision: 0 }));
  v = await slot(r2);
  assert.deepEqual([...who(v), v.abstract, v.why, v.changeNote], ['U1', '', 'One’s paper', 'https://example.org/one', 'unconfirmed', 'Abstract', 'Why', 'Presenter moved by an organiser']);
  assert.deepEqual(who(await slot(r1)), ['', '', '', '', 'unconfirmed']);
  // To a taken slot: the two change places, each with their own paper.
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: r1, revision: 7, name: 'A Guest' }));
  await rota.groupRotaEdit(req(boss, { rota: RG, slotId: r1, revision: 8, topic: 'Guest’s paper' }));
  await rota.groupRotaMove(req(boss, { rota: RG, slotId: r2, otherSlotId: r1, revision: 1, otherRevision: 9 }));
  assert.deepEqual(who(await slot(r1)), ['U1', '', 'One’s paper', 'https://example.org/one', 'unconfirmed']);
  assert.deepEqual(who(await slot(r2)), ['', 'A Guest', 'Guest’s paper', '', 'unconfirmed']);
  // Never onto a meeting they already present at.
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: r2, revision: 2, presenterSlackId: 'U2' }));
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: r1b, revision: 2, presenterSlackId: 'U2' }));
  await refused(rota.groupRotaMove, req(boss, { rota: RG, slotId: r2, otherSlotId: r1, revision: 3, otherRevision: 10 }), 'failed-precondition', /twice/);
  // A swap waiting on someone's answer isn't moved under them.
  await db.collection('groupRotaSlots').doc(r2).update({ pendingActionId: 'a-swap' });
  await refused(rota.groupRotaMove, req(boss, { rota: RG, slotId: r1, otherSlotId: r2, revision: 10, otherRevision: 3 }), 'aborted');
  await refused(rota.groupRotaAssign, req(boss, { rota: RG, slotId: r2, revision: 3, presenterSlackId: '' }), 'aborted');
  // A BOLD discussion has no presenter.
  await db.collection('groupRotaSlots').doc(r2).update({ pendingActionId: '', slotType: 'discussion', presenterSlackId: '' });
  await refused(rota.groupRotaAssign, req(boss, { rota: RG, slotId: r2, revision: 3, presenterSlackId: 'U3' }), 'failed-precondition', /discussion/);
  await refused(rota.groupRotaMove, req(boss, { rota: RG, slotId: r1, otherSlotId: r2, revision: 10, otherRevision: 3 }), 'failed-precondition', /discussion/);

  // ---------- recording meetings already held ----------
  // A past date that isn't one of the series' (a Wednesday, years before it began): the reading group takes it.
  const held = '2020-03-04';
  await refused(rota.groupRotaSaveMeeting, req(boss, { date: held, seasonId: 'gm-organiser-season', slotCount: 1 }), 'failed-precondition', /choose one of its dates/);
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: held, seasonId: 'rg-organiser-season', slotCount: 1 }));
  // A date to come must still be one of its own.
  await refused(rota.groupRotaSaveMeeting, req(boss, { rota: RG, date: '2099-02-04', seasonId: 'rg-organiser-season', slotCount: 1 }), 'failed-precondition', /choose one of its dates/);
  const h1 = rg + '-' + held + '-slot-1';
  // Whoever is put on it presented; their paper is filled in by the organiser.
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: h1, revision: 0, presenterSlackId: 'U2' }));
  assert.deepEqual(who(await slot(h1)), ['U2', '', '', '', 'presented']);
  await rota.groupRotaEdit(req(boss, { rota: RG, slotId: h1, revision: 1, topic: 'An old paper', paperUrl: 'https://example.org/old' }));
  await rota.groupRotaOutcome(req(boss, { rota: RG, slotId: h1, revision: 2, outcome: 'did-not-present' }));
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: h1, revision: 3, name: 'A Guest' }));
  assert.deepEqual(who(await slot(h1)), ['', 'A Guest', '', '', 'presented']);
  // It's in the page's Archive, as held; opening it leaves no outcome.
  const snap = await rota.groupRotaSnapshot(req(one, { rota: RG }));
  assert.equal(snap.meetings.some(m => m.date === held && m.status === 'scheduled'), true);
  assert.equal(snap.slots.find(s => s.id === h1).legacyName, 'A Guest');
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: h1, revision: 4 }));
  assert.equal((await slot(h1)).outcome, 'unconfirmed');

  // ---------- who an organiser chooses from ----------
  // The whole roster for the reading group's organiser; as before for everyone else and for the group meetings.
  const names = async (email, data) => (await rota.groupRotaAccess(req(email, data))).people.map(p => p.slackId).sort();
  assert.deepEqual(await names(boss, { rota: RG }), ['U1', 'U2', 'U3', 'UA']);
  assert.equal((await names(boss, {})).includes('U3'), false);
  assert.equal((await names(one, { rota: RG })).includes('U3'), false);

  // Whoever an organiser puts on a slot of a meeting to come, or takes off one, is told (tests/rota-assign.emulator.cjs);
  // moving them, and a meeting already held, tell nobody.
  assert.equal(sends.filter(x => x[1] !== 'rota-assigned').length, 0, 'moving presenters messages nobody');
  console.log('Rota organiser emulator test passed: organisers set and move presenters and record past meetings, on the reading group only.');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
