// Drawing a rota from the pool (rota-kinds.js `assign`, draftOrder): a draft season of one presenter a week, seen
// by organisers only, drawn again, rearranged, discarded or published. Against the Firestore emulator, as
// tests/rota-pool.emulator.cjs: `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-draft.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-rota-draft' });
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
(async () => {
  const gm = 'gm-draft-test', rg = 'rg-draft-test', boss = 'admin@example.org';
  const mail = id => id.toLowerCase() + '@example.org';
  // The reading group meets on Mondays from 2099-01-05; its 2099-03-16 is cancelled on the Calendar.
  for (const [id, page] of [[gm, 'group-meetings.html'], [rg, RG]])
    await db.collection('eventSeries').doc(id).set({ id, kind: 'meeting', meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1 }, eventStart: '2099-01-05', meetingMoved: { '2099-03-16': { cancelled: true } },
      page, title: page, hidden: false, visibleTo: 'internal', organisers: [boss] });
  // Six in the pool, three at each of two institutions. Old1 and Old2 have presented; the others never.
  const people = [['N1', 'Aye'], ['N2', 'Aye'], ['N3', 'Bee'], ['N4', 'Bee'], ['OLD1', 'Aye'], ['OLD2', 'Bee']];
  for (const [id, institution] of [...people, ['OUT', 'Aye']]) {
    await db.collection('people').doc(id).set({ email: mail(id), slackId: id, name: id });
    await db.collection('members').doc(mail(id)).set({ category: 'internal', role: 'PhD student', institution });
  }
  await db.collection('people').doc('UA').set({ email: boss, slackId: 'UA', name: 'UA' });
  await db.collection('members').doc(boss).set({ category: 'internal', role: 'Postdoc', institution: 'Aye' });
  const draft = data => rota.groupRotaDraft(req(boss, { rota: RG, ...data }));
  const slotsOf = async season => {
    const dates = (await db.collection('groupRotaMeetings').where('series', '==', rg).get()).docs.map(m => m.data()).filter(m => m.seasonId === season).map(m => m.date).sort();
    const all = (await db.collection('groupRotaSlots').where('seriesId', '==', rg).get()).docs.map(s => s.data());
    return dates.map(date => [date, (all.find(s => s.meetingId === date) || {}).presenterSlackId]);
  };

  // What they presented before: recorded on the site. OLD2 most recently; OUT too, who isn't in the pool.
  await rota.groupRotaSaveSeason(req(boss, { rota: RG, id: 'rg-draft-past', label: 'Before', publicationState: 'published' }));
  for (const [date, who, outcome] of [['2020-01-06', 'OLD1'], ['2020-02-03', 'OLD2'], ['2020-03-02', 'OUT'], ['2020-04-06', 'N1', 'did-not-present']]) {
    await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date, seasonId: 'rg-draft-past', slotCount: 1 }));
    const id = rg + '-' + date + '-slot-1';
    await rota.groupRotaAssign(req(boss, { rota: RG, slotId: id, revision: 0, presenterSlackId: who }));
    if (outcome) await rota.groupRotaOutcome(req(boss, { rota: RG, slotId: id, revision: 1, outcome }));
  }

  // ---------- who may draw, and from what ----------
  const ask = { action: 'draw', label: 'Spring', start: '2099-03-02', spare: 1 };
  await refused(rota.groupRotaDraft, req(boss, { ...ask }), 'failed-precondition', /claim their own slots/);            // the group meetings
  await refused(rota.groupRotaDraft, req(mail('N1'), { rota: RG, ...ask }), 'permission-denied');
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, ...ask }), 'failed-precondition', /Nobody is in the presenter pool/);
  await rota.groupRotaPool(req(boss, { rota: RG, action: 'add', slackIds: people.map(p => p[0]) }));
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, ...ask, action: 'shuffle' }), 'invalid-argument');
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, ...ask, start: '2020-03-02' }), 'invalid-argument', /today or later/);
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, ...ask, start: '2099-03-03' }), 'failed-precondition', /own dates/);   // a Tuesday
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, ...ask, label: '' }), 'invalid-argument', /name/);
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, ...ask, spare: 13 }), 'invalid-argument', /spare/);

  // ---------- a drawing ----------
  // A published meeting of another season already sits on 2099-03-09: the draft passes over it.
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: '2099-03-09', seasonId: 'rg-draft-past', slotCount: 1 }));
  const first = await draft(ask);
  assert.deepEqual([first.meetings, first.presenters], [7, 6]);
  let drawn = await slotsOf(first.id);
  // Mondays from the first date, less the one taken and the one cancelled on the Calendar; the spare week is open.
  assert.deepEqual(drawn.map(x => x[0]), ['2099-03-02', '2099-03-23', '2099-03-30', '2099-04-06', '2099-04-13', '2099-04-20', '2099-04-27']);
  assert.equal(drawn[6][1], '');
  const order = drawn.slice(0, 6).map(x => x[1]);
  // Everyone in the pool once, nobody outside it.
  assert.deepEqual(order.slice().sort(), ['N1', 'N2', 'N3', 'N4', 'OLD1', 'OLD2']);
  // Whoever never presented first (N1 was down but did not present); then whoever presented longest ago.
  assert.deepEqual(order.slice(0, 4).sort(), ['N1', 'N2', 'N3', 'N4']);
  assert.deepEqual(order.slice(4), ['OLD1', 'OLD2']);
  // Institutions alternate among the four who never presented (two of each).
  const where = Object.fromEntries(people);
  for (let i = 1; i < 4; i++) assert.notEqual(where[order[i]], where[order[i - 1]], order.join(' '));
  // The season is a draft of this rota; each slot is a new one with its presenter and no paper.
  const season = (await db.collection('groupMeetingSeasons').doc(first.id).get()).data();
  assert.deepEqual([season.series, season.label, season.publicationState, season.drawn.start, season.drawn.spare], [rg, 'Spring', 'draft', '2099-03-02', 1]);
  assert.equal('by' in season.drawn, false);   // the page is sent `drawn`: no email in it
  const one = (await db.collection('groupRotaSlots').doc(rg + '-2099-03-02-slot-1').get()).data();
  assert.deepEqual([one.slotNumber, one.revision, one.origin, one.outcome, one.topic, one.paperUrl, one.abstract, one.why, one.changeNote], [1, 0, 'site', 'unconfirmed', '', '', '', '', 'Rota drawn']);

  // ---------- only organisers see a draft ----------
  const seenBy = async email => (await rota.groupRotaSnapshot(req(email, { rota: RG }))).meetings.map(m => m.date).filter(d => d > '2099-03-10');
  assert.deepEqual(await seenBy(mail('N1')), []);
  assert.equal((await seenBy(boss)).length, 6);
  const organiserSeasons = (await rota.groupRotaSnapshot(req(boss, { rota: RG }))).seasons;
  assert.deepEqual(organiserSeasons.find(s => s.id === first.id).publicationState, 'draft');
  assert.equal((await rota.groupRotaSnapshot(req(mail('N1'), { rota: RG }))).seasons.some(s => s.id === first.id), false);

  // ---------- rearranging, drawing again, discarding ----------
  // Moving a presenter works on a draft, as on a published rota.
  const a = rg + '-2099-03-02-slot-1', b = rg + '-2099-04-27-slot-1';
  await rota.groupRotaMove(req(boss, { rota: RG, slotId: a, otherSlotId: b, revision: 0, otherRevision: 0 }));
  assert.equal((await slotsOf(first.id))[6][1], order[0]);
  // Drawing again: the same dates and people, from what it was drawn with; what was rearranged is gone.
  const again = await draft({ action: 'draw', seasonId: first.id });
  assert.deepEqual([again.id, again.meetings, again.presenters], [first.id, 7, 6]);
  drawn = await slotsOf(first.id);
  assert.deepEqual(drawn.map(x => x[0]), ['2099-03-02', '2099-03-23', '2099-03-30', '2099-04-06', '2099-04-13', '2099-04-20', '2099-04-27']);
  assert.equal(drawn[6][1], '');
  assert.deepEqual(drawn.slice(4, 6).map(x => x[1]), ['OLD1', 'OLD2']);
  assert.equal((await db.collection('groupMeetingSeasons').doc(first.id).get()).data().label, 'Spring');
  // A second draft takes the dates after the first's; discarding it removes its meetings, slots and season only.
  const second = await draft({ action: 'draw', label: 'Other', start: '2099-03-02', spare: 0 });
  assert.equal((await slotsOf(second.id))[0][0], '2099-05-04');
  await refused(rota.groupRotaDraft, req(mail('N1'), { rota: RG, action: 'discard', seasonId: second.id }), 'permission-denied');
  await draft({ action: 'discard', seasonId: second.id });
  assert.equal((await db.collection('groupMeetingSeasons').doc(second.id).get()).exists, false);
  assert.deepEqual(await slotsOf(second.id), []);
  assert.equal((await db.collection('groupRotaSlots').doc(rg + '-2099-05-04-slot-1').get()).exists, false);
  assert.equal((await slotsOf(first.id)).length, 7);
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, action: 'discard', seasonId: second.id }), 'not-found');
  // Not another rota's season, nor a published one.
  await db.collection('groupMeetingSeasons').doc('gm-draft-season').set({ label: 'Group season', publicationState: 'draft' });
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, action: 'discard', seasonId: 'gm-draft-season' }), 'not-found');
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, action: 'draw', seasonId: 'rg-draft-past' }), 'failed-precondition', /published already/);
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, action: 'discard', seasonId: 'rg-draft-past' }), 'failed-precondition', /published already/);
  assert.equal((await slotsOf('rg-draft-past')).length, 5);

  // ---------- publishing ----------
  await refused(rota.groupRotaDraft, req(mail('N1'), { rota: RG, action: 'publish', seasonId: first.id }), 'permission-denied');
  assert.equal(sends.length, 0, 'drawing, rearranging and discarding message nobody');
  await draft({ action: 'publish', seasonId: first.id });
  assert.equal((await db.collection('groupMeetingSeasons').doc(first.id).get()).data().publicationState, 'published');
  assert.equal((await seenBy(mail('N1'))).length, 6);
  // Published, it's the rota: not drawn again or discarded, and its presenters have their slots.
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, action: 'draw', seasonId: first.id }), 'failed-precondition', /published already/);
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, action: 'publish', seasonId: first.id }), 'failed-precondition', /published already/);
  const mine = drawn[0];
  await rota.groupRotaEdit(req(mail(mine[1]), { rota: RG, slotId: rg + '-' + mine[0] + '-slot-1', revision: 0, topic: 'My paper' }));

  // Publishing told each of the six their date (tests/rota-messages.emulator.cjs says what).
  assert.equal(sends.length, 6);
  console.log('Rota draft emulator test passed: a rota drawn from the pool, as a draft, then published.');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
