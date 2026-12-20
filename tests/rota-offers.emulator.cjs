// A slot offered to someone is answered on BOLD.OS as well as in Slack: on the rota and from To do, by whoever
// it's for, whatever became of the Slack message. Against the Firestore emulator, as tests/rota-assign.emulator.cjs:
// `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-offers.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-rota-offers-' + Date.now() });
const db = admin.firestore();
const sends = [];
// What Slack does with the next message: delivered, kept to the pilot's testers, nothing sent (turned off), refused.
let slack = () => ({ pilot: false });
const rota = require('../functions/group-rota')({
  db, admin, HttpsError, onCall: (opts, fn) => fn || opts, onSchedule: (opts, fn) => fn,
  signedInEmail: r => r.email, requireAccess: async () => {}, seesEvent: async () => true, rolesEmails: async () => [],
  groupFor: async email => (await db.collection('members').doc(email).get()).data()?.category || 'pan',
  isFullWrite: async () => false, viewingAs: () => '',
  pilotSlack: async (_token, key, _label, message) => { sends.push({ key, ...message }); return slack(); },
  numberTag: async path => '#' + (path.length % 97) + ' ',
  botToken: { value: () => 'mock-token' }, logger: { error: () => {}, warn: () => {} }
});
const RG = 'reading-group.html', gm = 'gm-offers-test', rg = 'rg-offers-test';
const mail = id => id.toLowerCase() + '@example.org', gmBoss = mail('GMBOSS'), rgBoss = mail('RGBOSS');
const on = (page, email, data) => ({ email, data: { ...(page ? { rota: page } : {}), ...data } });
const refused = async (fn, r, want, message) => assert.rejects(() => fn(r), e => { assert.equal(e.code, want, e.message); if (message) assert.match(e.message, message); return true; });
const read = async id => (await db.collection('groupRotaSlots').doc(id).get()).data();
const offerOf = async id => (await db.collection('groupRotaOffers').doc(id).get()).data();
const g = (date, n) => date + '-slot-' + n;
const offer = async (date, n, to) => (await rota.groupRotaOfferShort(on('', gmBoss, { slotId: g(date, n), recipientSlackId: to }))).id;
const offersSeen = async email => (await rota.groupRotaAccess(on('', email, {}))).offers;
const person = (email, name) => ({ email, name: name || email });
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('ok    ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e.message).split('\n')[0]); } };

(async () => {
  for (const [id, page, boss] of [[gm, 'group-meetings.html', gmBoss], [rg, RG, rgBoss]])
    await db.collection('eventSeries').doc(id).set({ id, kind: 'meeting', meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1 }, page, title: page, hidden: false, visibleTo: 'internal', organisers: [boss] });
  for (const id of ['U1', 'U2', 'U3', 'GMBOSS', 'RGBOSS']) {
    await db.collection('people').doc(id).set({ email: mail(id), slackId: id, name: 'Person ' + id });
    await db.collection('members').doc(mail(id)).set({ category: 'internal' });
  }
  const day = '2099-01-05', next = '2099-01-12';
  await db.collection('groupMeetingSeasons').doc('gm-offers-season').set({ label: 'Group', publicationState: 'published' });
  await rota.groupRotaSaveSeason(on(RG, rgBoss, { id: 'rg-offers-season', label: 'Reading', publicationState: 'published' }));
  for (const date of [day, next]) await rota.groupRotaSaveMeeting(on('', gmBoss, { date, seasonId: 'gm-offers-season', slotCount: 3 }));
  await rota.groupRotaSaveMeeting(on(RG, rgBoss, { date: day, seasonId: 'rg-offers-season', slotCount: 1 }));

  await check('the offer’s message is numbered and leads to the offer on the rota, by the day it’s on', async () => {
    await db.collection('eventSeries').doc(gm).update({ meetingMoved: { [next]: { date: '2099-01-13', time: '11:00', minutes: 60 } } });
    const id = await offer(next, 3, 'U3'), sent = sends.at(-1);
    assert.equal(sent.key, 'rota-offers');
    assert.match(sent.text, /^#\d+ A group meeting presentation slot on Tuesday 13 January is offered to you\. <https:\/\/bold-lab-ai\.github\.io\/bold-os\/group-meetings\.html\?date=2099-01-12&slot=3\|Accept or decline it on the rota>\.$/);
    assert.deepEqual(sent.emails, [mail('U3')]);
    // To their Inbox even while in pilot, and Slack only as they chose.
    assert.deepEqual([sent.suppressPilotInbox, sent.respectOptOut, sent.actionsRequired], [undefined, true, true]);
    assert.deepEqual(sent.blocks[1].elements.map(b => [b.action_id, b.value]), [['rota_offer_accept', id], ['rota_offer_decline', id]]);
    await rota.groupRotaCancelOffer(on('', gmBoss, { id }));
    await db.collection('eventSeries').doc(gm).update({ meetingMoved: {} });
  });

  await check('whoever it’s for sees it with the rota, and its organisers whom it awaits; nobody else', async () => {
    const id = await offer(day, 1, 'U1');
    const mine = await offersSeen(mail('U1'));
    assert.deepEqual(mine.map(o => [o.id, o.slotId, o.mine, o.recipientSlackId, o.notificationState]), [[id, g(day, 1), true, undefined, undefined]]);
    assert.deepEqual((await offersSeen(gmBoss)).map(o => [o.id, o.mine, o.recipientSlackId, o.notificationState]), [[id, false, 'U1', 'sent']]);
    assert.deepEqual(await offersSeen(mail('U2')), []);
    // Another rota's page lists none of it, to its organiser or to whoever it's for.
    assert.deepEqual((await rota.groupRotaAccess(on(RG, rgBoss, {}))).offers, []);
    assert.deepEqual((await rota.groupRotaAccess(on(RG, mail('U1'), {}))).offers, []);
  });

  await check('accepted on the rota: the slot is theirs, and the Slack buttons then say so', async () => {
    const id = (await offersSeen(mail('U1')))[0].id;
    await refused(rota.groupRotaAnswerOffer, on('', mail('U1'), { id, decision: 'maybe' }), 'invalid-argument');
    // Only whoever it's for, not even the organiser who offered it; and on its own rota.
    await refused(rota.groupRotaAnswerOffer, on('', mail('U2'), { id, decision: 'accept' }), 'permission-denied');
    await refused(rota.groupRotaAnswerOffer, on('', gmBoss, { id, decision: 'accept' }), 'permission-denied');
    await refused(rota.groupRotaAnswerOffer, on(RG, mail('U1'), { id, decision: 'accept' }), 'not-found');
    assert.deepEqual(await rota.groupRotaAnswerOffer(on('', mail('U1'), { id, decision: 'accept' })), { status: 'accepted' });
    const v = await read(g(day, 1));
    assert.deepEqual([v.presenterSlackId, v.pendingActionId, v.revision, v.changeNote], ['U1', '', 1, 'Open slot accepted']);
    assert.deepEqual(await offersSeen(mail('U1')), []);
    assert.deepEqual(await offersSeen(gmBoss), []);
    // Answered once: again on the rota is refused with what happened; the Slack button changes nothing.
    await refused(rota.groupRotaAnswerOffer, on('', mail('U1'), { id, decision: 'decline' }), 'failed-precondition', /You accepted the slot/);
    assert.equal(await rota.slackAction({ user: { id: 'U1' }, actions: [{ action_id: 'rota_offer_decline', value: id }] }), true);
    assert.deepEqual([(await offerOf(id)).status, (await read(g(day, 1))).presenterSlackId], ['accepted', 'U1']);
  });

  await check('declined on the rota: the slot is open again', async () => {
    const id = await offer(day, 2, 'U2');
    assert.equal((await read(g(day, 2))).pendingActionId, id);
    assert.deepEqual(await rota.groupRotaAnswerOffer(on('', mail('U2'), { id, decision: 'decline' })), { status: 'declined' });
    const v = await read(g(day, 2));
    assert.deepEqual([v.presenterSlackId, v.pendingActionId, v.revision, (await offerOf(id)).status], ['', '', 0, 'declined']);
    await rota.groupRotaClaim(on('', mail('U3'), { slotId: g(day, 2) }));
  });

  await check('answered in Slack: no longer waiting on the rota', async () => {
    const id = await offer(day, 3, 'U2');
    await rota.slackAction({ user: { id: 'U2' }, actions: [{ action_id: 'rota_offer_accept', value: id }] });
    assert.equal((await read(g(day, 3))).presenterSlackId, 'U2');
    assert.deepEqual(await offersSeen(mail('U2')), []);
    // Accepting again on the rota (a page open since before) changes nothing.
    assert.deepEqual(await rota.groupRotaAnswerOffer(on('', mail('U2'), { id, decision: 'accept' })), { status: 'accepted' });
    assert.equal((await read(g(day, 3))).revision, 1);
  });

  await check('whatever became of the Slack message, its organisers see it and the offer is answered on the rota', async () => {
    const states = [[() => ({ pilot: true }), 'pilot'], [() => ({ pilot: false, pinged: true }), 'site'], [() => { throw Object.assign(Error('channel_not_found'), { definite: true }); }, 'failed'], [() => { throw Error('socket hang up'); }, 'uncertain']];
    for (const [does, state] of states) {
      slack = does;
      const id = await offer(next, 1, 'U1');
      assert.deepEqual((await offersSeen(gmBoss)).map(o => [o.id, o.notificationState]), [[id, state]]);
      assert.deepEqual((await offersSeen(mail('U1'))).map(o => o.id), [id]);
      await rota.groupRotaAnswerOffer(on('', mail('U1'), { id, decision: 'decline' }));
    }
    slack = () => { throw Object.assign(Error('channel_not_found'), { definite: true }); };
    const id = await offer(next, 1, 'U1');
    await rota.groupRotaAnswerOffer(on('', mail('U1'), { id, decision: 'accept' }));
    assert.equal((await read(g(next, 1))).presenterSlackId, 'U1');
    slack = () => ({ pilot: false });
  });

  await check('an offer the rota has moved on from can’t be accepted', async () => {
    const id = await offer(next, 2, 'U2');
    // They take another slot of that meeting meanwhile.
    await rota.groupRotaClaim(on('', mail('U2'), { slotId: g(next, 3) }));
    await refused(rota.groupRotaAnswerOffer, on('', mail('U2'), { id, decision: 'accept' }), 'failed-precondition', /The rota changed since this was sent/);
    assert.deepEqual([(await read(g(next, 2))).presenterSlackId, (await read(g(next, 2))).pendingActionId, (await offerOf(id)).status], ['', '', 'invalidated']);
    // Withdrawn by the organiser, then answered.
    const other = await offer(next, 2, 'U3');
    await rota.groupRotaCancelOffer(on('', gmBoss, { id: other }));
    await refused(rota.groupRotaAnswerOffer, on('', mail('U3'), { id: other, decision: 'accept' }), 'failed-precondition', /This was withdrawn/);
  });

  await check('To do: the offer waits on whoever it’s for, and whoever offered it sees it waiting; gone once answered', async () => {
    await db.collection('eventSeries').doc(gm).update({ meetingMoved: { [next]: { date: '2099-01-13', time: '11:00', minutes: 60 } } });
    const id = await offer(next, 2, 'U3');
    const mine = await rota.offerWork(mail('U3'), person);
    assert.deepEqual(mine, [{ kind: 'rota-offer', ref: 'groupRotaOffers/' + id, title: 'Present at the group meetings on Tuesday 13 January, slot 2?', url: 'https://bold-lab-ai.github.io/bold-os/group-meetings.html?date=2099-01-12&slot=2',
      by: { email: gmBoss, name: gmBoss }, on: [{ email: mail('U3'), name: 'Person U3' }], state: 'pending', column: 'review', since: mine[0].since }]);
    assert.deepEqual((await rota.offerWork(gmBoss, person)).map(x => x.ref), ['groupRotaOffers/' + id]);
    assert.deepEqual(await rota.offerWork(mail('U1'), person), []);
    await rota.groupRotaAnswerOffer(on('', mail('U3'), { id, decision: 'decline' }));
    assert.deepEqual([await rota.offerWork(mail('U3'), person), await rota.offerWork(gmBoss, person)], [[], []]);
    // One past its time is no longer asked of anyone, before the half-hourly sweep closes it.
    const late = await offer(next, 2, 'U3');
    await db.collection('groupRotaOffers').doc(late).update({ expiresAt: Date.now() - 1000 });
    assert.deepEqual(await rota.offerWork(mail('U3'), person), []);
  });

  console.log(failed ? failed + ' failed' : 'rota-offers: all passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
