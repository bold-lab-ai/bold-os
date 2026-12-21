// Two rotas on the same date, each with its own organiser: taking part in one, its pending swaps and its
// organiser's reach stop at that rota. Against the Firestore emulator, as tests/rota-two-series.emulator.cjs:
// `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-scope.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-rota-scope-' + Date.now() });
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
const RG = 'reading-group.html', gm = 'gm-scope-test', rg = 'rg-scope-test';
const mail = id => id.toLowerCase() + '@example.org', gmBoss = mail('GMBOSS'), rgBoss = mail('RGBOSS');
// on(RG, …): a call on the reading group's page; on('', …): on the group meetings'.
const on = (page, email, data) => ({ email, data: { ...(page ? { rota: page } : {}), ...data } });
const refused = async (fn, r, want) => assert.rejects(() => fn(r), e => { assert.equal(e.code, want, e.message); return true; });
const read = async id => (await db.collection('groupRotaSlots').doc(id).get()).data();
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('ok    ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e.message).split('\n')[0]); } };

(async () => {
  for (const [id, page, boss] of [[gm, 'group-meetings.html', gmBoss], [rg, RG, rgBoss]])
    await db.collection('eventSeries').doc(id).set({ id, kind: 'meeting', meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1 }, page, title: page, hidden: false, visibleTo: 'internal', organisers: [boss] });
  for (const id of ['U1', 'U2', 'U3', 'GMBOSS', 'RGBOSS']) {
    await db.collection('people').doc(id).set({ email: mail(id), slackId: id, name: id });
    await db.collection('members').doc(mail(id)).set({ category: 'internal' });
  }
  // The same two Mondays on both rotas, each set up by its own organiser.
  const day = '2099-01-05', next = '2099-01-12';
  await db.collection('groupMeetingSeasons').doc('gm-scope-season').set({ label: 'Group', publicationState: 'published' });
  await rota.groupRotaSaveSeason(on(RG, rgBoss, { id: 'rg-scope-season', label: 'Reading', publicationState: 'published' }));
  for (const date of [day, next]) {
    await rota.groupRotaSaveMeeting(on('', gmBoss, { date, seasonId: 'gm-scope-season', slotCount: 2 }));
    await rota.groupRotaSaveMeeting(on(RG, rgBoss, { date, seasonId: 'rg-scope-season', slotCount: 1 }));
  }
  const g = (date, n) => date + '-slot-' + n, r = date => rg + '-' + date + '-slot-1';
  const registered = async (page, id) => (await rota.groupRotaAccess(on(page, mail(id), {}))).registered;
  const active = async (page, boss, id) => (await rota.groupRotaSnapshot(on(page, boss, {}))).members.find(m => m.id === id).active;

  await check('an organiser of one rota doesn’t manage the other', async () => {
    await refused(rota.groupRotaSaveMeeting, on('', rgBoss, { date: '2099-01-19', seasonId: 'gm-scope-season', slotCount: 1 }), 'permission-denied');
    await refused(rota.groupRotaSaveMeeting, on(RG, gmBoss, { date: '2099-01-19', seasonId: 'rg-scope-season', slotCount: 1 }), 'permission-denied');
  });

  await check('leaving one rota leaves taking part in the other as it was', async () => {
    await rota.groupRotaLeave(on(RG, mail('U1'), {}));
    assert.deepEqual([await registered(RG, 'U1'), await registered('', 'U1')], [false, true]);
    assert.deepEqual([await active(RG, rgBoss, 'U1'), await active('', gmBoss, 'U1')], [false, true]);
    // They still claim at the group meetings. (The reading group's slots are asked for, never claimed.)
    await rota.groupRotaClaim(on('', mail('U1'), { slotId: g(day, 1) }));
    await refused(rota.groupRotaClaim, on(RG, mail('U1'), { slotId: r(day) }), 'failed-precondition', /ask to present instead/);
    // The other way round, and back.
    await rota.groupRotaLeave(on('', mail('U2'), {}));
    assert.deepEqual([await registered(RG, 'U2'), await registered('', 'U2')], [true, false]);
    await rota.groupRotaRegister(on('', mail('U2'), {}));
    await rota.groupRotaRegister(on(RG, mail('U1'), {}));
    assert.deepEqual([await registered(RG, 'U1'), await registered('', 'U2')], [true, true]);
  });

  await check('/rota leave in Slack is the group meetings’, as before there were several rotas', async () => {
    await rota.slackCommand({ command: '/rota', user_id: 'U3', team_id: 'T0B7DUVFEM8', text: 'leave' });
    assert.deepEqual([await registered('', 'U3'), await registered(RG, 'U3')], [false, true]);
    await rota.slackCommand({ command: '/rota', user_id: 'U3', team_id: 'T0B7DUVFEM8', text: 'join' });
    assert.equal(await registered('', 'U3'), true);
  });

  let swapId = '';
  await check('a pending swap is listed on its own rota only', async () => {
    await rota.groupRotaClaim(on('', mail('U2'), { slotId: g(next, 1) }));
    swapId = (await rota.groupRotaRequestSwap(on('', mail('U1'), { slotId: g(day, 1), otherSlotId: g(next, 1) }))).id;
    const listed = async (page, id) => (await rota.groupRotaAccess(on(page, mail(id), {}))).swaps.map(s => s.id);
    assert.deepEqual([await listed('', 'U1'), await listed('', 'U2')], [[swapId], [swapId]]);
    assert.deepEqual([await listed(RG, 'U1'), await listed(RG, 'U2')], [[], []]);
  });

  await check('only an organiser of a swap’s rota sends its message again', async () => {
    await db.collection('groupRotaSwaps').doc(swapId).update({ notificationState: 'failed' });
    await db.collection('groupRotaNotifications').doc('swap-' + swapId).set({ kind: 'swap', swapId, status: 'failed', at: 1 });
    const before = sends.length;
    await refused(rota.groupRotaRetrySwap, on(RG, rgBoss, { id: swapId }), 'not-found');
    assert.equal(sends.length, before);
    await rota.groupRotaRetrySwap(on('', gmBoss, { id: swapId }));
    assert.equal(sends.length, before + 1);
  });

  await check('only an organiser of an offer’s rota withdraws it', async () => {
    const offered = await rota.groupRotaOfferShort(on('', gmBoss, { slotId: g(day, 2), recipientSlackId: 'U3' }));
    await refused(rota.groupRotaCancelOffer, on(RG, rgBoss, { id: offered.id }), 'not-found');
    assert.equal((await db.collection('groupRotaOffers').doc(offered.id).get()).data().status, 'pending');
    assert.equal((await read(g(day, 2))).pendingActionId, offered.id);
    await rota.groupRotaCancelOffer(on('', gmBoss, { id: offered.id }));
    assert.equal((await db.collection('groupRotaOffers').doc(offered.id).get()).data().status, 'cancelled');
    assert.equal((await read(g(day, 2))).pendingActionId, '');
  });

  await check('two rotas saving a season under one ID at once: one has it, the other is refused', async () => {
    for (let i = 0; i < 12; i++) {
      const id = 'scope-race-' + i, save = (page, boss) => rota.groupRotaSaveSeason(on(page, boss, { id, label: page || 'group', publicationState: 'published' })).then(() => 'saved', e => e.code);
      const went = await Promise.all([save('', gmBoss), save(RG, rgBoss)]);
      assert.deepEqual(went.slice().sort(), ['already-exists', 'saved'], id + ': ' + went.join(', '));
      // It is whoever saved it's, and stays so.
      const owner = (await db.collection('groupMeetingSeasons').doc(id).get()).data();
      assert.deepEqual([owner.series, owner.label], went[0] === 'saved' ? [gm, 'group'] : [rg, RG]);
    }
  });

  console.log(failed ? failed + ' failed' : 'rota-scope: all passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
