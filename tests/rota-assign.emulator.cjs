// An organiser's direct control of their rota: someone put on a slot at once, replaced, or taken off it (the slot
// then open to claims and offers again), and a slot removed. On the group meetings, beside members claiming
// open slots; and each organiser on their own rota only. Against the Firestore emulator, as
// tests/rota-scope.emulator.cjs: `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-assign.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-rota-assign-' + Date.now() });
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
const RG = 'reading-group.html', gm = 'gm-assign-test', rg = 'rg-assign-test';
const mail = id => id.toLowerCase() + '@example.org', gmBoss = mail('GMBOSS'), rgBoss = mail('RGBOSS');
const on = (page, email, data) => ({ email, data: { ...(page ? { rota: page } : {}), ...data } });
const refused = async (fn, r, want, message) => assert.rejects(() => fn(r), e => { assert.equal(e.code, want, e.message); if (message) assert.match(e.message, message); return true; });
const read = async id => (await db.collection('groupRotaSlots').doc(id).get()).data();
const g = (date, n) => date + '-slot-' + n, r = date => rg + '-' + date + '-slot-1';
// The organiser of the group meetings puts `who` on a slot of theirs, at the revision it has.
const put = async (id, who, boss = gmBoss, page = '') => rota.groupRotaAssign(on(page, boss, { slotId: id, revision: (await read(id)).revision, ...who }));
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('ok    ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e.message).split('\n')[0]); } };

(async () => {
  for (const [id, page, boss] of [[gm, 'group-meetings.html', gmBoss], [rg, RG, rgBoss]])
    await db.collection('eventSeries').doc(id).set({ id, kind: 'meeting', meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1 }, page, title: page, hidden: false, visibleTo: 'internal', organisers: [boss] });
  for (const [id, category] of [['U1', 'internal'], ['U2', 'internal'], ['U3', 'internal'], ['ASSOC', 'associate'], ['GMBOSS', 'internal'], ['RGBOSS', 'internal']]) {
    await db.collection('people').doc(id).set({ email: mail(id), slackId: id, name: id });
    await db.collection('members').doc(mail(id)).set({ category });
  }
  const day = '2099-01-05', next = '2099-01-12', held = '2020-01-06';
  await db.collection('groupMeetingSeasons').doc('gm-assign-season').set({ label: 'Group', publicationState: 'published' });
  await rota.groupRotaSaveSeason(on(RG, rgBoss, { id: 'rg-assign-season', label: 'Reading', publicationState: 'published' }));
  for (const date of [day, next, held]) await rota.groupRotaSaveMeeting(on('', gmBoss, { date, seasonId: 'gm-assign-season', slotCount: 2 }));
  await rota.groupRotaSaveMeeting(on(RG, rgBoss, { date: day, seasonId: 'rg-assign-season', slotCount: 1 }));

  await check('only an organiser of the rota sets its presenters', async () => {
    await refused(rota.groupRotaAssign, on('', mail('U1'), { slotId: g(day, 1), revision: 0, presenterSlackId: 'U1' }), 'permission-denied');
    // The reading group's organiser: not on the group meetings; nor the group meetings' slot through their own rota.
    await refused(rota.groupRotaAssign, on('', rgBoss, { slotId: g(day, 1), revision: 0, presenterSlackId: 'U1' }), 'permission-denied');
    await refused(rota.groupRotaAssign, on(RG, rgBoss, { slotId: g(day, 1), revision: 0, presenterSlackId: 'U1' }), 'not-found');
    assert.equal((await read(g(day, 1))).presenterSlackId, '');
  });

  await check('someone is on the slot at once, with nothing to accept, and is told', async () => {
    const before = sends.length;
    await put(g(day, 1), { presenterSlackId: 'U1' });
    const v = await read(g(day, 1));
    assert.deepEqual([v.presenterSlackId, v.pendingActionId || '', v.outcome, v.revision, v.changeNote], ['U1', '', 'unconfirmed', 1, 'Presenter set by an organiser']);
    assert.equal((await db.collection('groupRotaOffers').get()).size, 0);
    assert.equal(sends.length, before + 1);
    assert.deepEqual([sends.at(-1).key, sends.at(-1).emails], ['rota-assigned', [mail('U1')]]);
    assert.match(sends.at(-1).text, /^You present at the group meetings on Monday 5 January: GMBOSS put you on the rota\. <https:\/\/bold-lab-ai\.github\.io\/bold-os\/group-meetings\.html\?date=2099-01-05&slot=1\|See the rota>, where you add your talk, swap with someone, or decline/);
  });

  await check('replacing them starts the slot with no talk of the one before; the same person keeps theirs', async () => {
    await rota.groupRotaEdit(on('', mail('U1'), { slotId: g(day, 1), revision: 1, topic: 'A talk', projectId: '', slidesUrl: 'https://example.org/slides' }));
    await put(g(day, 1), { presenterSlackId: 'U1' });
    assert.deepEqual([(await read(g(day, 1))).topic, (await read(g(day, 1))).slidesUrl], ['A talk', 'https://example.org/slides']);
    await put(g(day, 1), { presenterSlackId: 'U2' });
    const v = await read(g(day, 1));
    assert.deepEqual([v.presenterSlackId, v.topic, v.slidesUrl], ['U2', '', '']);
  });

  await check('someone outside the roster is put on by name', async () => {
    await put(g(day, 2), { name: 'A Visitor' });
    const v = await read(g(day, 2));
    assert.deepEqual([v.presenterSlackId, v.legacyName, v.legacyMemberId], ['', 'A Visitor', '']);
    await refused(rota.groupRotaAssign, on('', gmBoss, { slotId: g(day, 2), revision: v.revision, presenterSlackId: 'U3', name: 'A Visitor' }), 'invalid-argument', /not both/);
    await refused(rota.groupRotaAssign, on('', gmBoss, { slotId: g(day, 2), revision: v.revision, name: 'x'.repeat(121) }), 'invalid-argument');
  });

  await check('what can’t be set: a stale slot, someone twice that day, someone who doesn’t present on this rota, a stranger', async () => {
    await refused(rota.groupRotaAssign, on('', gmBoss, { slotId: g(day, 2), revision: 0, presenterSlackId: 'U3' }), 'aborted');
    await assert.rejects(() => put(g(day, 2), { presenterSlackId: 'U2' }), e => e.code === 'failed-precondition' && /already present/.test(e.message));
    await assert.rejects(() => put(g(day, 2), { presenterSlackId: 'ASSOC' }), e => e.code === 'failed-precondition' && /BOLD-internal/.test(e.message));
    // Nor someone who has left this rota, as with an offer; back in it, they can be.
    await rota.groupRotaLeave(on('', mail('U3'), {}));
    await assert.rejects(() => put(g(day, 2), { presenterSlackId: 'U3' }), e => e.code === 'failed-precondition' && /take part/.test(e.message));
    await rota.groupRotaRegister(on('', mail('U3'), {}));
    await assert.rejects(() => put(g(day, 2), { presenterSlackId: 'UNKNOWN' }), e => e.code === 'invalid-argument');
    assert.equal((await read(g(day, 2))).legacyName, 'A Visitor');
  });

  await check('clearing the slot opens it again: a member claims it, as before', async () => {
    await put(g(day, 2), {});
    const v = await read(g(day, 2));
    assert.deepEqual([v.presenterSlackId, v.legacyName, v.changeNote], ['', '', 'Slot opened by an organiser']);
    await rota.groupRotaClaim(on('', mail('U3'), { slotId: g(day, 2) }));
    assert.equal((await read(g(day, 2))).presenterSlackId, 'U3');
  });

  await check('a slot with an offer or a swap pending isn’t set until that’s settled', async () => {
    const offered = await rota.groupRotaOfferShort(on('', gmBoss, { slotId: g(next, 1), recipientSlackId: 'U1' }));
    await assert.rejects(() => put(g(next, 1), { presenterSlackId: 'U2' }), e => e.code === 'aborted');
    await refused(rota.groupRotaDeleteSlot, on('', gmBoss, { slotId: g(next, 1) }), 'failed-precondition', /pending/);
    await rota.groupRotaCancelOffer(on('', gmBoss, { id: offered.id }));
    await put(g(next, 1), { presenterSlackId: 'U2' });
    assert.equal((await read(g(next, 1))).presenterSlackId, 'U2');
  });

  await check('on a meeting already held, whoever is put on it presented; taken off, nobody did', async () => {
    await put(g(held, 1), { presenterSlackId: 'U1' });
    assert.equal((await read(g(held, 1))).outcome, 'presented');
    await put(g(held, 1), {});
    assert.equal((await read(g(held, 1))).outcome, 'unconfirmed');
  });

  await check('an organiser removes a slot of a meeting to come, whoever is on it; not another rota’s, nor one already held', async () => {
    await refused(rota.groupRotaDeleteSlot, on(RG, rgBoss, { slotId: g(next, 1) }), 'failed-precondition');
    await refused(rota.groupRotaDeleteSlot, on('', mail('U1'), { slotId: g(next, 1) }), 'permission-denied');
    await rota.groupRotaDeleteSlot(on('', gmBoss, { slotId: g(next, 1) }));
    assert.equal(await read(g(next, 1)), undefined);
    assert.ok(await read(g(next, 2)), 'the meeting’s other slot stays');
    // Held: the record of who presented stays; an untouched open slot goes at any time, as before.
    await put(g(held, 1), { presenterSlackId: 'U1' });
    await refused(rota.groupRotaDeleteSlot, on('', gmBoss, { slotId: g(held, 1) }), 'failed-precondition');
    await rota.groupRotaDeleteSlot(on('', gmBoss, { slotId: g(held, 2) }));
    assert.equal(await read(g(held, 2)), undefined);
  });

  await check('another rota’s organiser has the same on theirs', async () => {
    await put(r(day), { presenterSlackId: 'U1' }, rgBoss, RG);
    assert.equal((await read(r(day))).presenterSlackId, 'U1');
    // Someone on both rotas the same day: each rota's own.
    assert.equal((await read(g(day, 1))).presenterSlackId, 'U2');
    await rota.groupRotaDeleteSlot(on(RG, rgBoss, { slotId: r(day) }));
    assert.equal(await read(r(day)), undefined);
  });

  await check('who is told: whoever is put on and whoever is taken off, once each; nobody when left out, for the organiser themselves, a name, or a meeting already held', async () => {
    const date = '2099-01-19', told = async fn => { const before = sends.length; await fn(); return sends.slice(before).map(x => [x.emails[0], x.text.split(':')[0].replace(/ on Monday.*/, '')]).sort(); };
    await rota.groupRotaSaveMeeting(on('', gmBoss, { date, seasonId: 'gm-assign-season', slotCount: 2 }));
    assert.deepEqual(await told(() => put(g(date, 1), { presenterSlackId: 'U1' })), [[mail('U1'), 'You present at the group meetings']]);
    // Replaced: one is told they present, the other that they no longer do.
    assert.deepEqual(await told(() => put(g(date, 1), { presenterSlackId: 'U2' })), [[mail('U1'), 'You no longer present at the group meetings'], [mail('U2'), 'You present at the group meetings']]);
    // The same person again: nothing new to say.
    assert.deepEqual(await told(() => put(g(date, 1), { presenterSlackId: 'U2' })), []);
    // Left out by the organiser (the popup's box unticked).
    assert.deepEqual(await told(async () => rota.groupRotaAssign(on('', gmBoss, { slotId: g(date, 1), revision: (await read(g(date, 1))).revision, presenterSlackId: 'U3', tell: false }))), []);
    // Someone outside the roster has no account to tell. U3 never heard they present, so has nothing to hear:
    // it's U2, who last did, who is told.
    assert.deepEqual(await told(() => put(g(date, 1), { name: 'A Visitor' })), [[mail('U2'), 'You no longer present at the group meetings']]);
    // The organiser putting themselves on, and taking themselves off.
    assert.deepEqual(await told(() => put(g(date, 2), { presenterSlackId: 'GMBOSS' })), []);
    assert.deepEqual(await told(() => put(g(date, 2), {})), []);
    // A slot removed: whoever was on it is told, unless left out.
    await put(g(date, 2), { presenterSlackId: 'U1' });
    assert.deepEqual(await told(() => rota.groupRotaDeleteSlot(on('', gmBoss, { slotId: g(date, 2) }))), [[mail('U1'), 'You no longer present at the group meetings']]);
    await put(g(date, 1), { presenterSlackId: 'U2', tell: false });
    assert.deepEqual(await told(() => rota.groupRotaDeleteSlot(on('', gmBoss, { slotId: g(date, 1), tell: false }))), []);
    // A meeting already held is the record of who presented: nobody is told.
    await rota.groupRotaSaveMeeting(on('', gmBoss, { date: '2020-01-13', seasonId: 'gm-assign-season', slotCount: 1 }));
    assert.deepEqual(await told(() => put(g('2020-01-13', 1), { presenterSlackId: 'U1' })), []);
    // A moved meeting is told by the day it's now on.
    await db.collection('eventSeries').doc(gm).update({ meetingMoved: { '2099-01-26': { date: '2099-01-27', time: '11:00', minutes: 60 } } });
    await rota.groupRotaSaveMeeting(on('', gmBoss, { date: '2099-01-26', seasonId: 'gm-assign-season', slotCount: 1 }));
    await put(g('2099-01-26', 1), { presenterSlackId: 'U1' });
    assert.match(sends.at(-1).text, /on Tuesday 27 January/);
  });

  await check('a change made without telling is kept on its meeting, and told later in one go', async () => {
    const date = '2099-02-02', untold = async () => (await db.collection('groupRotaMeetings').doc(gm + '-' + date).get()).data().untold || {};
    const told = async fn => { const before = sends.length; await fn(); return sends.slice(before).map(x => [x.emails[0], x.text.split(':')[0].replace(/ on Monday.*/, '')]).sort(); };
    const quiet = (id, who) => put(id, { ...who, tell: false });
    await rota.groupRotaSaveMeeting(on('', gmBoss, { date, seasonId: 'gm-assign-season', slotCount: 3 }));
    // U1 chose the slot themselves; the organiser quietly replaces them with U2, then U2 with U3.
    await rota.groupRotaClaim(on('', mail('U1'), { slotId: g(date, 1) }));
    await quiet(g(date, 1), { presenterSlackId: 'U2' });
    assert.deepEqual(await untold(), { 1: { on: 'U2', off: 'U1' } });
    await quiet(g(date, 1), { presenterSlackId: 'U3' });
    // U2 never heard they presented, so has nothing to hear now: U1 still thinks they do.
    assert.deepEqual(await untold(), { 1: { on: 'U3', off: 'U1' } });
    // Quietly back to who believed they present: nothing left to tell of that slot.
    await quiet(g(date, 1), { presenterSlackId: 'U1' });
    assert.deepEqual(await untold(), {});
    // Two slots changed quietly, one of them then removed quietly.
    await quiet(g(date, 1), { presenterSlackId: 'U3' });
    await quiet(g(date, 2), { presenterSlackId: 'U2' });
    await rota.groupRotaDeleteSlot(on('', gmBoss, { slotId: g(date, 2), tell: false }));
    assert.deepEqual(await untold(), { 1: { on: 'U3', off: 'U1' } });
    await quiet(g(date, 3), { presenterSlackId: 'U2' });
    // Its organisers see what's untold; nobody else does.
    const seen = async email => (await rota.groupRotaSnapshot(on('', email, {}))).meetings.find(m => m.date === date).untold;
    assert.deepEqual([await seen(gmBoss), await seen(mail('U1'))], [{ 1: { on: 'U3', off: 'U1' }, 3: { on: 'U2', off: '' } }, undefined]);
    // U2 leaves the slot before hearing of it: only the others are told. Only this rota's organiser tells them.
    await rota.groupRotaRecuse(on('', mail('U2'), { slotId: g(date, 3), revision: (await read(g(date, 3))).revision, reason: 'Away' }));
    await refused(rota.groupRotaTellAssigned, on('', mail('U1'), { date }), 'permission-denied');
    await refused(rota.groupRotaTellAssigned, on(RG, rgBoss, { date }), 'not-found');
    assert.deepEqual(await told(() => rota.groupRotaTellAssigned(on('', gmBoss, { date }))), [[mail('U1'), 'You no longer present at the group meetings'], [mail('U3'), 'You present at the group meetings']]);
    assert.deepEqual(await untold(), {});
    assert.deepEqual(await told(() => rota.groupRotaTellAssigned(on('', gmBoss, { date }))), []);
    // A change that is told also tells whoever an earlier quiet one left believing they present.
    await rota.groupRotaSaveMeeting(on('', gmBoss, { date: '2099-02-09', seasonId: 'gm-assign-season', slotCount: 1 }));
    await rota.groupRotaClaim(on('', mail('U1'), { slotId: g('2099-02-09', 1) }));
    await quiet(g('2099-02-09', 1), { presenterSlackId: 'U2' });
    assert.deepEqual(await told(() => put(g('2099-02-09', 1), { presenterSlackId: 'U3' })), [[mail('U1'), 'You no longer present at the group meetings'], [mail('U3'), 'You present at the group meetings']]);
  });

  console.log(failed ? failed + ' failed' : 'rota-assign: all passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
