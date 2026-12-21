const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
admin.initializeApp({ projectId: 'demo-test' });
const db = admin.firestore();
const sends = [];
let viewedAs = '';
const rota = require('../functions/group-rota')({
  db, admin, HttpsError, onCall: (opts, fn) => fn || opts, onSchedule: (opts, fn) => fn,
  signedInEmail: r => r.email,
  // PAN-BOLD and BOLD-associate here have Events' View but not People's.
  requireAccess: async (email, page) => { if (page === 'people' && ['pan@example.org', 'associate@example.org'].includes(email)) throw new HttpsError('permission-denied', 'No People view.'); },
  seesEvent: async () => true,
  rolesEmails: async () => [],
  groupFor: async email => viewedAs && email === 'admin@example.org' ? viewedAs :
    (await db.collection('members').doc(email).get()).data()?.category || 'pan',
  isFullWrite: async () => false,
  viewingAs: email => email === 'admin@example.org' ? viewedAs : '',
  slackFetch: async (_token, method, body) => {
    if (method === 'conversations.open' || method === 'chat.postMessage') throw Error('Rota messages must use pilotSlack');
    return { ok: true };
  }, pilotSlack: async (_token, key, _label, message) => { sends.push({ key, ...message }); return { pilot: true }; },
  botToken: { value: () => 'mock-token' }, logger: { error: () => {} }
});
const req = (email, data) => ({ email, data });
const one = 'one@example.org', two = 'two@example.org', boss = 'admin@example.org';
const good = async (fn, r) => (await fn(r)).ok;
const denied = async (fn, r) => assert.rejects(() => fn(r));
(async () => {
  const seriesId = 'group-meetings-test';
  await db.collection('eventSeries').doc(seriesId).set({ id: seriesId, kind: 'meeting', meeting: { day: 'MO', time: '11:00', minutes: 60, every: 1 }, invite: { mode: 'group', group: 'internal' }, page: 'group-meetings.html', title: 'Group meetings', hidden: false, visibleTo: 'internal', organisers: [boss] });
  await db.collection('groupMeetingSeasons').doc('test-season').set({ label: 'Test season', publicationState: 'published' });
  const meeting = (date, format, extra = {}) => db.collection('groupRotaMeetings').doc(seriesId + '-' + date).set({ series: seriesId, date, seasonId: 'test-season', format, status: 'scheduled', location: '', origin: 'import', ...extra });
  await db.collection('people').doc('U1').set({ email: one, slackId: 'U1', name: 'One' });
  await db.collection('people').doc('U2').set({ email: two, slackId: 'U2', name: 'Two' });
  await db.collection('people').doc('UA').set({ email: boss, slackId: 'UA', name: 'Admin' });
  await db.collection('members').doc(one).set({ category: 'internal' });
  await db.collection('members').doc(two).set({ category: 'internal' });
  const pan = 'pan@example.org', associate = 'associate@example.org';
  await db.collection('people').doc('UP').set({ email: pan, slackId: 'UP', name: 'Pan' });
  await db.collection('people').doc('US').set({ email: associate, slackId: 'US', name: 'Associate' });
  await db.collection('members').doc(pan).set({ category: 'pan' });
  await db.collection('members').doc(associate).set({ category: 'associate' });
  const dates = ['2099-01-05','2099-01-12','2099-01-19'];
  for (const [i, date] of dates.entries()) await meeting(date, i === 2 ? 'long' : 'short');
  const seed = (id, date, format, who, topic) => db.collection('groupRotaSlots').doc(id).set({ seriesId, meetingId: date, date, slotNumber: 1, format, presenterSlackId: who, topic, projectId: '', slidesUrl: '', outcome: 'unconfirmed', revision: 0, updatedBy: 'migration' });
  await seed('fs1', dates[0], 'short', 'U1', 'First');
  await seed('fs2', dates[1], 'short', 'U2', 'Second');
  await seed('fl1', dates[2], 'long', '', '');
  const visibleSnapshot = await rota.groupRotaSnapshot(req(one, {}));
  assert.equal(visibleSnapshot.meetings.length, 3);
  assert.equal((await rota.groupRotaAccess(req(one, {}))).registered, true);
  // The page's one call: the same as the two it replaces.
  const both = await rota.groupRotaPage(req(one, {}));
  assert.deepEqual(both.snapshot, visibleSnapshot);
  assert.deepEqual(both.access, await rota.groupRotaAccess(req(one, {})));
  assert.equal((await rota.groupRotaSnapshot(req('viewer@example.org', {}))).meetings.length, 3);
  for (const viewer of [pan, associate]) {
    assert.equal((await rota.groupRotaSnapshot(req(viewer, {}))).slots.length, 3);
    assert.equal((await rota.groupRotaAccess(req(viewer, {}))).eligible, false);
    await denied(rota.groupRotaClaim, req(viewer, { slotId: 'fl1' }));
  }
  assert.equal((await rota.groupRotaAccess(req('viewer@example.org', {}))).slackId, '');
  await denied(rota.groupRotaClaim, req('viewer@example.org', { slotId: 'fl1' }));
  // A meeting in a season not published yet is seen by rota managers only.
  await db.collection('groupMeetingSeasons').doc('draft-season').set({ label: 'Draft', publicationState: 'draft' });
  await db.collection('groupRotaMeetings').doc(seriesId + '-' + dates[0]).update({ seasonId: 'draft-season' });
  assert.equal((await rota.groupRotaSnapshot(req(one, {}))).slots.some(s => s.id === 'fs1'), false);
  // Without People's View, names only of presenters at meetings they see: not fs1's, its season a draft.
  const names = async email => (await rota.groupRotaAccess(req(email, {}))).people.map(p => p.slackId).sort();
  assert.deepEqual(await names(pan), ['U2']);
  assert.ok((await names(one)).includes('U1'));
  assert.equal((await rota.groupRotaSnapshot(req(boss, {}))).slots.some(s => s.id === 'fs1'), true);
  await db.collection('groupRotaMeetings').doc(seriesId + '-' + dates[0]).update({ seasonId: 'test-season' });
  // Its time is the series'; a date cancelled or moved on the Calendar is cancelled or moved on the rota.
  await db.collection('eventSeries').doc(seriesId).update({ meetingMoved: { [dates[2]]: { cancelled: true }, [dates[1]]: { date: '2099-01-13', time: '15:00', minutes: 30 } } });
  { const ms = (await rota.groupRotaSnapshot(req(one, {}))).meetings, at = d => ms.find(m => m.date === d);
    assert.equal(at(dates[0]).startTime, '11:00'); assert.equal(at(dates[0]).onDate, dates[0]); assert.equal(at(dates[0]).status, 'scheduled');
    assert.equal(at(dates[1]).onDate, '2099-01-13'); assert.equal(at(dates[1]).startTime, '15:00'); assert.equal(at(dates[1]).durationMinutes, 30);
    assert.equal(at(dates[2]).status, 'skipped'); }
  await denied(rota.groupRotaClaim, req(one, { slotId: 'fl1' }));
  await db.collection('eventSeries').doc(seriesId).update({ meetingMoved: {} });
  await db.collection('eventSeries').doc(seriesId).update({ hidden: true });
  await denied(rota.groupRotaSnapshot, req(one, {}));
  await db.collection('eventSeries').doc(seriesId).update({ hidden: false });
  assert.equal(await good(rota.groupRotaEdit, req('One@Example.org', { slotId: 'fs1', revision: 0, topic: 'Changed', projectId: '', slidesUrl: 'https://example.org/slides' })), true);
  await denied(rota.groupRotaEdit, req(two, { slotId: 'fs1', revision: 1, topic: 'Wrong owner' }));
  await denied(rota.groupRotaEdit, req(one, { slotId: 'fs1', revision: 0, topic: 'Stale' }));
  await denied(rota.groupRotaEdit, req(one, { slotId: 'fs1', revision: 1, topic: 'Broken project', projectId: 'missing' }));
  const requested = await rota.groupRotaRequestSwap(req(one, { slotId: 'fs1', otherSlotId: 'fs2' }));
  assert.equal(sends.at(-1).key, 'rota-swaps');
  assert.deepEqual(sends.at(-1).emails, [two]);
  assert.equal(sends.at(-1).actionsRequired, true);
  assert.equal(sends.at(-1).suppressPilotInbox, true);
  assert.equal((await db.collection('groupRotaSlots').doc('fs1').get()).data().presenterSlackId, 'U1');
  // Someone else's click changes nothing; they're told why in Slack (response_url), not thrown at.
  assert.equal(await rota.slackAction({ user: { id: 'U1' }, actions: [{ action_id: 'rota_swap_confirm', value: requested.id }] }), true);
  assert.equal((await db.collection('groupRotaSwaps').doc(requested.id).get()).data().status, 'pending');
  assert.equal(await rota.slackAction({ user: { id: 'U2' }, actions: [{ action_id: 'rota_swap_confirm', value: requested.id }] }), true);
  assert.equal((await db.collection('groupRotaSlots').doc('fs1').get()).data().presenterSlackId, 'U2');
  assert.equal((await db.collection('groupRotaSlots').doc('fs1').get()).data().topic, 'Second');
  assert.equal((await db.collection('groupRotaSlots').doc('fs2').get()).data().presenterSlackId, 'U1');
  assert.equal((await db.collection('groupRotaSlots').doc('fs2').get()).data().slidesUrl, 'https://example.org/slides');
  assert.equal(await rota.slackAction({ user: { id: 'U2' }, actions: [{ action_id: 'rota_swap_confirm', value: requested.id }] }), true);
  const a = await db.collection('groupRotaSlots').doc('fs2').get();
  await good(rota.groupRotaRecuse, req(one, { slotId: 'fs2', revision: a.data().revision, reason: 'Private reason' }));
  const vacated = (await db.collection('groupRotaSlots').doc('fs2').get()).data();
  assert.equal(vacated.presenterSlackId, ''); assert.equal(vacated.topic, ''); assert.equal(vacated.slidesUrl, '');
  const decline = await db.collection('groupRotaDeclines').where('slotId', '==', 'fs2').get();
  assert.equal(decline.docs[0].data().reason, 'Private reason');
  assert.equal(vacated.changeNote, 'Slot opened');
  const claims = await Promise.allSettled([
    rota.groupRotaClaim(req(one, { slotId: 'fl1' })),
    rota.groupRotaClaim(req(two, { slotId: 'fl1' }))
  ]);
  assert.equal(claims.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(claims.filter(x => x.status === 'rejected').length, 1);
  const firstClaim = (await db.collection('groupRotaSlots').doc('fl1').get()).data();
  assert.equal(firstClaim.topic, ''); assert.equal(firstClaim.slidesUrl, ''); assert.equal(firstClaim.projectId, '');
  await seed('flLegacy', dates[2], 'long', '', '');
  await db.collection('groupRotaSlots').doc('flLegacy').update({ legacyName: 'Unresolved presenter' });
  await denied(rota.groupRotaClaim, req(firstClaim.presenterSlackId === 'U1' ? two : one, { slotId: 'flLegacy' }));
  await seed('fl2', dates[2], 'long', firstClaim.presenterSlackId === 'U1' ? 'U2' : 'U1', 'Other long talk');
  const longSwapBy = firstClaim.presenterSlackId === 'U1' ? one : two;
  const legacySwap = await rota.groupRotaRequestSwap(req(longSwapBy, { slotId: 'fl1', otherSlotId: 'fl2' }));
  assert.equal((await rota.groupRotaCancelSwap(req(longSwapBy, { id: legacySwap.id }))).status, 'cancelled');
  await denied(rota.groupRotaRequestSwap, req(two, { slotId: 'fs1', otherSlotId: 'fs2' })); // vacant target
  await seed('fs3', '2099-01-05', 'short', 'U1', 'Third');
  await seed('fs4', '2099-01-12', 'short', 'U2', 'Fourth');
  const stale = await rota.groupRotaRequestSwap(req(one, { slotId: 'fs3', otherSlotId: 'fs4' }));
  await db.collection('groupRotaSlots').doc('fs4').update({ revision: 7, topic: 'Changed meanwhile' });
  await rota.slackAction({ user: { id: 'U2' }, actions: [{ action_id: 'rota_swap_confirm', value: stale.id }] });
  assert.equal((await db.collection('groupRotaSwaps').doc(stale.id).get()).data().status, 'invalidated');
  assert.equal((await db.collection('groupRotaSlots').doc('fs3').get()).data().presenterSlackId, 'U1');
  assert.equal((await db.collection('groupRotaSlots').doc('fs4').get()).data().presenterSlackId, 'U2');
  await meeting('2099-01-26', 'short');
  await seed('shortOpen', '2099-01-26', 'short', '', '');
  const offered = await rota.groupRotaOfferShort(req(boss, { slotId: 'shortOpen', recipientSlackId: 'U2' }));
  assert.equal(sends.at(-1).key, 'rota-offers');
  assert.deepEqual(sends.at(-1).emails, [two]);
  // An offer reaches its person's Inbox in pilot too, and Slack as they chose: it's answered on the rota as well
  // (tests/rota-offers.emulator.cjs).
  assert.deepEqual([sends.at(-1).suppressPilotInbox, sends.at(-1).respectOptOut], [undefined, true]);
  assert.equal((await db.collection('groupRotaSlots').doc('shortOpen').get()).data().presenterSlackId, '');
  assert.equal(await rota.slackAction({ user: { id: 'U1' }, actions: [{ action_id: 'rota_offer_accept', value: offered.id }] }), true);
  assert.equal((await db.collection('groupRotaSlots').doc('shortOpen').get()).data().presenterSlackId, '');
  await rota.slackAction({ user: { id: 'U2' }, actions: [{ action_id: 'rota_offer_accept', value: offered.id }] });
  assert.equal((await db.collection('groupRotaSlots').doc('shortOpen').get()).data().presenterSlackId, 'U2');
  // An administrator withdraws an offer: the slot is free again; the presenter can't withdraw it.
  await seed('shortWithdrawn', '2099-01-26', 'short', '', '');
  const withdrawn = await rota.groupRotaOfferShort(req(boss, { slotId: 'shortWithdrawn', recipientSlackId: 'U1' }));
  await denied(rota.groupRotaCancelOffer, req(one, { id: withdrawn.id }));
  assert.equal((await rota.groupRotaCancelOffer(req(boss, { id: withdrawn.id }))).status, 'cancelled');
  assert.equal((await db.collection('groupRotaSlots').doc('shortWithdrawn').get()).data().pendingActionId, '');
  assert.equal(await rota.slackAction({ user: { id: 'U1' }, actions: [{ action_id: 'rota_offer_accept', value: withdrawn.id }] }), true);
  assert.equal((await db.collection('groupRotaSlots').doc('shortWithdrawn').get()).data().presenterSlackId, '');
  await meeting('2099-02-16', 'short');
  await seed('shortClaim', '2099-02-16', 'short', '', '');
  await seed('shortClaim2', '2099-02-16', 'short', '', '');
  await good(rota.groupRotaClaim, req(one, { slotId: 'shortClaim' }));
  assert.equal((await db.collection('groupRotaSlots').doc('shortClaim').get()).data().presenterSlackId, 'U1');
  await denied(rota.groupRotaClaim, req(one, { slotId: 'shortClaim2' }));
  await denied(rota.groupRotaClaim, req(two, { slotId: 'shortClaim' }));
  await good(rota.groupRotaLeave, req(two, {}));
  await denied(rota.groupRotaClaim, req(two, { slotId: 'shortClaim2' }));
  await good(rota.groupRotaRegister, req(two, {}));
  assert.equal((await rota.groupRotaAccess(req(two, {}))).registered, true);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  const london = parts.year + '-' + parts.month + '-' + parts.day;
  const base = new Date(london + 'T12:00:00Z'); base.setUTCDate(base.getUTCDate() + 7);
  const reminderDate = base.toISOString().slice(0,10);
  await meeting(reminderDate, 'long');
  await seed('reminderSlot', reminderDate, 'long', 'U1', 'Reminder topic');
  const discussionId = reminderDate + '-slot-2';
  await rota.groupRotaCreateSlot(req(boss, { date: reminderDate, slotNumber: 2 }));
  await denied(rota.groupRotaConfigureSlot, req(one, { slotId: discussionId, revision: 0, slotType: 'discussion', topic: 'Outer Loop' }));
  await denied(rota.groupRotaConfigureSlot, req(boss, { slotId: discussionId, revision: 0, slotType: 'discussion', topic: '' }));
  await rota.groupRotaConfigureSlot(req(boss, { slotId: discussionId, revision: 0, slotType: 'discussion', topic: 'Outer Loop' }));
  const discussion = (await db.collection('groupRotaSlots').doc(discussionId).get()).data();
  assert.equal(discussion.slotType, 'discussion');
  assert.equal(discussion.topic, 'Outer Loop');
  assert.equal(discussion.presenterSlackId, '');
  assert.equal((await rota.groupRotaSnapshot(req(one, {}))).slots.find(s => s.id === discussionId).slotType, 'discussion');
  await denied(rota.groupRotaClaim, req(two, { slotId: discussionId }));
  await denied(rota.groupRotaOfferShort, req(boss, { slotId: discussionId, recipientSlackId: 'U2' }));
  await denied(rota.groupRotaEdit, req(boss, { slotId: discussionId, revision: 1, topic: 'Changed', auditNote: 'Correction' }));
  await db.collection('groupRotaConfig').doc('current').set({ reminderChannelId: 'C1', remindersEnabled: true });
  const before = sends.length;
  await rota.groupRotaReminder(); await rota.groupRotaReminder();
  assert.equal(sends.length - before, 1);
  assert.equal(sends.at(-1).key, 'rota-reminders');
  assert.match(sends.at(-1).text, /please add slides/);
  assert.match(sends.at(-1).text, /BOLD discussion — Outer Loop/);
  await rota.groupRotaConfigureSlot(req(boss, { slotId: discussionId, revision: 1, slotType: 'discussion', topic: 'One Of' }));
  assert.equal((await db.collection('groupRotaSlots').doc(discussionId).get()).data().topic, 'One Of');
  await rota.groupRotaConfigureSlot(req(boss, { slotId: discussionId, revision: 2, slotType: 'presentation' }));
  assert.equal((await db.collection('groupRotaSlots').doc(discussionId).get()).data().topic, '');
  await good(rota.groupRotaClaim, req(two, { slotId: discussionId }));
  await denied(rota.groupRotaConfigureSlot, req(boss, { slotId: discussionId, revision: 4, slotType: 'discussion', topic: 'No longer open' }));
  await db.collection('groupMeetingSeasons').doc('future').set({ label: 'Future', publicationState: 'published' });
  await denied(rota.groupRotaSaveMeeting, req(one, { date: '2099-02-02', seasonId: 'future', slotCount: 1, location: 'Lab' }));
  await rota.groupRotaSaveMeeting(req(boss, { date: '2099-02-02', seasonId: 'future', slotCount: 1, location: 'Lab' }));
  assert.equal((await db.collection('groupRotaMeetings').doc(seriesId + '-2099-02-02').get()).data().format, undefined);
  // Only on the series' own days.
  await denied(rota.groupRotaSaveMeeting, req(boss, { date: '2099-02-03', seasonId: 'future', slotCount: 1, location: 'Lab' }));
  const created = { id: '2099-02-02-slot-1' };
  assert.equal((await db.collection('groupRotaSlots').doc(created.id).get()).data().presenterSlackId, '');
  await denied(rota.groupRotaCreateSlot, req(boss, { date: '2099-02-02', slotNumber: 1 }));
  // A new meeting goes together with its untouched slots; a touched slot keeps it.
  await db.collection('groupRotaSlots').doc(created.id).update({ revision: 1 });
  await denied(rota.groupRotaDeleteMeeting, req(boss, { date: '2099-02-02' }));
  // (An organiser may remove the touched slot itself, of a meeting to come: tests/rota-assign.emulator.cjs.)
  await db.collection('groupRotaSlots').doc(created.id).update({ revision: 0 });
  await denied(rota.groupRotaDeleteMeeting, req(one, { date: '2099-02-02' }));
  await rota.groupRotaDeleteMeeting(req(boss, { date: '2099-02-02' }));
  assert.equal((await db.collection('groupRotaSlots').doc(created.id).get()).exists, false);
  assert.equal((await db.collection('groupRotaMeetings').doc(seriesId + '-2099-02-02').get()).exists, false);
  await denied(rota.groupRotaSaveMeeting, req(boss, { date: '2099-02-09', seasonId: 'future', slotCount: 13, location: 'Lab' }));
  await rota.groupRotaSaveMeeting(req(boss, { date: '2099-02-09', seasonId: 'future', slotCount: 2, location: 'Lab' }));
  const shortSlots = await db.collection('groupRotaSlots').where('meetingId', '==', '2099-02-09').get();
  assert.deepEqual(shortSlots.docs.map(d => d.data().slotNumber).sort(), [1, 2]);
  await rota.groupRotaSaveMeeting(req(boss, { date: '2099-02-09', seasonId: 'future', slotCount: 3, location: 'Lab' }));
  assert.equal((await db.collection('groupRotaSlots').doc('2099-02-09-slot-3').get()).exists, true);
  await db.collection('groupRotaSlots').doc('2099-02-09-slot-3').update({ revision: 1 });
  await rota.groupRotaSaveMeeting(req(boss, { date: '2099-02-09', seasonId: 'future', slotCount: 2, location: 'Lab' }));
  assert.equal((await db.collection('groupRotaSlots').doc('2099-02-09-slot-2').get()).exists, false);
  assert.equal((await db.collection('groupRotaSlots').doc('2099-02-09-slot-3').get()).exists, true);
  await db.collection('groupRotaSlots').doc('2099-02-09-slot-1').update({ revision: 1 });
  await denied(rota.groupRotaSaveMeeting, req(boss, { date: '2099-02-09', seasonId: 'future', slotCount: 1, location: 'Lab' }));
  await db.collection('groupRotaSlots').doc('2099-02-09-slot-1').update({ revision: 0 });
  await db.collection('groupRotaSlots').doc('2099-02-09-slot-3').update({ revision: 0 });
  await rota.groupRotaSaveMeeting(req(boss, { date: '2099-02-09', seasonId: 'future', slotCount: 3, location: 'Lab' }));
  assert.equal((await db.collection('groupRotaSlots').doc('2099-02-09-slot-2').get()).exists, true);
  await rota.groupRotaSaveMeeting(req(boss, { date: '2099-02-09', seasonId: 'future', slotCount: 2, location: 'Lab' }));
  assert.equal((await db.collection('groupRotaSlots').doc('2099-02-09-slot-3').get()).exists, false);
  // Older agent calls without a count keep an existing meeting's customised slots.
  await rota.groupRotaSaveMeeting(req(boss, { date: '2099-02-09', seasonId: 'future', location: 'Lab' }));
  assert.equal((await db.collection('groupRotaSlots').where('meetingId', '==', '2099-02-09').get()).size, 2);
  assert.equal((await db.collection('groupRotaSlots').doc('2099-02-09-slot-1').get()).data().format, undefined);
  await good(rota.groupRotaClaim, req(one, { slotId: '2099-02-09-slot-1' }));
  const genericOffer = await rota.groupRotaOfferShort(req(boss, { slotId: '2099-02-09-slot-2', recipientSlackId: 'U2' }));
  await rota.slackAction({ user: { id: 'U2' }, actions: [{ action_id: 'rota_offer_accept', value: genericOffer.id }] });
  const genericSwap = await rota.groupRotaRequestSwap(req(one, { slotId: '2099-02-09-slot-1', otherSlotId: '2099-02-09-slot-2' }));
  assert.equal((await rota.groupRotaCancelSwap(req(one, { id: genericSwap.id }))).status, 'cancelled');
  const discussionDate = '2099-03-02', removableDiscussion = discussionDate + '-slot-1';
  await rota.groupRotaSaveMeeting(req(boss, { date: discussionDate, seasonId: 'future', slotCount: 1 }));
  await rota.groupRotaConfigureSlot(req(boss, { slotId: removableDiscussion, revision: 0, slotType: 'discussion', topic: 'Outer Loop' }));
  await denied(rota.groupRotaDeleteMeeting, req(boss, { date: discussionDate }));
  await denied(rota.groupRotaDeleteSlot, req(one, { slotId: removableDiscussion }));
  await rota.groupRotaDeleteSlot(req(boss, { slotId: removableDiscussion }));
  await rota.groupRotaDeleteMeeting(req(boss, { date: discussionDate }));
  await db.collection('members').doc(two).update({ category: 'associate' });
  assert.equal((await rota.groupRotaAccess(req(two, {}))).eligible, false);
  await denied(rota.groupRotaClaim, req(two, { slotId: shortSlots.docs[0].id }));
  console.log('Rota callable transactions: ownership, revisions, generic and BOLD discussion slots, swap, offer, recusal privacy, concurrent claim and reminder deduplication passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
