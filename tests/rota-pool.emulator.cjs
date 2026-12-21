// The reading group's presenter pool and pushing presenters back a week (rota-kinds.js `assign`): organisers add
// people one by one or by role, and remove them; anyone else nominates themselves, which organisers accept or
// dismiss. Neither on the group meetings' rota. Against the Firestore emulator, as tests/rota-organiser.emulator.cjs:
// `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-pool.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-rota-pool' });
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
(async () => {
  const gm = 'gm-pool-test', rg = 'rg-pool-test', boss = 'admin@example.org';
  const mail = id => id.toLowerCase() + '@example.org';
  for (const [id, page] of [[gm, 'group-meetings.html'], [rg, RG]])
    await db.collection('eventSeries').doc(id).set({ id, kind: 'meeting', meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1 }, eventStart: '2099-01-05', page, title: page, hidden: false, visibleTo: 'internal', organisers: [boss] });
  // P1, P2: BOLD-internal PhD students. P3: a PhD student who is PAN-BOLD. M1: a Master student. X1: no member record.
  for (const [id, category, role] of [['P1', 'internal', 'PhD student'], ['P2', 'staff', 'PhD student'], ['P3', 'pan', 'PhD student'], ['M1', 'internal', 'Master student'], ['X1', null, null]]) {
    await db.collection('people').doc(id).set({ email: mail(id), slackId: id, name: id });
    if (category) await db.collection('members').doc(mail(id)).set({ category, role });
  }
  await db.collection('people').doc('UA').set({ email: boss, slackId: 'UA', name: 'UA' });
  await db.collection('members').doc(boss).set({ category: 'internal', role: 'Postdoc' });
  const pool = (email, data) => rota.groupRotaPool(req(email, { rota: RG, ...data }));
  const stored = async () => { const d = (await db.collection('groupRotaPools').doc(rg).get()).data() || {}; return { members: Object.keys(d.members || {}).sort(), nominations: Object.keys(d.nominations || {}).sort() }; };
  const seen = async email => (await rota.groupRotaAccess(req(email, { rota: RG }))).pool;

  // ---------- the pool ----------
  // The group meetings have none; only organisers add and remove.
  await refused(rota.groupRotaPool, req(boss, { action: 'add', slackId: 'P1' }), 'failed-precondition', /no pool to manage/);
  assert.equal('pool' in (await rota.groupRotaAccess(req(boss, {}))), false);
  for (const action of ['add', 'addRole', 'remove', 'accept', 'dismiss'])
    await refused(rota.groupRotaPool, req(mail('P1'), { rota: RG, action, slackId: 'P1', role: 'PhD student' }), 'permission-denied');
  await refused(rota.groupRotaPool, req(boss, { rota: RG, action: 'empty' }), 'invalid-argument');
  await refused(rota.groupRotaPool, req(boss, { rota: RG, action: 'add', slackId: 'NOBODY' }), 'invalid-argument', /roster/);
  await refused(rota.groupRotaPool, req(boss, { rota: RG, action: 'addRole' }), 'invalid-argument');
  // Everyone BOLD-internal and above with a role: not the PAN-BOLD PhD student, not another role.
  assert.deepEqual(await pool(boss, { action: 'addRole', role: 'PhD student' }), { ok: true, changed: 2 });
  assert.deepEqual((await stored()).members, ['P1', 'P2']);
  assert.equal((await pool(boss, { action: 'addRole', role: 'PhD student' })).changed, 0); // again adds nobody
  // Anyone in the roster, one by one or several: whatever their group.
  await pool(boss, { action: 'add', slackId: 'P3' });
  assert.equal((await pool(boss, { action: 'add', slackIds: ['M1', 'P1'] })).changed, 1);
  assert.deepEqual((await stored()).members, ['M1', 'P1', 'P2', 'P3']);
  await pool(boss, { action: 'remove', slackId: 'M1' });
  await pool(boss, { action: 'remove', slackId: 'P3' });
  assert.deepEqual((await stored()).members, ['P1', 'P2']);

  // ---------- nominating oneself ----------
  // Someone in the pool has nothing to nominate; anyone else who sees the rota does, once.
  await refused(rota.groupRotaPool, req(mail('P1'), { rota: RG, action: 'nominate' }), 'failed-precondition', /already in the presenter pool/);
  await pool(mail('M1'), { action: 'nominate' });
  await pool(mail('M1'), { action: 'nominate' });
  await pool(mail('P3'), { action: 'nominate' });
  await pool(mail('X1'), { action: 'nominate' });
  assert.deepEqual(await stored(), { members: ['P1', 'P2'], nominations: ['M1', 'P3', 'X1'] });
  // Each sees their own standing only; organisers see the pool, the backlog (oldest first) and the roles to add by.
  // Everyone who sees the rota sees who is in the pool, by name; never who else put themselves forward.
  assert.deepEqual(await seen(mail('P1')), { member: true, nominated: false, asked: [], members: ['P1', 'P2'] });
  assert.deepEqual(await seen(mail('M1')), { member: false, nominated: true, asked: [], members: ['P1', 'P2'] });
  const viewer = await rota.groupRotaAccess(req(mail('M1'), { rota: RG }));
  assert.equal('nominations' in viewer.pool, false);
  for (const id of ['P1', 'P2']) assert.ok(viewer.people.some(p => p.slackId === id && p.name), 'the name of ' + id);
  assert.equal(JSON.stringify(viewer).includes('@'), false, 'no email addresses');
  const organiser = await seen(boss);
  assert.deepEqual([organiser.member, organiser.nominated, organiser.members, organiser.nominations, organiser.roles], [false, false, ['P1', 'P2'], ['M1', 'P3', 'X1'], ['Master student', 'PhD student', 'Postdoc']]);
  // Withdrawn, accepted, dismissed.
  await pool(mail('X1'), { action: 'withdraw' });
  await pool(boss, { action: 'accept', slackId: 'M1' });
  await refused(rota.groupRotaPool, req(boss, { rota: RG, action: 'accept', slackId: 'X1' }), 'failed-precondition', /no longer/);
  await pool(boss, { action: 'dismiss', slackId: 'P3' });
  assert.deepEqual(await stored(), { members: ['M1', 'P1', 'P2'], nominations: [] });
  // Adding someone who nominated themselves clears the nomination; leaving is one's own.
  await pool(mail('P3'), { action: 'nominate' });
  await pool(boss, { action: 'add', slackId: 'P3' });
  await pool(mail('M1'), { action: 'leave' });
  assert.deepEqual(await stored(), { members: ['P1', 'P2', 'P3'], nominations: [] });
  // Being in the pool puts nobody on a slot.
  assert.equal((await db.collection('groupRotaSlots').where('seriesId', '==', rg).get()).size, 0);

  // ---------- pushing presenters back a week ----------
  await rota.groupRotaSaveSeason(req(boss, { rota: RG, id: 'rg-pool-season', label: 'Reading season', publicationState: 'published' }));
  await db.collection('groupMeetingSeasons').doc('gm-pool-season').set({ label: 'Group season', publicationState: 'published' });
  const days = ['2099-03-02', '2099-03-09', '2099-03-16', '2099-03-23', '2099-03-30'], id = d => rg + '-' + d + '-slot-1';
  for (const d of days) await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: d, seasonId: 'rg-pool-season', slotCount: 1 }));
  const put = async (d, who) => rota.groupRotaAssign(req(boss, { rota: RG, slotId: id(d), revision: (await slot(id(d))).revision, ...who }));
  const order = async () => Promise.all(days.map(async d => { const v = await slot(id(d)); return v.presenterSlackId || v.legacyName || '-'; }));
  await put(days[0], { presenterSlackId: 'P1' }); await put(days[1], { presenterSlackId: 'P2' }); await put(days[2], { name: 'A Guest' });
  await rota.groupRotaEdit(req(mail('P2'), { rota: RG, slotId: id(days[1]), revision: 1, topic: 'P2’s paper', paperUrl: 'https://example.org/p2', why: 'Why' }));
  assert.deepEqual(await order(), ['P1', 'P2', 'A Guest', '-', '-']);
  // Only organisers, only the reading group, only a meeting to come that someone presents at.
  await refused(rota.groupRotaShift, req(mail('P1'), { rota: RG, date: days[0] }), 'permission-denied');
  await rota.groupRotaSaveMeeting(req(boss, { date: days[0], seasonId: 'gm-pool-season', slotCount: 1 }));
  await refused(rota.groupRotaShift, req(boss, { date: days[0] }), 'failed-precondition', /claim their own slots/);
  await refused(rota.groupRotaShift, req(boss, { rota: RG, date: '2099-04-06' }), 'not-found');
  await refused(rota.groupRotaShift, req(boss, { rota: RG, date: '2020-03-02' }), 'failed-precondition', /to come/);
  await refused(rota.groupRotaShift, req(boss, { rota: RG, date: days[3] }), 'failed-precondition', /Nobody presents/);
  // From the second meeting: it opens, and each after it moves a week, into the first free one. The first stays.
  assert.deepEqual(await rota.groupRotaShift(req(boss, { rota: RG, date: days[1] })), { ok: true, moved: 2 });
  assert.deepEqual(await order(), ['P1', '-', 'P2', 'A Guest', '-']);
  let v = await slot(id(days[2]));
  assert.deepEqual([v.topic, v.paperUrl, v.why, v.outcome, v.changeNote], ['P2’s paper', 'https://example.org/p2', 'Why', 'unconfirmed', 'Presenters pushed back a week']);
  v = await slot(id(days[1]));
  assert.deepEqual([v.topic, v.paperUrl, v.why], ['', '', '']);
  // A gap takes up the push: from the first, only it moves, into the open second.
  await rota.groupRotaShift(req(boss, { rota: RG, date: days[0] }));
  assert.deepEqual(await order(), ['-', 'P1', 'P2', 'A Guest', '-']);
  // The skipped meeting's own presenter moves on from it.
  await db.collection('groupRotaMeetings').doc(rg + '-' + days[2]).update({ status: 'skipped' });
  await rota.groupRotaShift(req(boss, { rota: RG, date: days[2] }));
  assert.deepEqual(await order(), ['-', 'P1', '-', 'P2', 'A Guest']);
  // With no meeting free after the last, there is nowhere to push to: refused, and nothing changes.
  await refused(rota.groupRotaShift, req(boss, { rota: RG, date: days[1] }), 'failed-precondition', /Add a meeting with open slots after the last one/);
  assert.deepEqual(await order(), ['-', 'P1', '-', 'P2', 'A Guest']);
  // Once there is one, everyone moves, passing over the skipped meeting, which stays empty.
  days.push('2099-04-06');
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: days[5], seasonId: 'rg-pool-season', slotCount: 1 }));
  assert.equal((await rota.groupRotaShift(req(boss, { rota: RG, date: days[1] }))).moved, 3);
  assert.deepEqual(await order(), ['-', '-', '-', 'P1', 'P2', 'A Guest']);
  // A swap waiting on an answer stops it; so does a next meeting without that slot.
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: '2099-04-13', seasonId: 'rg-pool-season', slotCount: 1 }));
  await db.collection('groupRotaSlots').doc(id(days[4])).update({ pendingActionId: 'a-swap' });
  await refused(rota.groupRotaShift, req(boss, { rota: RG, date: days[3] }), 'failed-precondition', /pending/);
  await db.collection('groupRotaSlots').doc(id(days[4])).update({ pendingActionId: '' });
  // (That meeting's presenter is in its slot 2 now; the next meeting has only a slot 1.)
  await db.collection('groupRotaSlots').doc(id(days[4])).update({ slotNumber: 2 });
  await refused(rota.groupRotaShift, req(boss, { rota: RG, date: days[3] }), 'failed-precondition', /The meeting on 2099-04-06 has no slot 2/);
  assert.deepEqual(await order(), ['-', '-', '-', 'P1', 'P2', 'A Guest']);

  // (Whoever an organiser put on a slot was told of that: tests/rota-assign.emulator.cjs.)
  assert.equal(sends.filter(x => x[1] !== 'rota-assigned').length, 0, 'the pool and pushing back message nobody');
  console.log('Rota pool emulator test passed: the reading group’s pool, self-nominations and pushing presenters back a week.');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
