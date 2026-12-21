// Asking to present, where organisers set the presenters (the reading group: rota-kinds.js `assign`): an open
// slot isn't claimed. Whoever sees the rota asks for it, its organisers are told, and approve (they're on the
// slot and in the pool, the others who asked told) or decline; whoever asked withdraws. The group meetings'
// slots are claimed as before.
// Against the Firestore emulator, Slack mocked: `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-ask.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-rota-ask' });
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
const RG = 'reading-group.html';
const req = (email, data) => ({ email, data });
const refused = async (fn, r, want, message) => assert.rejects(() => fn(r), e => { assert.equal(e.code, want, e.message); if (message) assert.match(e.message, message); return true; });
const taken = () => { const out = sends; sends = []; return out; };
const spoken = date => new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const slot = async id => (await db.collection('groupRotaSlots').doc(id).get()).data();
(async () => {
  const gm = 'gm-ask-test', rg = 'rg-ask-test', boss = 'admin@example.org', second = 'second@example.org';
  const mail = id => id.toLowerCase() + '@example.org';
  for (const [id, page] of [[gm, 'group-meetings.html'], [rg, RG]])
    await db.collection('eventSeries').doc(id).set({ id, kind: 'meeting', meeting: { day: 'MO', time: '16:00', minutes: 60, every: 1 }, eventStart: '2099-01-05', page, title: page, hidden: false, visibleTo: 'internal', organisers: [boss, second] });
  // P1 and P2 are BOLD-internal; P3 an associate, who may ask too.
  for (const [id, category] of [['P1', 'internal'], ['P2', 'internal'], ['P3', 'associate']]) {
    await db.collection('people').doc(id).set({ email: mail(id), slackId: id, name: 'Person ' + id });
    await db.collection('members').doc(mail(id)).set({ category });
  }
  await db.collection('people').doc('UA').set({ email: boss, slackId: 'UA', name: 'The Organiser' });
  await db.collection('members').doc(boss).set({ category: 'internal' });
  await db.collection('people').doc('UB').set({ email: second, slackId: 'UB', name: 'Another Organiser' });
  await db.collection('members').doc(second).set({ category: 'internal' });
  await rota.groupRotaSaveSeason(req(boss, { rota: RG, id: 'rg-ask-live', label: 'Live', publicationState: 'published' }));
  await db.collection('groupMeetingSeasons').doc('gm-ask-live').set({ label: 'Group', publicationState: 'published' });
  const day = '2099-03-02', next = '2099-03-09', s1 = rg + '-' + day + '-slot-1', s2 = rg + '-' + next + '-slot-1';
  for (const date of [day, next]) await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date, seasonId: 'rg-ask-live', slotCount: 1 }));
  const access = async email => (await rota.groupRotaAccess(req(email, { rota: RG }))).pool;
  const link = date => 'https://bold-lab-ai.github.io/bold-os/reading-group.html?date=' + date + '&slot=1';

  // ---------- no claiming on the reading group ----------
  await refused(rota.groupRotaClaim, req(mail('P1'), { rota: RG, slotId: s1 }), 'failed-precondition', /ask to present instead/);
  assert.equal((await slot(s1)).presenterSlackId, '');

  // ---------- asking ----------
  await rota.groupRotaAsk(req(mail('P1'), { rota: RG, action: 'ask', slotId: s1 }));
  let out = taken();
  // The organisers are told, once, together: who, when, and where to answer. The slot stays open.
  assert.deepEqual(out.map(x => [x.key, x.to]), [['rota-organisers', [boss, second].sort().join(',')]]);
  assert.equal(out[0].text, 'Person P1 asks to present at the reading group on ' + spoken(day) + '. <' + link(day) + '|Approve or decline>.');
  assert.equal((await slot(s1)).presenterSlackId, '');
  assert.equal((await slot(s1)).revision, 0, 'asking changes nothing on the slot');
  // Asking again says nothing new.
  assert.equal((await rota.groupRotaAsk(req(mail('P1'), { rota: RG, action: 'ask', slotId: s1 }))).changed, false);
  assert.deepEqual(taken(), []);
  // Whoever asked sees their own request; the organisers see who asks for which; nobody else sees a thing.
  assert.deepEqual((await access(mail('P1'))).asked, [s1]);
  assert.equal('asks' in (await access(mail('P1'))), false);
  assert.deepEqual((await access(mail('P2'))).asked, []);
  assert.deepEqual((await access(boss)).asks.map(x => [x.slotId, x.slackId]), [[s1, 'P1']]);
  assert.equal(JSON.stringify(await access(boss)).includes('@'), false, 'no email addresses');
  // An associate asks too: the organisers decide.
  await rota.groupRotaAsk(req(mail('P3'), { rota: RG, action: 'ask', slotId: s1 }));
  assert.equal(taken().length, 1);
  assert.deepEqual((await access(boss)).asks.map(x => x.slackId), ['P1', 'P3']);

  // ---------- who can't ----------
  await refused(rota.groupRotaAsk, req(mail('P2'), { rota: RG, action: 'approve', slotId: s1, slackId: 'P1' }), 'permission-denied');
  await refused(rota.groupRotaAsk, req(mail('P2'), { rota: RG, action: 'decline', slotId: s1, slackId: 'P1' }), 'permission-denied');
  await refused(rota.groupRotaAsk, req(mail('P2'), { rota: RG, action: 'ask', slotId: 'nothing' }), 'not-found');
  await refused(rota.groupRotaAsk, req(mail('P2'), { rota: RG, action: 'other', slotId: s1 }), 'invalid-argument');
  await refused(rota.groupRotaAsk, req(boss, { rota: RG, action: 'approve', slotId: s1, slackId: 'P2' }), 'failed-precondition', /no longer ask/);
  // Not on the group meetings, whose open slots are claimed as before.
  await rota.groupRotaSaveMeeting(req(boss, { date: day, seasonId: 'gm-ask-live', slotCount: 1 }));
  await refused(rota.groupRotaAsk, req(mail('P1'), { action: 'ask', slotId: day + '-slot-1' }), 'failed-precondition', /claimed/);
  await rota.groupRotaClaim(req(mail('P1'), { slotId: day + '-slot-1' }));
  assert.equal((await slot(day + '-slot-1')).presenterSlackId, 'P1');
  // Not a slot of a draft, a slot with someone on it, or a session already held.
  await rota.groupRotaSaveSeason(req(boss, { rota: RG, id: 'rg-ask-draft', label: 'Draft', publicationState: 'draft' }));
  await db.collection('groupRotaMeetings').doc(rg + '-2099-06-01').set({ series: rg, date: '2099-06-01', seasonId: 'rg-ask-draft', status: 'scheduled', origin: 'site' });
  await db.collection('groupRotaSlots').doc(rg + '-2099-06-01-slot-1').set({ seriesId: rg, meetingId: '2099-06-01', date: '2099-06-01', slotNumber: 1, presenterSlackId: '', legacyName: '', topic: '', outcome: 'unconfirmed', revision: 0 });
  await refused(rota.groupRotaAsk, req(mail('P2'), { rota: RG, action: 'ask', slotId: rg + '-2099-06-01-slot-1' }), 'failed-precondition', /not open/);
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: '2020-03-02', seasonId: 'rg-ask-live', slotCount: 1 }));
  await refused(rota.groupRotaAsk, req(mail('P2'), { rota: RG, action: 'ask', slotId: rg + '-2020-03-02-slot-1' }), 'failed-precondition', /not open/);
  taken();

  // ---------- withdrawing ----------
  await rota.groupRotaAsk(req(mail('P3'), { rota: RG, action: 'withdraw', slotId: s1 }));
  assert.deepEqual(taken(), [], 'withdrawing tells nobody');
  assert.deepEqual((await access(boss)).asks.map(x => x.slackId), ['P1']);
  assert.deepEqual((await access(mail('P3'))).asked, []);
  await rota.groupRotaAsk(req(mail('P3'), { rota: RG, action: 'ask', slotId: s1 }));
  assert.equal(taken().length, 1, 'asking again after withdrawing tells the organisers again');

  // ---------- approving ----------
  // The pool's own changes keep the requests.
  await rota.groupRotaPool(req(mail('P2'), { rota: RG, action: 'nominate' }));
  await rota.groupRotaPool(req(mail('P1'), { rota: RG, action: 'nominate' }));
  assert.equal((await access(boss)).asks.length, 2);
  await rota.groupRotaAsk(req(second, { rota: RG, action: 'approve', slotId: s1, slackId: 'P1' }));
  // They're on the slot, with no paper yet, and in the pool (their nomination with it).
  const approved = await slot(s1);
  assert.deepEqual([approved.presenterSlackId, approved.topic, approved.revision, approved.changeNote], ['P1', '', 1, 'Request to present approved']);
  const pool = await access(boss);
  assert.deepEqual([pool.members, pool.nominations, pool.asks], [['P1'], ['P2'], []]);
  // They are told they present; the other who asked, that someone else does.
  out = taken();
  assert.deepEqual(out.map(x => [x.key, x.to]).sort(), [['rota-published', mail('P1')], ['rota-published', mail('P3')]]);
  assert.equal(out.find(x => x.to === mail('P1')).text, 'You present at the reading group on ' + spoken(day) + ': the organisers approved your request. <' + link(day) + '|See the rota>, where you add your paper.');
  assert.equal(out.find(x => x.to === mail('P3')).text, 'Someone else presents at the reading group on ' + spoken(day) + ', the date you asked for. <' + link(day) + '|See the rota>, where you can ask for another.');
  // Nobody asks for a slot with someone on it, or to present twice at one session.
  await refused(rota.groupRotaAsk, req(mail('P3'), { rota: RG, action: 'ask', slotId: s1 }), 'failed-precondition', /not open/);

  // ---------- declining ----------
  await rota.groupRotaAsk(req(mail('P3'), { rota: RG, action: 'ask', slotId: s2 }));
  taken();
  await rota.groupRotaAsk(req(boss, { rota: RG, action: 'decline', slotId: s2, slackId: 'P3' }));
  out = taken();
  assert.deepEqual(out.map(x => [x.key, x.to]), [['rota-published', mail('P3')]]);
  assert.equal(out[0].text, 'The organisers of the reading group didn’t take up your request to present on ' + spoken(next) + '. <' + link(next) + '|See the rota>.');
  assert.equal((await slot(s2)).presenterSlackId, '');
  assert.deepEqual((await access(boss)).asks, []);
  assert.equal((await rota.groupRotaAsk(req(boss, { rota: RG, action: 'decline', slotId: s2, slackId: 'P3' }))).changed, false);
  assert.deepEqual(taken(), []);

  // ---------- a request goes when its slot changes ----------
  await rota.groupRotaAsk(req(mail('P2'), { rota: RG, action: 'ask', slotId: s2 }));
  taken();
  // The organiser puts someone else on it, who later declines: the slot is open again, the old request isn't back.
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: s2, revision: 0, presenterSlackId: 'P3' }));
  assert.deepEqual((await access(boss)).asks, []);
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId: s2, revision: 1, presenterSlackId: '' }));
  assert.deepEqual((await access(boss)).asks, []);
  assert.deepEqual((await access(mail('P2'))).asked, []);
  await refused(rota.groupRotaAsk, req(boss, { rota: RG, action: 'approve', slotId: s2, slackId: 'P2' }), 'failed-precondition', /no longer ask/);
  // (P3 was told they present, then that they no longer do: tests/rota-assign.emulator.cjs.)
  assert.deepEqual(taken().map(x => [x.key, x.to]), [['rota-assigned', mail('P3')], ['rota-assigned', mail('P3')]]);
  // An organiser asking tells the other organiser only.
  await rota.groupRotaAsk(req(boss, { rota: RG, action: 'ask', slotId: s2 }));
  assert.deepEqual(taken().map(x => [x.key, x.to]), [['rota-organisers', second]]);

  console.log('Rota ask emulator test passed: asking, withdrawing, approving and declining on the reading group; claiming as before on the group meetings.');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
