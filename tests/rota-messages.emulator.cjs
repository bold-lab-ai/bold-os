// What the reading group's rota sends (rota-kinds.js `assign`, `paper`), each through its own pilot feature:
// organisers told when a presenter declines (with the reason, which they also read on the page); presenters
// told their date when a rota is published; on the Monday of the week before, asked for their paper;
// reminded on the Wednesday and the Friday while it's missing, the organisers told on the Friday. Each once. The group meetings' rota sends none of these.
// Against the Firestore emulator, Slack mocked: `firebase emulators:exec --only firestore --project demo-test 'node tests/rota-messages.emulator.cjs'`.
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-rota-messages' });
const db = admin.firestore();
let sends = [], failing = new Set();
const rota = require('../functions/group-rota')({
  db, admin, HttpsError, onCall: (opts, fn) => fn || opts, onSchedule: (opts, fn) => fn,
  signedInEmail: r => r.email, requireAccess: async () => {}, seesEvent: async () => true, rolesEmails: async () => [],
  groupFor: async email => (await db.collection('members').doc(email).get()).data()?.category || 'pan',
  isFullWrite: async () => false, viewingAs: () => '',
  pilotSlack: async (token, key, label, message) => { assert.equal(token, 'mock-token'); const to = message.emails.slice().sort().join(',');
    if (failing.has(to)) throw new Error('Slack is down');
    sends.push({ key, label, to, text: message.text, ...(message.noticeId ? { noticeId: message.noticeId } : {}) }); return { pilot: true }; },
  botToken: { value: () => 'mock-token' }, logger: { error: () => {}, warn: () => {} }
});
const RG = 'reading-group.html';
const req = (email, data) => ({ email, data });
const refused = async (fn, r, want, message) => assert.rejects(() => fn(r), e => { assert.equal(e.code, want, e.message); if (message) assert.match(e.message, message); return true; });
const taken = () => { const out = sends; sends = []; return out; };
const spoken = date => new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
(async () => {
  const gm = 'gm-messages-test', rg = 'rg-messages-test', boss = 'admin@example.org', second = 'second@example.org';
  const mail = id => id.toLowerCase() + '@example.org';
  for (const [id, page] of [[gm, 'group-meetings.html'], [rg, RG]])
    await db.collection('eventSeries').doc(id).set({ id, kind: 'meeting', meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1 }, eventStart: '2099-01-05', page, title: page, hidden: false, visibleTo: 'internal', organisers: [boss, 'Second@Example.org'] });
  for (const id of ['P1', 'P2', 'P3']) {
    await db.collection('people').doc(id).set({ email: mail(id), slackId: id, name: 'Person ' + id });
    await db.collection('members').doc(mail(id)).set({ category: 'internal', role: 'PhD student' });
  }
  await db.collection('people').doc('UA').set({ email: boss, slackId: 'UA', name: 'The Organiser' });
  await db.collection('members').doc(boss).set({ category: 'internal' });
  await rota.groupRotaSaveSeason(req(boss, { rota: RG, id: 'rg-messages-live', label: 'Live', publicationState: 'published' }));
  await db.collection('groupMeetingSeasons').doc('gm-messages-live').set({ label: 'Group', publicationState: 'published' });

  // ---------- a presenter declines ----------
  const day = '2099-03-02', slotId = rg + '-' + day + '-slot-1';
  await rota.groupRotaSaveMeeting(req(boss, { rota: RG, date: day, seasonId: 'rg-messages-live', slotCount: 1 }));
  await rota.groupRotaAssign(req(boss, { rota: RG, slotId, revision: 0, presenterSlackId: 'P1' }));
  await rota.groupRotaEdit(req(mail('P1'), { rota: RG, slotId, revision: 1, topic: 'The paper' }));
  // Whoever an organiser puts on a slot is told, by the rota's own word for what they add; adding the paper tells nobody.
  const set = taken();
  assert.deepEqual(set.map(x => [x.key, x.to]), [['rota-assigned', mail('P1')]]);
  assert.match(set[0].text, /^You present at the reading group on Monday 2 March: .* put you on the rota\. .*where you add your paper, swap with someone, or decline/);
  await rota.groupRotaRecuse(req(mail('P1'), { rota: RG, slotId, revision: 2, reason: 'At a conference that week' }));
  let out = taken();
  // The organisers, once, together: who, when, and where to read why and fix it. The reason itself stays on the
  // rota, for its organisers: a message goes to a pilot's testers, and is kept in the Inbox.
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].key, out[0].to], ['rota-organisers', [boss, second].sort().join(',')]);
  assert.equal(out[0].text, 'Person P1 can’t present at the reading group on ' + spoken(day) + ', so the slot is open. <https://bold-lab-ai.github.io/bold-os/reading-group.html?tab=organisers&show=declined|See their reason, and choose who presents>.');
  assert.doesNotMatch(JSON.stringify(out), /conference/, 'the reason is in nothing that is sent');
  assert.equal('noticeId' in out[0], false, 'a message to several people names no single Inbox note');
  assert.doesNotMatch(JSON.stringify((await db.collection('groupRotaNotifications').get()).docs.map(x => x.data())), /conference/, 'nor in the record of what was sent');
  // Nobody but its organisers is given it: not whoever declined, nor another presenter.
  assert.equal((await rota.groupRotaAccess(req(mail('P1'), { rota: RG }))).declines, undefined);
  // They read it on the page too; nobody else does.
  const organiserSees = (await rota.groupRotaAccess(req(boss, { rota: RG }))).declines;
  assert.deepEqual(organiserSees.map(x => [x.bySlackId, x.date, x.slotNumber, x.reason, x.topic]), [['P1', day, 1, 'At a conference that week', 'The paper']]);
  assert.equal(JSON.stringify(organiserSees).includes('@'), false, 'no email addresses');
  assert.equal('declines' in (await rota.groupRotaAccess(req(mail('P2'), { rota: RG }))), false);
  // The group meetings' decline is as it was: nobody told, the reason private, nothing listed.
  await rota.groupRotaSaveMeeting(req(boss, { date: day, seasonId: 'gm-messages-live', slotCount: 1 }));
  await rota.groupRotaClaim(req(mail('P1'), { slotId: day + '-slot-1' }));
  await rota.groupRotaRecuse(req(mail('P1'), { slotId: day + '-slot-1', revision: 1, reason: 'Private reason' }));
  assert.deepEqual(taken(), []);
  const groupDecline = (await db.collection('groupRotaDeclines').where('slotId', '==', day + '-slot-1').get()).docs[0].data();
  assert.equal('seriesId' in groupDecline, false);
  assert.equal('declines' in (await rota.groupRotaAccess(req(boss, {}))), false);

  // ---------- a rota is published ----------
  await rota.groupRotaPool(req(boss, { rota: RG, action: 'add', slackIds: ['P1', 'P2', 'P3'] }));
  const drawn = await rota.groupRotaDraft(req(boss, { rota: RG, action: 'draw', label: 'Spring', start: '2099-04-06', spare: 1 }));
  assert.deepEqual(taken(), [], 'a draft tells nobody');
  await refused(rota.groupRotaDraft, req(boss, { rota: RG, action: 'tell', seasonId: drawn.id }), 'failed-precondition', /Publish the rota first/);
  const published = await rota.groupRotaDraft(req(boss, { rota: RG, action: 'publish', seasonId: drawn.id }));
  out = taken();
  // Each presenter, their own date; the spare week has nobody to tell.
  assert.equal(published.told, 3);
  assert.deepEqual(out.map(x => x.key), ['rota-published', 'rota-published', 'rota-published']);
  assert.deepEqual(out.map(x => x.to).sort(), [mail('P1'), mail('P2'), mail('P3')]);
  const slotsNow = (await db.collection('groupRotaSlots').where('seriesId', '==', rg).get()).docs.map(s => s.data());
  for (const m of out) {
    const mine = slotsNow.find(s => s.presenterSlackId && mail(s.presenterSlackId) === m.to && s.meetingId >= '2099-04-06');
    assert.equal(m.text, 'You’re on the rota of the reading group: you present on ' + spoken(mine.meetingId) + '. <https://bold-lab-ai.github.io/bold-os/reading-group.html?date=' + mine.meetingId + '&slot=1|See the rota>, where you can swap with someone, or decline if you can’t make it.');
  }
  assert.equal((await db.collection('groupMeetingSeasons').doc(drawn.id).get()).data().told, 'sent');
  // Asked again, nobody is told twice.
  assert.equal((await rota.groupRotaDraft(req(boss, { rota: RG, action: 'tell', seasonId: drawn.id }))).told, 0);
  assert.deepEqual(taken(), []);
  // Published without telling them: recorded, for the page to offer it later; then told.
  const quiet = await rota.groupRotaDraft(req(boss, { rota: RG, action: 'draw', label: 'Summer', start: '2099-06-01', spare: 0 }));
  assert.equal((await rota.groupRotaDraft(req(boss, { rota: RG, action: 'publish', seasonId: quiet.id, tell: false }))).told, 0);
  assert.deepEqual(taken(), []);
  assert.equal((await rota.groupRotaSnapshot(req(boss, { rota: RG }))).seasons.find(s => s.id === quiet.id).told, 'skipped');
  await refused(rota.groupRotaDraft, req(mail('P1'), { rota: RG, action: 'tell', seasonId: quiet.id }), 'permission-denied');
  // One of its meetings was moved to the Tuesday: its presenter is told the day it is held. Another's message
  // fails: the rota says who couldn't be told, to its organisers only, and isn't marked as sent.
  const summer = (await db.collection('groupRotaSlots').where('seriesId', '==', rg).get()).docs.map(x => x.data()).filter(x => x.meetingId >= '2099-06-01' && x.presenterSlackId);
  const movedSlot = summer.find(x => x.presenterSlackId === 'P1'), heldOn = new Date(new Date(movedSlot.meetingId + 'T12:00:00Z').getTime() + 86400000).toISOString().slice(0, 10);
  await db.collection('eventSeries').doc(rg).update({ meetingMoved: { [movedSlot.meetingId]: { date: heldOn, time: '11:00', minutes: 60 } } });
  failing.add(mail('P2'));
  assert.deepEqual(await rota.groupRotaDraft(req(boss, { rota: RG, action: 'tell', seasonId: quiet.id })), { ok: true, id: quiet.id, told: 2, failed: 1 });
  out = taken();
  assert.deepEqual(out.map(x => x.to).sort(), [mail('P1'), mail('P3')]);
  assert.match(out.find(x => x.to === mail('P1')).text, new RegExp('you present on ' + spoken(heldOn) + '\\. '));
  assert.ok(out.every(x => /^rota-published-/.test(x.noticeId)), 'each has its Inbox note’s id, so a retry keeps no second note');
  let summerSeason = (await db.collection('groupMeetingSeasons').doc(quiet.id).get()).data();
  assert.deepEqual([summerSeason.told, summerSeason.toldFailed], ['failed', ['P2']]);
  assert.deepEqual((await rota.groupRotaSnapshot(req(boss, { rota: RG }))).seasons.find(x => x.id === quiet.id).toldFailed, ['P2']);
  assert.equal('toldFailed' in (await rota.groupRotaSnapshot(req(mail('P1'), { rota: RG }))).seasons.find(x => x.id === quiet.id), false);
  // Still failing: still recorded. Then tried again once it works: only whoever wasn't told hears, once.
  assert.deepEqual(await rota.groupRotaDraft(req(boss, { rota: RG, action: 'tell', seasonId: quiet.id })), { ok: true, id: quiet.id, told: 0, failed: 1 });
  assert.deepEqual(taken(), []);
  failing.clear();
  assert.deepEqual(await rota.groupRotaDraft(req(boss, { rota: RG, action: 'tell', seasonId: quiet.id })), { ok: true, id: quiet.id, told: 1, failed: 0 });
  out = taken();
  assert.deepEqual(out.map(x => x.to), [mail('P2')]);
  summerSeason = (await db.collection('groupMeetingSeasons').doc(quiet.id).get()).data();
  assert.deepEqual([summerSeason.told, summerSeason.toldFailed], ['sent', []]);
  assert.equal((await rota.groupRotaDraft(req(boss, { rota: RG, action: 'tell', seasonId: quiet.id }))).told, 0);
  assert.deepEqual(taken(), []);
  await db.collection('eventSeries').doc(rg).update({ meetingMoved: {} });
  // A message cut short (still `sending`) goes again only once it has been so for 10 minutes; one to several
  // people has no single Inbox note to name.
  const stuck = db.collection('groupRotaNotifications').doc('published-' + quiet.id + '-' + rg + '-' + movedSlot.meetingId + '-slot-1-P1');
  assert.equal((await stuck.get()).data().status, 'pilot');
  await stuck.set({ kind: 'published', status: 'sending', at: Date.now() });
  assert.equal((await rota.groupRotaDraft(req(boss, { rota: RG, action: 'tell', seasonId: quiet.id }))).told, 0);
  await stuck.set({ kind: 'published', status: 'sending', at: Date.now() - 11 * 60 * 1000 });
  assert.equal((await rota.groupRotaDraft(req(boss, { rota: RG, action: 'tell', seasonId: quiet.id }))).told, 1);
  assert.deepEqual(taken().map(x => x.to), [mail('P1')]);

  // ---------- the reminders, the week before ----------
  // A week in this test's world: Monday 2099-08-03 to Friday 2099-08-07; the meetings are the week after.
  const monday = '2099-08-03', friday = '2099-08-07', turns = rota._internal.turns;
  // The session is the Monday after (the reading group meets on Mondays): `session`. `tuesday`: where one is moved to.
  const session = '2099-08-10', tuesday = '2099-08-11';
  const meeting = (date, seasonId, extra) => db.collection('groupRotaMeetings').doc(rg + '-' + date).set({ series: rg, date, seasonId, status: 'scheduled', origin: 'site', ...extra });
  const slot = (date, n, v) => db.collection('groupRotaSlots').doc(rg + '-' + date + '-slot-' + n).set({ seriesId: rg, meetingId: date, date, slotNumber: n, presenterSlackId: '', legacyName: '', topic: '', paperUrl: '', outcome: 'unconfirmed', revision: 0, ...v });
  await meeting(session, 'rg-messages-live');
  await slot(session, 1, { presenterSlackId: 'P1' });   // the reading group's one presenter, no paper yet
  // Neither the meeting the week after next, nor today's own (this Monday afternoon's), nor a draft's counts.
  await db.collection('groupMeetingSeasons').doc('rg-messages-draft').set({ series: rg, label: 'Draft', publicationState: 'draft' });
  await meeting('2099-08-17', 'rg-messages-live'); await slot('2099-08-17', 1, { presenterSlackId: 'P2' });
  await meeting(monday, 'rg-messages-live'); await slot(monday, 1, { presenterSlackId: 'P3' });
  // The group meetings' rota has a presenter next week too: it isn't a paper rota.
  await db.collection('groupRotaMeetings').doc(gm + '-2099-08-10').set({ series: gm, date: '2099-08-10', seasonId: 'gm-messages-live', status: 'scheduled' });
  await db.collection('groupRotaSlots').doc('2099-08-10-slot-1').set({ seriesId: gm, meetingId: '2099-08-10', date: '2099-08-10', slotNumber: 1, presenterSlackId: 'P1', topic: '' });
  taken();
  const link = (date, n, label) => '<https://bold-lab-ai.github.io/bold-os/reading-group.html?date=' + date + '&slot=' + n + '|' + label + '>';
  const organisers = [boss, second].sort().join(',');
  const said = () => taken().map(x => [x.key, x.to, x.text]).sort();

  // Tuesday, Thursday and the weekend: nothing.
  const wednesday = '2099-08-05';
  for (const other of ['2099-08-04', '2099-08-06', '2099-08-08', '2099-08-09']) await turns(other);
  assert.deepEqual(said(), []);
  // Monday: next week's presenter is asked for their paper, by Friday. Once.
  await turns(monday);
  assert.deepEqual(said(), [['rota-turn', mail('P1'), 'You present at the reading group next week, on ' + spoken(session) + '. Please ' + link(session, 1, 'add your paper') + ' on BOLD.OS by this Friday: its title, link, abstract, and why you chose it.']]);
  await turns(monday);
  assert.deepEqual(said(), []);
  // Wednesday, the paper still missing (a title, no link): a reminder, to them alone. Once.
  await db.collection('groupRotaSlots').doc(rg + '-' + session + '-slot-1').update({ topic: 'Title only' });
  await turns(wednesday);
  assert.deepEqual(said(), [['rota-turn', mail('P1'), 'A reminder: you present at the reading group next week, on ' + spoken(session) + '. Please ' + link(session, 1, 'add your paper') + ' on BOLD.OS by Friday.']]);
  await turns(wednesday);
  assert.deepEqual(said(), []);
  // Friday, still missing: a last reminder, and the organisers told. Once.
  await turns(friday);
  assert.deepEqual(said(), [
    ['rota-organisers', organisers, 'Person P1 hasn’t added a paper for the reading group on ' + spoken(session) + ' yet: ' + link(session, 1, 'see the rota') + '.'],
    ['rota-turn', mail('P1'), 'Your paper for the reading group next week, on ' + spoken(session) + ', is still missing. Please ' + link(session, 1, 'add it') + ' on BOLD.OS today, so it can be announced.'],
  ].sort());
  await turns(friday);
  assert.deepEqual(said(), []);

  // Another week: the paper given before Monday, then nothing more is asked on Friday.
  const clear = async () => { for (const d of (await db.collection('groupRotaNotifications').get()).docs) await d.ref.delete(); };
  await clear();
  await db.collection('groupRotaSlots').doc(rg + '-' + session + '-slot-1').update({ topic: 'Ready', paperUrl: 'https://example.org/p' });
  await turns(monday);
  assert.deepEqual(said(), [['rota-turn', mail('P1'), 'You present at the reading group next week, on ' + spoken(session) + '. Your paper is on the rota: ' + link(session, 1, 'check it') + '.']]);
  await turns(wednesday);
  await turns(friday);
  assert.deepEqual(said(), []);

  // Nobody on next week's slot: the organisers are told on Monday; a guest by name is theirs to chase on Friday.
  await clear();
  await slot(session, 1, {});
  await turns(monday);
  assert.deepEqual(said(), [['rota-organisers', organisers, 'Nobody presents at the reading group next week, on ' + spoken(session) + ', yet: ' + link(session, 1, 'choose who presents') + '.']]);
  await slot(session, 1, { legacyName: 'A Guest' });
  await turns(wednesday);
  assert.deepEqual(said(), [], 'a guest has no account to remind');
  await turns(friday);
  assert.deepEqual(said(), [['rota-organisers', organisers, 'A Guest hasn’t added a paper for the reading group on ' + spoken(session) + ' yet: ' + link(session, 1, 'see the rota') + '.']]);

  // A meeting moved on the Calendar goes by the day it's now on; a cancelled one, a draft's and a hidden series' are left alone.
  await clear();
  await slot(session, 1, { presenterSlackId: 'P1' });
  await db.collection('eventSeries').doc(rg).update({ meetingMoved: { [session]: { date: tuesday, time: '10:00', minutes: 60 } } });
  await turns(monday);
  assert.match(said()[0][2], new RegExp('next week, on ' + spoken(tuesday)));
  await clear();
  await db.collection('eventSeries').doc(rg).update({ meetingMoved: { [session]: { cancelled: true } } });
  await turns(monday);
  assert.deepEqual(said(), []);
  await db.collection('eventSeries').doc(rg).update({ meetingMoved: {} });
  await db.collection('groupRotaMeetings').doc(rg + '-' + session).update({ seasonId: 'rg-messages-draft' });
  await turns(monday);
  assert.deepEqual(said(), []);
  await db.collection('groupRotaMeetings').doc(rg + '-' + session).update({ seasonId: 'rg-messages-live' });
  await db.collection('eventSeries').doc(rg).update({ hidden: true });
  await turns(monday);
  assert.deepEqual(said(), []);
  await db.collection('eventSeries').doc(rg).update({ hidden: false });
  await turns(monday);
  assert.deepEqual(said().map(x => [x[0], x[1]]), [['rota-turn', mail('P1')]]);

  console.log('Rota messages emulator test passed: declines, a published rota and the reminders, each once, on the reading group only.');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
