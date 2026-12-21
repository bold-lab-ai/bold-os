// Edge cases of a rota whose organisers set the presenters (rota-kinds.js `assign`): swapping as someone who
// isn't BOLD-internal, a draft that takes no swap or offer and counts as nobody's history, pushing back at a published rota's end, publishing a drawn
// draft by its details, drawing again after its first date, and moving between a held meeting and one to come.
// Against the Firestore emulator, as tests/rota-draft.emulator.cjs:
// `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-edges.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-rota-edges-' + Date.now() });
const db = admin.firestore();
const rota = require('../functions/group-rota')({
  db, admin, HttpsError, onCall: (opts, fn) => fn || opts, onSchedule: (opts, fn) => fn,
  signedInEmail: r => r.email, requireAccess: async () => {}, seesEvent: async () => true, rolesEmails: async () => [],
  groupFor: async email => (await db.collection('members').doc(email).get()).data()?.category || 'pan',
  isFullWrite: async () => false, viewingAs: () => '',
  pilotSlack: async () => ({ pilot: true }), botToken: { value: () => 'mock-token' }, logger: { error: () => {}, warn: () => {} }
});
const RG = 'reading-group.html', rg = 'rg-edges-test', boss = 'admin@example.org';
const mail = id => id.toLowerCase() + '@example.org';
const req = (email, data) => ({ email, data: { rota: RG, ...data } });
const refused = async (fn, r, want, message) => assert.rejects(() => fn(r), e => { assert.equal(e.code, want, e.message); if (message) assert.match(e.message, message); return true; });
const slot = date => rg + '-' + date + '-slot-1';
const read = async date => (await db.collection('groupRotaSlots').doc(slot(date)).get()).data();
const put = async (date, who) => rota.groupRotaAssign(req(boss, { slotId: slot(date), revision: (await read(date)).revision, presenterSlackId: who }));
const meeting = (date, seasonId) => rota.groupRotaSaveMeeting(req(boss, { date, seasonId, slotCount: 1 }));
const draw = data => rota.groupRotaDraft(req(boss, { action: 'draw', ...data }));
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('ok    ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e.message).split('\n')[0]); } };

(async () => {
  // Mondays since 2020. Two BOLD-internal members and two associates, who present here though they couldn't claim at the group meetings.
  await db.collection('eventSeries').doc(rg).set({ id: rg, kind: 'meeting', meeting: { day: 'MO', time: '16:00', minutes: 60, every: 1 }, eventStart: '2020-01-06',
    page: RG, title: RG, hidden: false, visibleTo: 'internal', organisers: [boss] });
  for (const [id, category] of [['INT1', 'internal'], ['INT2', 'internal'], ['ASSOC1', 'associate'], ['ASSOC2', 'associate'], ['UA', 'internal']]) {
    const email = id === 'UA' ? boss : mail(id);
    await db.collection('people').doc(id).set({ email, slackId: id, name: id });
    await db.collection('members').doc(email).set({ category, role: 'PhD student', institution: 'Aye' });
  }
  await rota.groupRotaSaveSeason(req(boss, { id: 'rg-edges-live', label: 'Live', publicationState: 'published' }));

  await check('1  an associate the organisers put on the rota swaps with another, and isn’t told only BOLD-internal present', async () => {
    await meeting('2099-01-05', 'rg-edges-live'); await meeting('2099-01-12', 'rg-edges-live');
    await put('2099-01-05', 'ASSOC1'); await put('2099-01-12', 'ASSOC2');
    assert.equal((await rota.groupRotaAccess(req(mail('ASSOC1'), {}))).reason, '');
    const asked = await rota.groupRotaRequestSwap(req(mail('ASSOC1'), { slotId: slot('2099-01-05'), otherSlotId: slot('2099-01-12') }));
    assert.equal(await rota.slackAction({ user: { id: 'ASSOC2' }, actions: [{ action_id: 'rota_swap_confirm', value: asked.id }] }), true);
    assert.equal((await db.collection('groupRotaSwaps').doc(asked.id).get()).data().status, 'confirmed');
    assert.deepEqual([(await read('2099-01-05')).presenterSlackId, (await read('2099-01-12')).presenterSlackId], ['ASSOC2', 'ASSOC1']);
  });

  await rota.groupRotaPool(req(boss, { action: 'add', slackIds: ['INT1', 'INT2'] }));

  await check('2  a draft takes no swap and no offer, so nobody is contacted about it and it is drawn again or discarded freely', async () => {
    const d = await draw({ label: 'Pending', start: '2099-03-02', spare: 1 });
    const first = (await read('2099-03-02')).presenterSlackId, email = first === 'UA' ? boss : mail(first);
    // Between two of its slots; and between one of its slots and a published one.
    await refused(rota.groupRotaRequestSwap, req(email, { slotId: slot('2099-03-02'), otherSlotId: slot('2099-03-09') }), 'failed-precondition', /still a draft/);
    await meeting('2099-09-07', 'rg-edges-live'); await put('2099-09-07', first === 'INT2' ? 'INT1' : 'INT2');
    await refused(rota.groupRotaRequestSwap, req(email, { slotId: slot('2099-03-02'), otherSlotId: slot('2099-09-07') }), 'failed-precondition', /still a draft/);
    await refused(rota.groupRotaRequestSwap, req(mail(first === 'INT2' ? 'INT1' : 'INT2'), { slotId: slot('2099-09-07'), otherSlotId: slot('2099-03-02') }), 'failed-precondition', /still a draft/);
    // Its spare week's open slot isn't offered either.
    const open = (await db.collection('groupRotaSlots').where('seriesId', '==', rg).get()).docs.find(s => s.data().meetingId > '2099-03-02' && s.data().meetingId < '2099-09-01' && !s.data().presenterSlackId);
    await refused(rota.groupRotaOfferShort, req(boss, { slotId: open.id, recipientSlackId: 'UA' }), 'failed-precondition', /still a draft/);
    assert.deepEqual([(await db.collection('groupRotaSwaps').get()).docs.filter(s => s.data().status === 'pending').length, (await db.collection('groupRotaOffers').get()).size], [0, 0]);
    assert.ok(!(await read('2099-03-02')).pendingActionId);
    // Nothing holds it up.
    await rota.groupRotaDraft(req(boss, { action: 'draw', seasonId: d.id }));
    await rota.groupRotaDraft(req(boss, { action: 'discard', seasonId: d.id }));
    assert.equal(await read('2099-03-02'), undefined);
    // Published, the same swap goes through.
    const live = await draw({ label: 'Then published', start: '2099-03-02', spare: 0 });
    await rota.groupRotaDraft(req(boss, { action: 'publish', seasonId: live.id, tell: false }));
    const who = (await read('2099-03-02')).presenterSlackId;
    await rota.groupRotaRequestSwap(req(who === 'UA' ? boss : mail(who), { slotId: slot('2099-03-02'), otherSlotId: slot('2099-03-09') }));
  });

  await check('3  pushing back at a published rota’s end doesn’t put its presenter in a draft nobody sees', async () => {
    await meeting('2099-11-02', 'rg-edges-live'); await put('2099-11-02', 'INT1');
    // The draft that follows it: two presenters and a spare week, open.
    const d = await draw({ label: 'Next', start: '2099-11-09', spare: 1 });
    const drafted = async () => [(await read('2099-11-09')).presenterSlackId, (await read('2099-11-16')).presenterSlackId, (await read('2099-11-23')).presenterSlackId];
    const before = await drafted();
    await refused(rota.groupRotaShift, req(boss, { date: '2099-11-02' }), 'failed-precondition', /Add a meeting with open slots/);
    assert.equal((await read('2099-11-02')).presenterSlackId, 'INT1');
    assert.deepEqual(await drafted(), before);
    // A published meeting after it takes them, passing over the draft's.
    await meeting('2099-11-30', 'rg-edges-live');
    assert.equal((await rota.groupRotaShift(req(boss, { date: '2099-11-02' }))).moved, 1);
    assert.deepEqual([(await read('2099-11-02')).presenterSlackId, (await read('2099-11-30')).presenterSlackId], ['', 'INT1']);
    assert.deepEqual(await drafted(), before);
    await rota.groupRotaDraft(req(boss, { action: 'discard', seasonId: d.id }));
  });

  await check('4  a drawn draft’s details can be changed, but it’s published only as a draft is, where its presenters are told', async () => {
    const d = await draw({ label: 'Drawn', start: '2099-06-01', spare: 0 });
    await refused(rota.groupRotaSaveSeason, req(boss, { id: d.id, label: 'Drawn', publicationState: 'published' }), 'failed-precondition', /Publish/);
    await rota.groupRotaSaveSeason(req(boss, { id: d.id, label: 'Drawn, renamed', publicationState: 'draft' }));
    const season = (await db.collection('groupMeetingSeasons').doc(d.id).get()).data();
    assert.deepEqual([season.label, season.publicationState, season.drawn.start], ['Drawn, renamed', 'draft', '2099-06-01']);
    await rota.groupRotaDraft(req(boss, { action: 'discard', seasonId: d.id }));
  });

  await check('5  drawing a draft again after its first date has passed starts from the rota’s next date', async () => {
    const d = await draw({ label: 'Late', start: '2099-07-06', spare: 0 });
    await db.collection('groupMeetingSeasons').doc(d.id).update({ 'drawn.start': '2020-01-06' });
    const again = await draw({ seasonId: d.id });
    assert.equal(again.meetings, 2);
    const start = (await db.collection('groupMeetingSeasons').doc(d.id).get()).data().drawn.start, today = new Date().toISOString().slice(0, 10);
    assert.ok(start >= today && start < new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 10), 'the next Monday, not ' + start);
    assert.equal(new Date(start + 'T12:00:00Z').getUTCDay(), 1);
    await rota.groupRotaDraft(req(boss, { action: 'discard', seasonId: d.id }));
  });

  await check('5b a draft whose date has passed is nobody’s presentation history: only published meetings decide who is drawn first', async () => {
    const held = async (date, seasonId, who) => {
      await db.collection('groupRotaMeetings').doc(rg + '-' + date).set({ date, seasonId, series: rg, status: 'scheduled', origin: 'site' });
      await db.collection('groupRotaSlots').doc(slot(date)).set({ seriesId: rg, meetingId: date, date, slotNumber: 1, presenterSlackId: who, outcome: 'unconfirmed', revision: 1, origin: 'site' });
    };
    // INT2 presented in 2020, on the published rota. INT1 was only ever on a draft, later, that nobody saw.
    await db.collection('groupMeetingSeasons').doc('rg-edges-stale').set({ series: rg, label: 'Never published', publicationState: 'draft' });
    await held('2020-03-02', 'rg-edges-live', 'INT2');
    await held('2021-03-01', 'rg-edges-stale', 'INT1');
    // Were the draft counted, INT1 would be the more recent presenter and come last. Never having presented, they come first, every time.
    for (let i = 0; i < 6; i++) {
      const d = await draw({ label: 'History', start: '2099-12-07', spare: 0 });
      assert.deepEqual([(await read('2099-12-07')).presenterSlackId, (await read('2099-12-14')).presenterSlackId], ['INT1', 'INT2']);
      await rota.groupRotaDraft(req(boss, { action: 'discard', seasonId: d.id }));
    }
    await db.collection('groupRotaSlots').doc(slot('2021-03-01')).delete(); await db.collection('groupRotaMeetings').doc(rg + '-2021-03-01').delete();
    await db.collection('groupRotaSlots').doc(slot('2020-03-02')).delete(); await db.collection('groupRotaMeetings').doc(rg + '-2020-03-02').delete();
  });

  await check('6  moving presenters between a held meeting and one to come leaves each meeting its own outcome', async () => {
    await meeting('2020-02-03', 'rg-edges-live'); await meeting('2099-02-02', 'rg-edges-live');
    await put('2020-02-03', 'INT1'); await put('2099-02-02', 'INT2');
    assert.deepEqual([(await read('2020-02-03')).outcome, (await read('2099-02-02')).outcome], ['presented', 'unconfirmed']);
    await rota.groupRotaMove(req(boss, { slotId: slot('2020-02-03'), otherSlotId: slot('2099-02-02'), revision: 1, otherRevision: 1 }));
    const [held, coming] = [await read('2020-02-03'), await read('2099-02-02')];
    assert.deepEqual([held.presenterSlackId, held.outcome, coming.presenterSlackId, coming.outcome], ['INT2', 'presented', 'INT1', 'unconfirmed']);
    // Moved to an open slot to come, the held one is left open, with nobody having presented.
    await meeting('2099-02-09', 'rg-edges-live');
    await rota.groupRotaMove(req(boss, { slotId: slot('2020-02-03'), otherSlotId: slot('2099-02-09'), revision: 2, otherRevision: 0 }));
    assert.deepEqual([(await read('2020-02-03')).outcome, (await read('2099-02-09')).outcome], ['unconfirmed', 'unconfirmed']);
  });

  console.log(failed ? failed + ' failed' : 'rota-edges: all passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
