// A rota's two switches (rota-kinds.js) are separate: `pool` (its own presenter pool, which its organisers draw a
// rota from) and `ask` (an open slot is asked for, not claimed). The reading group has both and the group meetings
// neither; here a rota is given one without the other, by changing the reading group's row for the test.
// Against the Firestore emulator, Slack mocked: `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-switches.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
const Rotas = require('../functions/rota-kinds');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-rota-switches' });
const db = admin.firestore();
let sends = [];
const rota = require('../functions/group-rota')({
  db, admin, HttpsError, onCall: (opts, fn) => fn || opts, onSchedule: (opts, fn) => fn,
  signedInEmail: r => r.email, requireAccess: async () => {}, seesEvent: async () => true, rolesEmails: async () => [],
  groupFor: async email => (await db.collection('members').doc(email).get()).data()?.category || 'pan',
  isFullWrite: async () => false, viewingAs: () => '',
  pilotSlack: async (token, key, label, message) => { sends.push({ key, to: message.emails.slice().sort().join(','), text: message.text }); return { pilot: true }; },
  botToken: { value: () => 'mock-token' }, logger: { error: () => {}, warn: () => {} }
});
const RG = 'reading-group.html', row = Rotas.rotaOf(RG);
const req = (email, data) => ({ email, data: { rota: RG, ...data } });
const refused = async (fn, r, want, message) => assert.rejects(() => fn(r), e => { assert.equal(e.code, want, e.message); if (message) assert.match(e.message, message); return true; });
const taken = () => { const out = sends; sends = []; return out; };
const slot = async id => (await db.collection('groupRotaSlots').doc(id).get()).data();
(async () => {
  assert.deepEqual([row.pool, row.ask], [true, true]);
  const rg = 'rg-switches-test', boss = 'admin@example.org', mail = id => id.toLowerCase() + '@example.org';
  await db.collection('eventSeries').doc(rg).set({ id: rg, kind: 'meeting', meeting: { day: 'MO', time: '16:00', minutes: 60, every: 1 }, eventStart: '2099-01-05', page: RG, title: RG, hidden: false, visibleTo: 'internal', organisers: [boss] });
  // P1 and P2 are BOLD-internal; P3 an associate.
  for (const [id, category] of [['P1', 'internal'], ['P2', 'internal'], ['P3', 'associate']]) {
    await db.collection('people').doc(id).set({ email: mail(id), slackId: id, name: 'Person ' + id });
    await db.collection('members').doc(mail(id)).set({ category });
  }
  await db.collection('people').doc('UA').set({ email: boss, slackId: 'UA', name: 'The Organiser' });
  await db.collection('members').doc(boss).set({ category: 'internal' });
  await rota.groupRotaSaveSeason(req(boss, { id: 'rg-switches-live', label: 'Live', publicationState: 'published' }));
  const days = ['2099-03-02', '2099-03-09', '2099-03-16'], id = date => rg + '-' + date + '-slot-1';
  for (const date of days) await rota.groupRotaSaveMeeting(req(boss, { date, seasonId: 'rg-switches-live', slotCount: 1 }));

  // ---------- its own pool, and open slots claimed ----------
  row.ask = false;
  await refused(rota.groupRotaAsk, req(mail('P1'), { action: 'ask', slotId: id(days[0]) }), 'failed-precondition', /is claimed, not asked for/);
  // Whoever is in the pool claims, whatever their group; nobody else.
  await refused(rota.groupRotaClaim, req(mail('P1'), { slotId: id(days[0]) }), 'permission-denied', /Only presenters in the pool/);
  await rota.groupRotaPool(req(boss, { action: 'add', slackIds: ['P3'] }));
  await rota.groupRotaClaim(req(mail('P3'), { slotId: id(days[0]) }));
  assert.equal((await slot(id(days[0]))).presenterSlackId, 'P3');
  assert.equal((await rota.groupRotaAccess(req(mail('P3'), {}))).reason, '', 'a pool’s presenter needs no registration');
  // Its organisers still arrange it: they draw a draft from the pool, and hear when someone declines.
  const drawn = await rota.groupRotaDraft(req(boss, { action: 'draw', label: 'Drawn', start: '2099-06-01', spare: 0 }));
  await rota.groupRotaDraft(req(boss, { action: 'discard', seasonId: drawn.id }));
  taken();
  await rota.groupRotaRecuse(req(mail('P3'), { slotId: id(days[0]), revision: (await slot(id(days[0]))).revision, reason: 'Away' }));
  assert.deepEqual(taken().map(x => [x.key, x.to]), [['rota-organisers', boss]]);
  assert.equal((await rota.groupRotaAccess(req(boss, {}))).declines.length, 1);

  // ---------- open slots asked for, and no pool of its own ----------
  row.ask = true; row.pool = false;
  await refused(rota.groupRotaClaim, req(mail('P1'), { slotId: id(days[1]) }), 'failed-precondition', /ask to present instead/);
  await refused(rota.groupRotaPool, req(boss, { action: 'add', slackIds: ['P1'] }), 'failed-precondition', /no pool to manage/);
  await refused(rota.groupRotaDraft, req(boss, { action: 'draw', label: 'No', start: '2099-06-01', spare: 0 }), 'failed-precondition');
  await refused(rota.groupRotaShift, req(boss, { date: days[1] }), 'failed-precondition');
  // Only whoever may present there asks: BOLD-internal and above, as on the group meetings.
  await refused(rota.groupRotaAsk, req(mail('P3'), { action: 'ask', slotId: id(days[1]) }), 'permission-denied');
  await rota.groupRotaAsk(req(mail('P1'), { action: 'ask', slotId: id(days[1]) }));
  assert.deepEqual((await rota.groupRotaAccess(req(boss, {}))).pool.asks.map(x => [x.slotId, x.slackId]), [[id(days[1]), 'P1']]);
  await rota.groupRotaAsk(req(boss, { action: 'approve', slotId: id(days[1]), slackId: 'P1' }));
  assert.equal((await slot(id(days[1]))).presenterSlackId, 'P1');
  // Approved onto the slot, and into no pool: P3, added before, is all it holds.
  assert.deepEqual(Object.keys((await db.collection('groupRotaPools').doc(rg).get()).data().members), ['P3']);
  // Its organisers choose among whoever may present, not the whole roster.
  await refused(rota.groupRotaAssign, req(boss, { slotId: id(days[2]), revision: 0, presenterSlackId: 'P3' }), 'failed-precondition');
  await rota.groupRotaAssign(req(boss, { slotId: id(days[2]), revision: 0, presenterSlackId: 'P2' }));

  row.pool = true;
  console.log('Rota switches emulator test passed: a rota can have its own pool without asking, and asking without a pool.');
})().catch(e => { console.error(e); process.exit(1); });
