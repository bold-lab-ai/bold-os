'use strict';

// All published assignments are explicit documents. No roster sync or seed
// calculation writes to a slot. The caller supplies the Firebase auth context;
// every mutation below checks the linked Slack identity again on the server.
const Moves = require('./meeting-moves');
const Rotas = require('./rota-kinds');

module.exports = function rota({ db, admin, HttpsError, onCall, onSchedule, signedInEmail,
  rolesEmails, requireAccess, seesEvent, groupFor, isFullWrite, viewingAs, pilotSlack, botToken, logger, numberTag = async () => '' }) {
  const slots = db.collection('groupRotaSlots');
  // Several rotas (rota-kinds.js): each the page of one weekly series. A call names its rota's page
  // (`rota`; none: the group meetings'); a slot, a season and a meeting's record carry their series.
  // The group meeting is one weekly meeting (its series, kind 'meeting': day, time, the Google Calendar
  // invite). The rota keeps a record of each of its dates in a season (groupRotaMeetings/{seriesId}-{date}:
  // date, seasonId, location, status, skipReason, origin; older records also have format), not an event: its time, and its dates
  // moved or cancelled (the Calendar's), are the series'.
  const meetings = db.collection('groupRotaMeetings');
  const swaps = db.collection('groupRotaSwaps');
  const offers = db.collection('groupRotaOffers');
  const notifications = db.collection('groupRotaNotifications');
  // groupRotaPools/{seriesId}: the presenter pool of a rota that has its own (rota-kinds.js `pool`, and the
  // requests of one whose open slots are asked for, `ask`): members and nominations, each { [slackId]: { at, by } }, and `requests`: who asks to present at
  // which open slot, for its organisers to approve. Server only.
  const pools = db.collection('groupRotaPools');
  const SITE = 'https://bold-lab-ai.github.io/bold-os/';
  const pageUrl = series => SITE + series.page;
  const error = (code, message) => { throw new HttpsError(code, message); };
  const now = () => Date.now();
  const iso = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const url = s => typeof s === 'string' && s.length <= 2000 && (!s || /^https:\/\/[^\s]+$/i.test(s));
  const link = (s, series) => pageUrl(series) + '?date=' + encodeURIComponent(s.meetingId || s.date) + '&slot=' + encodeURIComponent(s.slotNumber);
  const londonNow = () => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
    return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute;
  };
  // A rota meeting as its series has it: the series' time; moved (onDate, its time) or cancelled
  // (skipped) where one of its dates was moved or cancelled on the Calendar.
  function when(m, series) {
    const mt = (series && series.meeting) || {}, mv = ((series && series.meetingMoved) || {})[m.date];
    const moved = mv && !mv.cancelled && iso(mv.date) ? mv : null;
    return { ...m, onDate: moved ? moved.date : m.date, startTime: moved ? moved.time : mt.time || m.startTime || '',
      durationMinutes: moved ? Number(moved.minutes) || mt.minutes || 60 : mt.minutes || m.durationMinutes || 60, timeZone: 'Europe/London',
      status: (mv && mv.cancelled) || m.status === 'skipped' ? 'skipped' : m.status || 'scheduled' };
  }
  const upcoming = (m, series) => { if (!m) return false; const w = when(m, series); return w.status !== 'skipped' && iso(w.onDate) && (w.onDate + 'T' + (w.startTime || '00:00')) > londonNow(); };
  const clean = value => String(value || '').trim();
  const slotRef = id => { if (!/^[A-Za-z0-9_-]{1,100}$/.test(String(id || ''))) error('invalid-argument', 'Invalid slot.'); return slots.doc(id); };
  // The series of the rota a call names (its page), or of the group meetings when it names none.
  async function rotaSeries(named) {
    const page = Rotas.pageOf(named), rota = Rotas.rotaOf(page);
    if (!rota) error('invalid-argument', 'No such rota.');
    const found = await db.collection('eventSeries').where('page', '==', page).limit(2).get();
    if (found.size !== 1) error('failed-precondition', 'The ' + rota.one + ' event series is not configured.');
    const doc = found.docs[0], series = doc.data();
    if (series.kind !== 'meeting' || !series.meeting) error('failed-precondition', 'The ' + rota.one + ' series must be a weekly meeting.');
    return { id: doc.id, ...series, rota };
  }
  // The series a slot is of: what a click in Slack (a swap, an offer) goes by, since it names no rota.
  async function slotSeries(slot) {
    const doc = await db.collection('eventSeries').doc(String((slot && slot.seriesId) || '_')).get();
    const series = doc.exists ? doc.data() : null, rota = series && Rotas.rotaOf(series.page);
    if (!rota || series.kind !== 'meeting' || !series.meeting) error('failed-precondition', 'This slot’s rota is not configured.');
    return { id: doc.id, ...series, rota };
  }
  // A series' slots on one of its dates: another rota may meet the same day.
  const slotsOn = (seriesId, date) => slots.where('seriesId', '==', seriesId).where('meetingId', '==', date);
  const ownsSeason = (series, season) => Rotas.ownsSeason(series.page, series.id, season);
  const meetingRef = (seriesId, date) => meetings.doc(seriesId + '-' + date);
  async function recipientEmail(slackId) {
    const person = await db.collection('people').doc(slackId).get();
    const email = person.exists && clean(person.data().email).toLowerCase();
    if (!email) error('failed-precondition', 'The recipient is not in the BOLD.OS roster.');
    return email;
  }
  const internalCategory = category => ['internal', 'staff', 'exec'].includes(category);
  const siteRole = (email, admins, pis) => admins.concat(pis).some(x => String(x).toLowerCase() === email);
  // Taking part is each rota's own: someone who leaves one stays in the others. The first rota's registrations
  // are under the person's Slack id, as from before there were several; another's, under its series' id too.
  // No series: the first rota's (/rota in Slack, which names none).
  const firstRota = series => !series || !!series.rota.first;
  const registration = (series, slackId) => db.collection('groupRotaMembers').doc(firstRota(series) ? String(slackId) : series.id + '_' + slackId);
  async function presenterStatus(slackId, series) {
    const person = await db.collection('people').doc(String(slackId || '_')).get();
    const email = person.exists ? clean(person.data().email).toLowerCase() : '';
    if (!email) return { eligible: false, registered: false };
    const [group, member] = await Promise.all([groupFor(email), registration(series, slackId).get()]);
    const eligible = internalCategory(group) && !person.data().agent;   // an AI agent doesn't present
    return { eligible, registered: eligible && (!member.exists || member.data().active !== false) };
  }
  async function actor(request, requireIdentity = true) {
    const email = signedInEmail(request).toLowerCase();
    await requireAccess(email, 'events', 'view');
    const series = await rotaSeries(request.data && request.data.rota);
    const roster = await db.collection('people').get();
    const matches = roster.docs.filter(d => String(d.data().email || '').toLowerCase() === email);
    if (requireIdentity && (matches.length !== 1 || !matches[0].data().slackId)) error('failed-precondition', 'Your Slack account is not uniquely matched in the roster.');
    const slackId = matches.length === 1 ? matches[0].data().slackId || '' : '';
    const [member, group, fullWrite] = await Promise.all([
      slackId ? registration(series, slackId).get() : null,
      groupFor(email), isFullWrite(email)
    ]);
    const adminRole = !viewingAs(email) && (fullWrite || (series.organisers || []).includes(email));
    if (!adminRole && (series.hidden || !(await seesEvent(email, series)))) error('permission-denied', 'The ' + series.rota.one + ' series is not visible to you.');
    const eligible = !!slackId && internalCategory(group);
    return { email, slackId, registered: eligible && (!member || !member.exists || member.data().active !== false),
      eligible, seriesId: series.id, series,
      admin: adminRole, canSeeDrafts: adminRole,
      people: roster.docs.filter(d => !d.data().agent).map(d => ({ slackId: d.id, name: d.data().name || '', email: clean(d.data().email).toLowerCase() })) };
  }
  const requirePresenter = a => { if (!a.registered || !a.eligible) error('permission-denied', 'An active eligible rota registration is required.'); };
  // On a rota with its own pool, whoever is on a slot swaps it; elsewhere, an active registration.
  const maySwap = (series, status) => !!series.rota.pool || !!status.registered;
  // Whether someone is in a rota's own presenter pool (rota-kinds.js `pool`).
  const inPool = async a => !!(a.slackId && (((await pools.doc(a.seriesId).get()).data() || {}).members || {})[a.slackId]);
  const requireAdmin = a => { if (!a.admin) error('permission-denied', 'Only a rota administrator can do this.'); };
  const pending = s => !!s.pendingActionId;
  const discussion = s => s.slotType === 'discussion';
  const untouchedSlot = v => !discussion(v) && v.origin === 'site' && v.revision === 0 && !v.presenterSlackId && !v.legacyMemberId && !v.legacyName && !v.topic && !v.projectId && !v.slidesUrl && !hasPaper(v) && v.outcome === 'unconfirmed' && !pending(v);
  const packageOf = s => ({ presenterSlackId: s.presenterSlackId || '', legacyMemberId: s.legacyMemberId || '', legacyName: s.legacyName || '', topic: s.topic || '', projectId: s.projectId || '', slidesUrl: s.slidesUrl || '' });
  // A paper rota's slots carry the paper too (rota-kinds.js): with the presenter in a swap, cleared when the
  // slot opens. Nothing for the group meetings', whose slots stay as they were.
  const paperOf = (series, s) => Rotas.paperOf(series.page, s);
  const noPaper = series => Rotas.paperOf(series.page, {});
  const hasPaper = v => Rotas.PAPER_FIELDS.some(k => !!v[k]);
  function stamp(a, note) { return { updatedBy: a.email, updatedAt: now(), changeNote: note, ...require('./agent-via').edited() }; }
  async function details(request) {
    const a = await actor(request); const data = request.data || {};
    const ref = slotRef(data.slotId); const topic = clean(data.topic), projectId = clean(data.projectId), slidesUrl = clean(data.slidesUrl);
    const paper = a.series.rota.paper ? Object.fromEntries(Rotas.PAPER_FIELDS.map(k => [k, clean(data[k])])) : null;
    if (paper) { const problem = Rotas.paperProblem({ topic, ...paper }); if (problem) error('invalid-argument', problem); }
    if ((!paper && topic.length > 140) || projectId.length > 100 || !url(slidesUrl)) error('invalid-argument', 'Check the topic, project and HTTPS slides URL.');
    if (projectId) {
      const ws = await db.collection('projectWorkspaces').doc(projectId).get();
      if (!ws.exists) error('invalid-argument', 'That project is unavailable.');
      const members = (ws.data().members || []).map(x => String(x).toLowerCase());
      if (!a.admin && !members.includes(a.email)) error('permission-denied', 'You can link only your own team’s project.');
    }
    await db.runTransaction(async tx => {
      const s = await tx.get(ref); if (!s.exists) error('not-found', 'Slot not found.');
      const v = s.data(); if (v.seriesId !== a.seriesId) error('not-found', 'Slot not found.');
      if (discussion(v)) error('failed-precondition', 'Use the discussion editor for a BOLD slot.');
      if (v.presenterSlackId !== a.slackId && !a.admin) error('permission-denied', 'This is another presenter’s slot.');
      const correction = a.admin && v.presenterSlackId !== a.slackId;
      const auditNote = clean(data.auditNote);
      // On a rota with its own pool (rota-kinds.js `pool`), its organisers fill a slot in for its presenter too: the note is optional.
      if (correction && (auditNote.length > 300 || (!auditNote && !a.series.rota.pool))) error('invalid-argument', 'An administrator correction needs an audit note (up to 300 characters).');
      if (v.revision !== data.revision || pending(v)) error('aborted', 'This slot changed. Reload it first.');
      tx.update(ref, { topic, projectId, slidesUrl, ...(paper || {}), revision: v.revision + 1, ...stamp(a, correction ? (auditNote ? 'Administrator correction: ' + auditNote : 'Filled in by an organiser') : paper ? 'Paper details updated' : 'Talk details updated') });
    });
    return { ok: true };
  }
  async function claim(request) {
    const a = await actor(request);
    // Where an open slot is asked for (groupRotaAsk), it isn't taken. Elsewhere whoever may present takes it:
    // on a rota with its own pool, whoever is in it.
    if (a.series.rota.ask) error('failed-precondition', 'The organisers of ' + a.series.rota.the + ' choose who presents: ask to present instead.');
    if (!a.series.rota.pool) requirePresenter(a);
    else if (!(await inPool(a))) error('permission-denied', 'Only presenters in the pool of ' + a.series.rota.the + ' claim a slot: put yourself forward first.');
    const ref = slotRef(request.data && request.data.slotId);
    await db.runTransaction(async tx => {
      const s = await tx.get(ref); if (!s.exists) error('not-found', 'Slot not found.');
      const v = s.data(), m = await tx.get(meetingRef(a.seriesId, v.meetingId));
      const peers = await tx.get(slotsOn(a.seriesId, v.meetingId));
      if (v.seriesId !== a.seriesId || discussion(v) || !m.exists || !upcoming(m.data(), a.series) || v.presenterSlackId || v.legacyMemberId || v.legacyName || pending(v)) error('failed-precondition', 'This slot is not open for claims.');
      if (peers.docs.some(d => d.data().presenterSlackId === a.slackId)) error('failed-precondition', 'You already present at this meeting.');
      tx.update(ref, { presenterSlackId: a.slackId, legacyMemberId: '', legacyName: '', topic: '', projectId: '', slidesUrl: '', ...noPaper(a.series), outcome: 'unconfirmed', revision: v.revision + 1, ...stamp(a, 'Open slot claimed') });
    });
    return { ok: true };
  }
  async function recuse(request) {
    const a = await actor(request), d = request.data || {}, reason = clean(d.reason);
    if (!reason || reason.length > 2000) error('invalid-argument', 'Give a reason (up to 2,000 characters).');
    const ref = slotRef(d.slotId), declineRef = db.collection('groupRotaDeclines').doc();
    let declined = null;
    await db.runTransaction(async tx => {
      const s = await tx.get(ref); if (!s.exists) error('not-found', 'Slot not found.');
      const v = s.data(), m = await tx.get(meetingRef(a.seriesId, v.meetingId));
      if (v.seriesId !== a.seriesId || v.presenterSlackId !== a.slackId) error('permission-denied', 'This is not your assigned slot.');
      if (!m.exists || !upcoming(m.data(), a.series) || v.revision !== d.revision || pending(v)) error('aborted', 'This slot cannot be declined now. Reload it first.');
      declined = v;
      // Where organisers set the presenters, they read why (`seriesId`: theirs to list); the group meetings' stays private.
      tx.create(declineRef, { bySlackId: a.slackId, byEmail: a.email, slotId: ref.id, original: { ...packageOf(v), ...paperOf(a.series, v) }, reason, at: now(), resolution: 'open',
        ...(Rotas.arranged(a.series.rota) ? { seriesId: a.seriesId, date: v.meetingId, slotNumber: v.slotNumber } : {}) });
      tx.update(ref, { presenterSlackId: '', legacyMemberId: '', legacyName: '', topic: '', projectId: '', slidesUrl: '', ...noPaper(a.series), outcome: 'unconfirmed', revision: v.revision + 1, ...stamp(a, 'Slot opened') });
    });
    if (Rotas.arranged(a.series.rota) && declined) {
      const who = (a.people.find(p => p.slackId === a.slackId) || {}).name || 'A presenter';
      // The reason is for the organisers, as the form says: it stays on the rota (declinesFor), never in a message,
      // which a pilot sends to its testers and the Inbox keeps. The message leads them to it.
      await tell('organisers', 'decline-' + declineRef.id, organisersOf(a.series), who + ' can’t present at ' + a.series.rota.the + ' on ' + day(declined.meetingId) + ', so the slot is open. <' + pageUrl(a.series) + '?tab=organisers&show=declined|See their reason, and choose who presents>.');
    }
    return { ok: true };
  }
  async function requestSwap(request) {
    const a = await actor(request); if (!a.series.rota.pool) requirePresenter(a);
    const d = request.data || {}, first = slotRef(d.slotId), second = slotRef(d.otherSlotId);
    if (first.id === second.id) error('invalid-argument', 'Choose another slot.');
    const target = await second.get();
    const recipient = await presenterStatus(target.exists && target.data().presenterSlackId, a.series);
    const swapRef = swaps.doc(); const expiresAt = now() + 7 * 86400000;
    await db.runTransaction(async tx => {
      const [left, right] = await Promise.all([tx.get(first), tx.get(second)]);
      if (!left.exists || !right.exists) error('not-found', 'Slot not found.');
      const x = left.data(), y = right.data();
      const [mx, my] = await Promise.all([tx.get(meetingRef(a.seriesId, x.meetingId)), tx.get(meetingRef(a.seriesId, y.meetingId))]);
      // A rota still a draft is its organisers' alone: nobody is asked to swap on it, and nothing pending holds its redrawing up.
      if (mx.exists && my.exists && ((await draftSeason(tx, mx.data())) || (await draftSeason(tx, my.data())))) error('failed-precondition', 'This rota is still a draft: swaps open once it is published.');
      if (x.seriesId !== a.seriesId || y.seriesId !== a.seriesId || discussion(x) || discussion(y) || x.presenterSlackId !== a.slackId || !y.presenterSlackId || y.presenterSlackId !== target.data().presenterSlackId || y.presenterSlackId === a.slackId || !maySwap(a.series, recipient) || pending(x) || pending(y) || !mx.exists || !my.exists || !upcoming(mx.data(), a.series) || !upcoming(my.data(), a.series)) error('failed-precondition', 'These slots cannot be swapped.');
      const deadline = Math.min(expiresAt, Date.parse(mx.data().date + 'T00:00:00Z'), Date.parse(my.data().date + 'T00:00:00Z'));
      tx.create(swapRef, { slotId: first.id, otherSlotId: second.id, slotRevision: x.revision, otherRevision: y.revision, requesterSlackId: a.slackId, recipientSlackId: y.presenterSlackId, createdAt: now(), expiresAt: deadline, status: 'pending', notificationState: 'queued' });
      tx.update(first, { pendingActionId: swapRef.id }); tx.update(second, { pendingActionId: swapRef.id });
    });
    return { id: swapRef.id, notificationState: 'queued' };
  }
  async function finishSwap(id, decision, bySlackId) {
    const ref = swaps.doc(id); let result = 'unchanged';
    const pendingSwap = await ref.get();
    if (!pendingSwap.exists) error('not-found', 'Swap not found.');
    const firstSlot = await slotRef(pendingSwap.data().slotId).get();
    // Decided already, and its slot since removed: what it came to, as before.
    if (!firstSlot.exists && pendingSwap.data().status !== 'pending') return { status: pendingSwap.data().status, url: SITE + Rotas.FIRST };
    if (!firstSlot.exists) error('failed-precondition', 'A slot is missing.');
    const series = await slotSeries(firstSlot.data());
    const requester = await presenterStatus(pendingSwap.exists && pendingSwap.data().requesterSlackId, series);
    const recipient = await presenterStatus(pendingSwap.exists && pendingSwap.data().recipientSlackId, series);
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref); if (!snap.exists) error('not-found', 'Swap not found.');
      const s = snap.data();
      if (s.recipientSlackId !== bySlackId && !(decision === 'cancelled' && s.requesterSlackId === bySlackId)) error('permission-denied', 'This request is for someone else.');
      if (s.status !== 'pending') { result = s.status; return; }
      const lref = slotRef(s.slotId), rref = slotRef(s.otherSlotId);
      const [left, right] = await Promise.all([tx.get(lref), tx.get(rref)]);
      const x = left.data(), y = right.data();
      if (!x || !y) error('failed-precondition', 'A slot is missing.');
      const [mx, my] = await Promise.all([tx.get(meetingRef(series.id, x.meetingId)), tx.get(meetingRef(series.id, y.meetingId))]);
      const valid = x.seriesId === series.id && y.seriesId === series.id && !discussion(x) && !discussion(y) && x.revision === s.slotRevision && y.revision === s.otherRevision && x.pendingActionId === id && y.pendingActionId === id && x.presenterSlackId === s.requesterSlackId && y.presenterSlackId === s.recipientSlackId && maySwap(series, requester) && maySwap(series, recipient) && mx.exists && my.exists && upcoming(mx.data(), series) && upcoming(my.data(), series) && now() < s.expiresAt;
      result = valid ? decision : now() >= s.expiresAt ? 'expired' : 'invalidated';
      if (result === 'confirmed') {
        tx.update(lref, { ...packageOf(y), ...paperOf(series, y), revision: x.revision + 1, pendingActionId: '', updatedBy: 'slack:' + bySlackId, updatedAt: now(), changeNote: 'Swap confirmed' });
        tx.update(rref, { ...packageOf(x), ...paperOf(series, x), revision: y.revision + 1, pendingActionId: '', updatedBy: 'slack:' + bySlackId, updatedAt: now(), changeNote: 'Swap confirmed' });
      } else {
        if (x.pendingActionId === id) tx.update(lref, { pendingActionId: '' });
        if (y.pendingActionId === id) tx.update(rref, { pendingActionId: '' });
      }
      tx.update(ref, { status: result, decidedAt: now(), decidedBySlackId: bySlackId });
    });
    return { status: result, url: pageUrl(series) };
  }
  async function cancelSwap(request) { const a = await actor(request); return finishSwap(String(request.data && request.data.id || ''), 'cancelled', a.slackId); }
  async function outcome(request) {
    const a = await actor(request); requireAdmin(a); const d = request.data || {};
    if (!['unconfirmed', 'presented', 'did-not-present'].includes(d.outcome)) error('invalid-argument', 'Invalid outcome.');
    const ref = slotRef(d.slotId);
    await db.runTransaction(async tx => {
      const s = await tx.get(ref); if (!s.exists) error('not-found', 'Slot not found.');
      const v = s.data(), m = await tx.get(meetingRef(a.seriesId, v.meetingId));
      if (v.seriesId !== a.seriesId || discussion(v) || !m.exists || when(m.data(), a.series).status === 'skipped' || upcoming(m.data(), a.series) || v.revision !== d.revision) error('failed-precondition', 'This meeting has not finished or the slot changed.');
      tx.update(ref, { outcome: d.outcome, revision: v.revision + 1, ...stamp(a, 'Presentation outcome updated') });
    }); return { ok: true };
  }
  async function offerSlot(request) {
    const a = await actor(request); requireAdmin(a);
    const d = request.data || {}, recipient = clean(d.recipientSlackId), ref = slotRef(d.slotId), offerRef = offers.doc();
    if (!/^U[A-Z0-9]+$/.test(recipient)) error('invalid-argument', 'Choose a presenter.');
    const target = await presenterStatus(recipient, a.series);
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) error('not-found', 'Slot not found.');
      const s = snap.data(), [m, peers] = await Promise.all([tx.get(meetingRef(a.seriesId, s.meetingId)), tx.get(slotsOn(a.seriesId, s.meetingId))]);
      // Nor is a slot of a draft offered: whoever it's for can't see it. Its organisers set its presenters themselves.
      if (m.exists && (await draftSeason(tx, m.data()))) error('failed-precondition', 'This rota is still a draft: set its presenters yourself, or publish it first.');
      if (s.seriesId !== a.seriesId || discussion(s) || !m.exists || !upcoming(m.data(), a.series) || s.presenterSlackId || pending(s) || !target.registered || peers.docs.some(x => x.data().presenterSlackId === recipient)) error('failed-precondition', 'This vacancy cannot be offered to that presenter.');
      tx.create(offerRef, { slotId: ref.id, expectedRevision: s.revision, recipientSlackId: recipient, offeredBy: a.email, createdAt: now(), expiresAt: Math.min(now() + 7 * 86400000, Date.parse(s.date + 'T00:00:00Z')), status: 'pending', notificationState: 'queued' });
      tx.update(ref, { pendingActionId: offerRef.id });
    });
    await sendOffer(offerRef.id, botToken.value());
    return { id: offerRef.id };
  }
  // decision 'cancelled' is a rota administrator withdrawing the offer (cancelOffer).
  async function finishOffer(id, decision, bySlackId, byAdmin = false) {
    const ref = offers.doc(id); let status = 'unchanged';
    const pendingOffer = await ref.get();
    if (!pendingOffer.exists) error('not-found', 'Offer not found.');
    const offeredSlot = await slotRef(pendingOffer.data().slotId).get();
    if (!offeredSlot.exists && pendingOffer.data().status !== 'pending') return { status: pendingOffer.data().status, url: SITE + Rotas.FIRST };
    if (!offeredSlot.exists) error('failed-precondition', 'Slot missing.');
    const series = await slotSeries(offeredSlot.data());
    const target = await presenterStatus(bySlackId, series);
    await db.runTransaction(async tx => {
      const oSnap = await tx.get(ref); if (!oSnap.exists) error('not-found', 'Offer not found.');
      const o = oSnap.data(); if (o.recipientSlackId !== bySlackId && !(decision === 'cancelled' && byAdmin)) error('permission-denied', 'This offer is for someone else.');
      if (o.status !== 'pending') { status = o.status; return; }
      const sRef = slotRef(o.slotId), sSnap = await tx.get(sRef);
      const s = sSnap.data(); if (!s) error('failed-precondition', 'Slot missing.');
      const [m, peers] = await Promise.all([tx.get(meetingRef(series.id, s.meetingId)), tx.get(slotsOn(series.id, s.meetingId))]);
      const valid = s.seriesId === series.id && !discussion(s) && s.revision === o.expectedRevision && s.pendingActionId === id && !s.presenterSlackId && m.exists && upcoming(m.data(), series) && target.registered && !peers.docs.some(x => x.data().presenterSlackId === bySlackId) && now() < o.expiresAt;
      status = decision === 'cancelled' ? 'cancelled' : valid ? decision : now() >= o.expiresAt ? 'expired' : 'invalidated';
      if (status === 'accepted') tx.update(sRef, { presenterSlackId: bySlackId, legacyMemberId: '', legacyName: '', revision: s.revision + 1, pendingActionId: '', updatedBy: 'slack:' + bySlackId, updatedAt: now(), changeNote: 'Open slot accepted' });
      else if (s.pendingActionId === id) tx.update(sRef, { pendingActionId: '' });
      tx.update(ref, { status, decidedAt: now(), decidedBySlackId: bySlackId });
    });
    return { status, url: pageUrl(series) };
  }
  // ---------- messages ----------
  // Each a feature of its own (PILOTS, index.js), in pilot until switched live: to its person's Inbox, and Slack
  // as they chose (pilotSlack). Each goes once: `id` is kept in groupRotaNotifications.
  const TELLS = {
    assigned: ['rota-assigned', 'A rota’s organiser puts someone on a slot, or takes them off: they’re told'],
    published: ['rota-published', 'A rota published, or a request to present answered: each presenter told their date'],
    turn: ['rota-turn', 'A presenter’s turn next week: asked for their paper on the Monday, reminded on the Wednesday and the Friday while it’s missing'],
    organisers: ['rota-organisers', 'A rota’s organisers told a presenter declined, someone asks to present, or a paper or presenter is missing'],
  };
  const day = date => new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  // → 'sent' (it went now), 'before' (it went before, or is going), 'none' (nobody to send to) or 'failed'
  // (logged, never thrown). One that failed, or was cut short (still `sending` after 10 minutes), goes again
  // when asked again; to one person it has their Inbox note's id (`noticeId`), so that is never kept twice.
  const STUCK = 10 * 60 * 1000;
  async function tellState(kind, id, emails, text) {
    emails = [...new Set((emails || []).filter(Boolean))];
    if (!emails.length) return 'none';
    const key = id.slice(0, 200), nref = notifications.doc(key);
    const reserved = await db.runTransaction(async tx => {
      const n = await tx.get(nref), v = n.exists ? n.data() : null;
      if (v && !(v.status === 'failed' || (v.status === 'sending' && Date.now() - new Date(v.at).getTime() > STUCK))) return false;
      tx.set(nref, { kind, status: 'sending', at: now() }); return true;
    });
    if (!reserved) return 'before';
    try {
      const sent = await pilotSlack(botToken.value(), TELLS[kind][0], TELLS[kind][1], { emails, text, ...(emails.length === 1 ? { noticeId: 'rota-' + key } : {}) });
      await nref.update({ status: sent.pilot ? 'pilot' : 'sent', at: now() });
      return 'sent';
    } catch (e) { await nref.update({ status: 'failed', error: String(e).slice(0, 300), at: now() }); logger.error('Rota message failed', { id, error: String(e) }); return 'failed'; }
  }
  // → whether it went now.
  const tell = async (kind, id, emails, text) => await tellState(kind, id, emails, text) === 'sent';
  // Whoever an organiser put on a slot of a meeting to come, or took off one, is told (never the organiser
  // themselves, nor someone outside the roster). `slot`: { meetingId, slotNumber }; `m`: its meeting; `on`, `off`:
  // Slack ids; `key`: what makes this telling one of its own (each message goes once).
  async function tellAssigned(a, slot, m, on, off, key) {
    const mail = id => id && id !== a.slackId ? (a.people.find(p => p.slackId === id) || {}).email : '';
    const by = (a.people.find(p => p.slackId === a.slackId) || {}).name || 'An organiser', date = day(when(m, a.series).onDate);
    const see = '<' + link(slot, a.series) + '|See the rota>';
    key = slot.meetingId + '-' + slot.slotNumber + '-' + key;
    if (on !== off) await Promise.all([
      tell('assigned', 'assigned-' + a.seriesId + '-' + key + '-' + on, [mail(on)], 'You present at ' + a.series.rota.the + ' on ' + date + ': ' + by + ' put you on the rota. ' + see + ', where you add your ' + (a.series.rota.paper ? 'paper' : 'talk') + ', swap with someone, or decline if you can’t make it.'),
      tell('assigned', 'unassigned-' + a.seriesId + '-' + key + '-' + off, [mail(off)], 'You no longer present at ' + a.series.rota.the + ' on ' + date + ': ' + by + ' changed the rota. ' + see + '.'),
    ]);
  }
  // What a meeting's organisers have still to tell (`untold` on the meeting, by slot number: { on, off }), when
  // they changed a slot without telling (`tell: false`): `on`, whoever is on it now; `off`, whoever last heard
  // (or chose) that they present there and is on it no longer. The page offers to tell them (tellPending).
  // A slot's presenter changes from `prev` to `next`: → { untold: the meeting's from now, off: whom to tell
  // they no longer present, if this change is told }.
  function untoldAfter(m, slotNumber, prev, next, quiet) {
    const untold = { ...(m.untold || {}) }, had = untold[slotNumber], off = had ? had.off : prev;
    delete untold[slotNumber];
    if (quiet && next !== off) untold[slotNumber] = { on: next, off };
    return { untold, off };
  }
  // An organiser tells whoever a meeting's quiet changes left untold, in one go.
  async function tellPending(request) {
    const a = await actor(request); requireAdmin(a);
    const date = clean(request.data && request.data.date), ref = meetingRef(a.seriesId, date);
    if (!iso(date)) error('invalid-argument', 'Invalid date.');
    let m = null, rows = [];
    await db.runTransaction(async tx => {
      const [meeting, onDay] = await Promise.all([tx.get(ref), tx.get(slotsOn(a.seriesId, date))]);
      if (!meeting.exists) error('not-found', 'No such meeting.');
      if (!upcoming(meeting.data(), a.series)) error('failed-precondition', 'Only a meeting to come has anyone to tell.');
      m = meeting.data(); rows = onDay.docs.map(x => x.data());
      tx.update(ref, { untold: {} });
    });
    const at = now();
    // Whoever is no longer on the slot they were quietly put on (they declined, or swapped) isn't told they present.
    await Promise.all(Object.entries(m.untold || {}).map(([n, u]) => { const row = rows.find(x => String(x.slotNumber) === n);
      return tellAssigned(a, { meetingId: date, slotNumber: Number(n) }, m, row && row.presenterSlackId === u.on ? u.on : '', u.off || '', 'later-' + at); }));
    return { ok: true };
  }
  // Whether a meeting is in a season still a draft: its organisers' alone to see.
  const draftSeason = async (tx, m) => { const season = m.seasonId ? await tx.get(db.collection('groupMeetingSeasons').doc(m.seasonId)) : null; return !!season && season.exists && season.data().publicationState === 'draft'; };
  // An organiser puts someone on a slot at once, with nobody to accept it: someone who presents on this rota
  // (presenterSlackId), someone outside the roster (name), or nobody (the slot opens, to be claimed or offered
  // again). On any meeting, held or to come; held, whoever is put on it presented. To come, whoever is put on it
  // or taken off it is told, unless the organiser chose not to (`tell: false`: kept on the meeting, untoldAfter).
  async function assign(request) {
    const a = await actor(request); requireAdmin(a);
    const d = request.data || {}, ref = slotRef(d.slotId), slackId = clean(d.presenterSlackId), named = clean(d.name);
    if (slackId && named) error('invalid-argument', 'Choose someone from the roster or give a name, not both.');
    if (named.length > 120) error('invalid-argument', 'Keep the name to 120 characters.');
    if (slackId && !a.people.some(p => p.slackId === slackId)) error('invalid-argument', 'That person is not in the BOLD.OS roster.');
    // Whoever could be offered the slot: they present on this rota and haven't left it. Where organisers set the
    // presenters (rota-kinds.js `pool`), anyone in the roster.
    if (slackId && !a.series.rota.pool && !(await presenterStatus(slackId, a.series)).registered) error('failed-precondition', 'Only BOLD-internal members and above who take part in this rota can be put on a slot.');
    let was = null, meeting = null, off = '';
    await db.runTransaction(async tx => {
      const s = await tx.get(ref); if (!s.exists) error('not-found', 'Slot not found.');
      const v = s.data(), [m, peers] = await Promise.all([tx.get(meetingRef(a.seriesId, v.meetingId)), tx.get(slotsOn(a.seriesId, v.meetingId))]);
      if (v.seriesId !== a.seriesId || !m.exists) error('not-found', 'Slot not found.');
      if (discussion(v)) error('failed-precondition', 'A BOLD discussion has no presenter.');
      if (v.revision !== d.revision || pending(v)) error('aborted', 'This slot changed. Reload it first.');
      if (slackId && peers.docs.some(x => x.id !== ref.id && x.data().presenterSlackId === slackId)) error('failed-precondition', 'They already present at this meeting.');
      const same = slackId ? v.presenterSlackId === slackId : named ? !v.presenterSlackId && v.legacyName === named : false;
      const heldAlready = when(m.data(), a.series).status !== 'skipped' && !upcoming(m.data(), a.series);
      // Nobody is told of a meeting in a draft, which they can't see: they're told as it's published.
      was = v; meeting = upcoming(m.data(), a.series) && !(await draftSeason(tx, m.data())) ? m.data() : null;
      if (meeting) { const after = untoldAfter(meeting, v.slotNumber, v.presenterSlackId || '', slackId, d.tell === false); off = after.off; tx.update(m.ref, { untold: after.untold }); }
      // Someone else's slot starts with no talk or paper of the one before; the same person's keeps theirs.
      tx.update(ref, { presenterSlackId: slackId, legacyMemberId: '', legacyName: slackId ? '' : named,
        ...(same ? {} : { topic: '', projectId: '', slidesUrl: '', ...noPaper(a.series) }),
        outcome: (slackId || named) && heldAlready ? 'presented' : 'unconfirmed', revision: v.revision + 1,
        ...stamp(a, slackId || named ? 'Presenter set by an organiser' : 'Slot opened by an organiser') });
    });
    if (meeting && d.tell !== false) await tellAssigned(a, was, meeting, slackId, off, was.revision + 1);
    return { ok: true };
  }
  // Whether a swap or an offer is on the rota `a` acts on: by its slot (an organiser manages one rota, not all).
  async function onRota(a, pendingDoc) {
    if (!pendingDoc.exists) return false;
    const s = await slotRef(pendingDoc.data().slotId).get();
    return s.exists && s.data().seriesId === a.seriesId;
  }
  async function cancelOffer(request) {
    const a = await actor(request); requireAdmin(a);
    const id = clean(request.data && request.data.id) || '_';
    if (!(await onRota(a, await offers.doc(id).get()))) error('not-found', 'Offer not found.');
    return finishOffer(id, 'cancelled', a.slackId, true);
  }
  // Whoever a slot is offered to accepts or declines it on the rota, as with the Slack message's buttons:
  // answered in either place, it's settled in both (finishOffer).
  async function answerOffer(request) {
    const a = await actor(request), d = request.data || {}, id = clean(d.id) || '_';
    if (!['accept', 'decline'].includes(d.decision)) error('invalid-argument', 'Accept or decline.');
    if (!(await onRota(a, await offers.doc(id).get()))) error('not-found', 'Offer not found.');
    const out = await finishOffer(id, d.decision === 'accept' ? 'accepted' : 'declined', a.slackId);
    const want = d.decision === 'accept' ? 'accepted' : 'declined';
    if (out.status !== want) error('failed-precondition', SAID[out.status] || 'Already decided: ' + out.status + '.');
    return { status: out.status };
  }
  // To do (index.js requestWork): a slot offered to `email` waits on them; one they offered, on whoever it's for.
  // `person`: (email, fallback) → how To do names someone.
  async function offerWork(email, person) {
    const me = await db.collection('people').where('email', '==', email).limit(2).get();
    const slackId = me.size === 1 ? me.docs[0].id : '';
    const [toMe, byMe] = await Promise.all([slackId ? offers.where('recipientSlackId', '==', slackId).get() : { docs: [] }, offers.where('offeredBy', '==', email).get()]);
    const open = [...toMe.docs, ...byMe.docs].filter((d, i, arr) => arr.findIndex(x => x.id === d.id) === i && d.data().status === 'pending' && now() < d.data().expiresAt);
    return (await Promise.all(open.map(async d => {
      const o = d.data(), slot = await slots.doc(o.slotId).get();
      if (!slot.exists) return null;
      const s = slot.data(), [series, m, to] = await Promise.all([slotSeries(s).catch(() => null), meetingRef(s.seriesId, s.meetingId).get(), db.collection('people').doc(o.recipientSlackId).get()]);
      if (!series || !m.exists || !to.exists) return null;
      return { kind: 'rota-offer', ref: d.ref.path, title: 'Present at ' + series.rota.the + ' on ' + day(when(m.data(), series).onDate) + ', slot ' + s.slotNumber + '?', url: link(s, series),
        by: person(o.offeredBy), on: [person(clean(to.data().email).toLowerCase(), to.data().name)], state: 'pending', column: 'review', since: o.createdAt || 0 };
    }))).filter(Boolean);
  }
  // Slack answered and refused (or the recipient can't be reached at all): nothing
  // was posted, so the message can safely be sent again. Anything else (a lost
  // response) stays 'uncertain'.
  const definite = e => !!(e && (e.definite || e.code === 'failed-precondition'));
  async function sendOffer(id, token) {
    const o = (await offers.doc(id).get()).data(); if (!o || o.status !== 'pending') return;
    const nref = notifications.doc('offer-' + id);
    const reserved = await db.runTransaction(async tx => { const n = await tx.get(nref); if (n.exists) return false; tx.create(nref, { kind: 'offer', offerId: id, status: 'sending', at: now() }); return true; });
    if (!reserved) return;
    try {
      const s = (await slots.doc(o.slotId).get()).data(), series = await slotSeries(s);
      const m = await meetingRef(series.id, s.meetingId).get(), on = day(m.exists ? when(m.data(), series).onDate : s.date);
      // To their Inbox and Slack as they chose, both leading to the offer on the rota, where it's answered too:
      // so one that Slack doesn't deliver (in pilot, turned off, refused) still reaches them.
      const say = (await numberTag('groupRotaOffers/' + id)) + 'A ' + series.rota.one + ' presentation slot on ' + on + ' is offered to you. <' + link(s, series) + '|Accept or decline it on the rota>.';
      const sent = await pilotSlack(token, 'rota-offers', 'Group meeting slot offers', { emails: [await recipientEmail(o.recipientSlackId)], actionsRequired: true, requireDelivery: true, respectOptOut: true,
        text: say, blocks: [
        { type: 'section', text: { type: 'mrkdwn', text: say } },
        { type: 'actions', elements: [
          { type: 'button', text: { type: 'plain_text', text: 'Accept' }, action_id: 'rota_offer_accept', value: id },
          { type: 'button', text: { type: 'plain_text', text: 'Decline' }, action_id: 'rota_offer_decline', value: id }
        ] }
      ] });
      // 'pilot': Slack's went to the pilot's testers; 'site': none on Slack, as they turned these off there.
      const state = sent.pilot ? 'pilot' : sent.pinged ? 'site' : 'sent';
      await nref.update({ status: state, at: now() }); await offers.doc(id).update({ notificationState: state });
    } catch (e) { const state = definite(e) ? 'failed' : 'uncertain'; await nref.update({ status: state, error: String(e).slice(0,300), at: now() }); await offers.doc(id).update({ notificationState: state }); logger.error('Rota offer delivery ' + state, { id, error: String(e) }); }
  }
  // ---------- a rota with its own presenter pool (rota-kinds.js `pool`): its organisers arrange it ----------
  const requireAssign = a => { requireAdmin(a); if (!a.series.rota.pool) error('failed-precondition', 'Presenters of ' + a.series.rota.the + ' claim their own slots.'); };
  // An organiser moves a presenter, with their talk or paper, to another slot: an open one, or one whose
  // presenter then takes theirs. Nobody is asked: where organisers set the presenters, they settle the rota.
  async function move(request) {
    const a = await actor(request); requireAssign(a);
    const d = request.data || {}, first = slotRef(d.slotId), second = slotRef(d.otherSlotId);
    if (first.id === second.id) error('invalid-argument', 'Choose another slot.');
    await db.runTransaction(async tx => {
      const [left, right] = await Promise.all([tx.get(first), tx.get(second)]);
      if (!left.exists || !right.exists) error('not-found', 'Slot not found.');
      const x = left.data(), y = right.data();
      if (x.seriesId !== a.seriesId || y.seriesId !== a.seriesId) error('not-found', 'Slot not found.');
      if (discussion(x) || discussion(y)) error('failed-precondition', 'A BOLD discussion has no presenter to move.');
      if (!x.presenterSlackId && !x.legacyName && !x.legacyMemberId) error('failed-precondition', 'That slot has no presenter to move.');
      if (x.revision !== d.revision || y.revision !== d.otherRevision || pending(x) || pending(y)) error('aborted', 'A slot changed. Reload it first.');
      if (x.meetingId !== y.meetingId) {
        const [px, py] = await Promise.all([tx.get(slotsOn(a.seriesId, x.meetingId)), tx.get(slotsOn(a.seriesId, y.meetingId))]);
        const twice = (peers, own, id) => !!id && peers.docs.some(p => p.id !== own && p.data().presenterSlackId === id);
        if (twice(py, second.id, x.presenterSlackId) || twice(px, first.id, y.presenterSlackId)) error('failed-precondition', 'Someone would present twice at one meeting.');
      }
      // The outcome stays with the meeting, as when an organiser sets a presenter (assign): at one already held,
      // whoever is moved onto it presented; a slot left open, or one to come, has no outcome yet.
      const [mx, my] = await Promise.all([tx.get(meetingRef(a.seriesId, x.meetingId)), tx.get(meetingRef(a.seriesId, y.meetingId))]);
      const held = m => m.exists && when(m.data(), a.series).status !== 'skipped' && !upcoming(m.data(), a.series);
      const all = (v, m) => ({ ...packageOf(v), ...paperOf(a.series, v), outcome: (v.presenterSlackId || v.legacyName || v.legacyMemberId) && held(m) ? 'presented' : 'unconfirmed' });
      tx.update(first, { ...all(y, mx), revision: x.revision + 1, ...stamp(a, 'Presenter moved by an organiser') });
      tx.update(second, { ...all(x, my), revision: y.revision + 1, ...stamp(a, 'Presenter moved by an organiser') });
    });
    return { ok: true };
  }
  // The presenter pool: whom the organisers draw the rota from. They add people (one by one, or everyone
  // BOLD-internal and above with a role) and remove them; anyone else who sees the rota nominates themselves,
  // which the organisers accept or dismiss. Being in it puts nobody on a slot.
  async function pool(request) {
    const a = await actor(request), d = request.data || {}, action = clean(d.action), ref = pools.doc(a.seriesId);
    if (!a.series.rota.pool) error('failed-precondition', Rotas.capital(a.series.rota.the) + ' have no pool to manage: everyone BOLD-internal presents.');
    const own = ['nominate', 'withdraw', 'leave'].includes(action);
    if (!own && !['add', 'addRole', 'remove', 'accept', 'dismiss'].includes(action)) error('invalid-argument', 'Unknown pool action.');
    if (!own) requireAdmin(a);
    const inRoster = id => a.people.some(p => p.slackId === id);
    let ids = [];
    if (action === 'add') {
      ids = [...new Set((Array.isArray(d.slackIds) ? d.slackIds : [d.slackId]).map(clean).filter(Boolean))];
      if (!ids.length || ids.length > 200 || !ids.every(inRoster)) error('invalid-argument', 'Choose people from the BOLD.OS roster.');
    } else if (action === 'addRole') {
      const role = clean(d.role);
      if (!role || role.length > 80) error('invalid-argument', 'Choose a role.');
      const withRole = new Set((await allMembers(a)).docs.filter(m => m.data().role === role && internalCategory(m.data().category)).map(m => m.id));
      ids = a.people.filter(p => p.slackId && withRole.has(p.email)).map(p => p.slackId);
    } else if (!own) {
      ids = [clean(d.slackId)];
      if (!/^[A-Z0-9]{2,30}$/.test(ids[0])) error('invalid-argument', 'Choose someone.');
    }
    let changed = 0;
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref), had = snap.exists ? snap.data() : {};
      const members = { ...(had.members || {}) }, nominations = { ...(had.nominations || {}) }, mark = { at: now(), by: a.email };
      changed = 0;
      if (action === 'nominate') {
        if (members[a.slackId]) error('failed-precondition', 'You are already in the presenter pool.');
        if (!nominations[a.slackId]) { nominations[a.slackId] = { at: now() }; changed = 1; }
      } else if (action === 'withdraw') { if (nominations[a.slackId]) { delete nominations[a.slackId]; changed = 1; } }
      else if (action === 'leave') { if (members[a.slackId]) { delete members[a.slackId]; changed = 1; } }
      else if (action === 'add' || action === 'addRole') ids.forEach(id => { delete nominations[id]; if (!members[id]) { members[id] = mark; changed++; } });
      else if (action === 'accept') {
        if (!nominations[ids[0]]) error('failed-precondition', 'They no longer nominate themselves.');
        delete nominations[ids[0]]; members[ids[0]] = mark; changed = 1;
      } else if (action === 'dismiss') { if (nominations[ids[0]]) { delete nominations[ids[0]]; changed = 1; } }
      else if (action === 'remove') { if (members[ids[0]]) { delete members[ids[0]]; changed = 1; } }
      if (changed) tx.set(ref, { series: a.seriesId, members, nominations, requests: had.requests || {}, updatedAt: now(), updatedBy: a.email });
    });
    return { ok: true, changed };
  }
  // Asking to present, where organisers set the presenters: anyone who sees the rota asks for an open slot to
  // come; its organisers are told, and approve (they're on the slot, and in the pool) or decline. Whoever asked
  // can withdraw. groupRotaPools/{seriesId}.requests: { slotId: { slackId: { at, revision } } }; a request
  // stands while its slot is as it was when asked (`revision`): once the slot changes, it's gone.
  const asksOf = (requests, slotId, v) => Object.fromEntries(Object.entries((requests || {})[slotId] || {}).filter(([, r]) => r && r.revision === v.revision));
  async function ask(request) {
    const a = await actor(request), d = request.data || {}, action = clean(d.action), ref = slotRef(d.slotId), poolRef = pools.doc(a.seriesId);
    if (!a.series.rota.ask) error('failed-precondition', 'An open slot of ' + a.series.rota.the + ' is claimed, not asked for.');
    // With no pool of its own, only whoever may present there asks.
    if (clean(d.action) === 'ask' && !a.series.rota.pool) requirePresenter(a);
    if (!['ask', 'withdraw', 'approve', 'decline'].includes(action)) error('invalid-argument', 'Unknown action.');
    const deciding = action === 'approve' || action === 'decline';
    if (deciding) requireAdmin(a);
    const who = deciding ? clean(d.slackId) : a.slackId;
    if (!/^[A-Z0-9]{2,30}$/.test(who)) error('invalid-argument', 'Choose someone.');
    const at = now();
    let slot = null, others = [], changed = false;
    await db.runTransaction(async tx => {
      const [s, p] = await Promise.all([tx.get(ref), tx.get(poolRef)]);
      if (!s.exists || s.data().seriesId !== a.seriesId) error('not-found', 'Slot not found.');
      const v = s.data(), had = p.exists ? p.data() : {}, requests = { ...(had.requests || {}) }, asks = asksOf(requests, ref.id, v);
      const members = { ...(had.members || {}) }, nominations = { ...(had.nominations || {}) };
      slot = v; others = []; changed = false;
      if (action === 'withdraw' || action === 'decline') {
        if (!asks[who]) return;
        delete asks[who];
      } else {
        const [m, peers] = await Promise.all([tx.get(meetingRef(a.seriesId, v.meetingId)), tx.get(slotsOn(a.seriesId, v.meetingId))]);
        const season = m.exists && m.data().seasonId ? await tx.get(seasons.doc(m.data().seasonId)) : null;
        const open = !discussion(v) && !pending(v) && !v.presenterSlackId && !v.legacyMemberId && !v.legacyName && m.exists && upcoming(m.data(), a.series) &&
          !!season && season.exists && season.data().publicationState === 'published';
        if (!open) error('failed-precondition', 'This slot is not open to ask for.');
        if (peers.docs.some(x => x.data().presenterSlackId === who)) error('failed-precondition', (deciding ? 'They' : 'You') + ' already present at this meeting.');
        if (action === 'ask') {
          if (asks[who]) return;
          asks[who] = { at, revision: v.revision };
        } else {
          if (!asks[who]) error('failed-precondition', 'They no longer ask to present then.');
          if (!a.people.some(x => x.slackId === who)) error('failed-precondition', 'That person is not in the BOLD.OS roster.');
          tx.update(ref, { presenterSlackId: who, legacyMemberId: '', legacyName: '', topic: '', projectId: '', slidesUrl: '', ...noPaper(a.series), outcome: 'unconfirmed',
            revision: v.revision + 1, ...stamp(a, 'Request to present approved') });
          others = Object.keys(asks).filter(id => id !== who);
          Object.keys(asks).forEach(id => delete asks[id]);
          delete nominations[who];
          if (a.series.rota.pool && !members[who]) members[who] = { at, by: a.email };
        }
      }
      if (Object.keys(asks).length) requests[ref.id] = asks; else delete requests[ref.id];
      tx.set(poolRef, { series: a.seriesId, members, nominations, requests, updatedAt: at, updatedBy: a.email });
      changed = true;
    });
    if (!changed) return { ok: true, changed: false };
    // Told once each: the organisers of a request; whoever asked, of the answer. Never thrown.
    const person = id => a.people.find(x => x.slackId === id) || {}, on = day(slot.meetingId), the = a.series.rota.the, see = '<' + link(slot, a.series) + '|See the rota>';
    if (action === 'ask') await tell('organisers', 'ask-' + ref.id + '-' + who + '-' + at, organisersOf(a.series).filter(e => e !== a.email),
      (person(who).name || 'Someone') + ' asks to present at ' + the + ' on ' + on + '. <' + link(slot, a.series) + '|Approve or decline>.');
    if (action === 'approve') await tell('published', 'ask-approved-' + ref.id + '-' + who + '-' + at, [person(who).email],
      'You present at ' + the + ' on ' + on + ': the organisers approved your request. ' + see + (a.series.rota.paper ? ', where you add your paper.' : '.'));
    if (action === 'decline') await tell('published', 'ask-declined-' + ref.id + '-' + who + '-' + at, [person(who).email],
      'The organisers of ' + the + ' didn’t take up your request to present on ' + on + '. ' + see + '.');
    for (const id of others) await tell('published', 'ask-taken-' + ref.id + '-' + id + '-' + at, [person(id).email],
      'Someone else presents at ' + the + ' on ' + on + ', the date you asked for. ' + see + ', where you can ask for another.');
    return { ok: true, changed: true };
  }
  // A meeting falls through (skipped, say): everyone from it on presents a week later, each with their talk
  // or paper, up to the first meeting with nobody on it. Nobody is messaged.
  async function shift(request) {
    const a = await actor(request); requireAssign(a);
    const date = clean(request.data && request.data.date);
    if (!iso(date)) error('invalid-argument', 'Invalid date.');
    if (date < londonNow().slice(0, 10)) error('failed-precondition', 'Only meetings to come can be pushed back.');
    let moved = 0;
    await db.runTransaction(async tx => {
      const [ms, ss, drafts] = await Promise.all([tx.get(meetings.where('series', '==', a.seriesId)), tx.get(slots.where('seriesId', '==', a.seriesId)), tx.get(seasons.where('publicationState', '==', 'draft'))]);
      // From that meeting on; a skipped one after it is passed over (the one itself may be the skipped one),
      // and so is one in a draft when that meeting is published (or published, when it's in a draft).
      const all = ms.docs.map(m => m.data()), inDraft = m => drafts.docs.some(s => s.id === m.seasonId), first = all.find(m => m.date === date);
      if (!first) error('not-found', 'No such meeting.');
      const from = all.filter(m => m === first || (m.date > date && when(m, a.series).status !== 'skipped' && inDraft(m) === inDraft(first))).sort((x, y) => x.date.localeCompare(y.date));
      const byId = new Map(ss.docs.map(s => [s.id, s]));
      const plan = Rotas.shiftPlan(from.map(m => ({ date: m.date, slots: ss.docs.filter(s => s.data().meetingId === m.date).map(s => { const v = s.data();
        return { id: s.id, slotNumber: v.slotNumber, taken: !discussion(v) && !!(v.presenterSlackId || v.legacyName || v.legacyMemberId), fixed: discussion(v) || pending(v) }; }) })));
      if (plan.error) error('failed-precondition', plan.error);
      const empty = { presenterSlackId: '', legacyMemberId: '', legacyName: '', topic: '', projectId: '', slidesUrl: '', ...noPaper(a.series) };
      // Each slot is written once: it opens, unless the slot a week before moves into it.
      const next = new Map(plan.moves.map(mv => [mv.from, null]));
      plan.moves.forEach(mv => { const v = byId.get(mv.from).data(); next.set(mv.to, { ...packageOf(v), ...paperOf(a.series, v) }); });
      next.forEach((value, id) => tx.update(byId.get(id).ref, { ...(value || empty), outcome: 'unconfirmed', revision: byId.get(id).data().revision + 1, ...stamp(a, 'Presenters pushed back a week') }));
      moved = plan.moves.length;
    });
    return { ok: true, moved };
  }
  // ---------- messages ----------
  // What a rota tells its presenters and organisers: `tell` and TELLS, above.
  const organisersOf = series => (series.organisers || []).map(x => clean(x).toLowerCase()).filter(Boolean);
  // A published rota's presenters, each told the day they present (those still to come): the day the meeting
  // is held, where it was moved. The season then says how it went: `told: 'sent'` once everyone has been told,
  // else 'failed' with `toldFailed`, the Slack ids of whoever couldn't be (nobody in the roster to tell, or
  // the message failed). Asked again, only they are told: whoever was told already hears nothing more.
  // → { told: how many now, failed: how many couldn't be }.
  async function tellPublished(a, seasonId) {
    const [ms, ss] = await Promise.all([meetings.where('series', '==', a.seriesId).get(), slots.where('seriesId', '==', a.seriesId).get()]);
    const held = new Map(ms.docs.map(m => m.data()).filter(m => m.seasonId === seasonId && upcoming(m, a.series)).map(m => [m.date, when(m, a.series).onDate]));
    const mine = ss.docs.filter(s => held.has(s.data().meetingId) && s.data().presenterSlackId);
    const email = new Map(a.people.map(p => [p.slackId, p.email]));
    let told = 0; const failed = new Set();
    for (let i = 0; i < mine.length; i += 5) {
      const went = await Promise.all(mine.slice(i, i + 5).map(s => { const v = s.data();
        return tellState('published', 'published-' + seasonId + '-' + s.id + '-' + v.presenterSlackId, [email.get(v.presenterSlackId)],
          'You’re on the rota of ' + a.series.rota.the + ': you present on ' + day(held.get(v.meetingId)) + '. <' + link(v, a.series) + '|See the rota>, where you can swap with someone, or decline if you can’t make it.'); }));
      went.forEach((state, n) => { if (state === 'sent') told += 1; else if (state !== 'before') failed.add(mine[i + n].data().presenterSlackId); });
    }
    await seasons.doc(seasonId).set({ told: failed.size ? 'failed' : 'sent', toldFailed: [...failed] }, { merge: true });
    return { told, failed: failed.size };
  }
  // For every paper rota, the week before a meeting: on the Monday its presenter is asked for their paper, by
  // that Friday (and the organisers told if nobody presents); on the Wednesday, if the paper is still missing
  // (no title or no link), they are reminded; on the Friday, reminded a last time, and the organisers told.
  // `today`: London's date (a test gives its own).
  async function turns(today) {
    today = today || londonNow().slice(0, 10);
    const weekday = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7;   // Monday 0 … Sunday 6
    if (weekday !== 0 && weekday !== 2 && weekday !== 4) return;
    const asking = weekday === 0, last = weekday === 4;
    const ahead = n => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    // Next week, Monday to Sunday.
    const from = ahead(7 - weekday), to = ahead(13 - weekday);
    for (const rota of Rotas.all.filter(r => r.paper)) {
      const series = await rotaSeries(rota.page).catch(e => { if (e instanceof HttpsError && e.code === 'failed-precondition') return null; throw e; });
      if (!series || series.hidden) continue;
      const [ms, ss, seasonDocs, roster] = await Promise.all([meetings.where('series', '==', series.id).get(), slots.where('seriesId', '==', series.id).get(), db.collection('groupMeetingSeasons').get(), db.collection('people').get()]);
      const published = new Set(seasonDocs.docs.filter(s => ownsSeason(series, s.data()) && s.data().publicationState === 'published').map(s => s.id));
      const person = new Map(roster.docs.map(p => [p.data().slackId || p.id, { email: clean(p.data().email).toLowerCase(), name: p.data().name || '' }]));
      for (const m of ms.docs.map(x => when(x.data(), series)).filter(x => x.status === 'scheduled' && published.has(x.seasonId) && x.onDate >= from && x.onDate <= to)) {
        // Its presenter: one, at the reading group; each, where a meeting has several slots.
        const rows = ss.docs.map(s => ({ id: s.id, ...s.data() })).filter(s => s.meetingId === m.date && !discussion(s)).sort((x, y) => x.slotNumber - y.slotNumber);
        const nameOf = s => (person.get(s.presenterSlackId) || {}).name || s.legacyName || 'Someone';
        if (asking) {
          for (const s of rows.filter(x => x.presenterSlackId)) await tell('turn', 'turn-' + s.id + '-' + s.presenterSlackId, [(person.get(s.presenterSlackId) || {}).email],
            'You present at ' + rota.the + ' next week, on ' + day(m.onDate) + '. ' + (s.topic && s.paperUrl ? 'Your paper is on the rota: <' + link(s, series) + '|check it>.' : 'Please <' + link(s, series) + '|add your paper> on BOLD.OS by this Friday: its title, link, abstract, and why you chose it.'));
          const open = rows.filter(x => !x.presenterSlackId && !x.legacyName);
          if (open.length) await tell('organisers', 'open-' + series.id + '-' + m.date, organisersOf(series), 'Nobody presents at ' + rota.the + ' next week, on ' + day(m.onDate) + ', yet: <' + link(open[0], series) + '|choose who presents>.');
        } else {
          const missing = rows.filter(x => (x.presenterSlackId || x.legacyName) && !(x.topic && x.paperUrl));
          for (const s of missing.filter(x => x.presenterSlackId)) await tell('turn', (last ? 'missing-' : 'reminder-') + s.id + '-' + s.presenterSlackId, [(person.get(s.presenterSlackId) || {}).email],
            last ? 'Your paper for ' + rota.the + ' next week, on ' + day(m.onDate) + ', is still missing. Please <' + link(s, series) + '|add it> on BOLD.OS today, so it can be announced.'
              : 'A reminder: you present at ' + rota.the + ' next week, on ' + day(m.onDate) + '. Please <' + link(s, series) + '|add your paper> on BOLD.OS by Friday.');
          if (last && missing.length) await tell('organisers', 'missing-' + series.id + '-' + m.date, organisersOf(series), missing.map(nameOf).join(', ') + ' ' + (missing.length === 1 ? 'hasn’t' : 'haven’t') + ' added a paper for ' + rota.the + ' on ' + day(m.onDate) + ' yet: <' + link(missing[0], series) + '|see the rota>.');
        }
      }
    }
  }
  // ---------- a draft rota, drawn from the pool ----------
  // An organiser draws a rota: a draft season (seen by organisers only) of one meeting a week from `start`,
  // each with one presenter from the pool, in Rotas.draftOrder. They rearrange it (move, set presenter),
  // draw it again, discard it, or publish it: then everyone who sees the rota sees it. Nobody is messaged here.
  const seasons = db.collection('groupMeetingSeasons');
  const DRAFT_WEEKS = 60;
  // The series' own dates from `start`, a week apart, less those cancelled on the Calendar and those in `taken`.
  function datesFrom(series, start, count, taken) {
    const out = [], day = new Date(start + 'T12:00:00Z');
    for (let i = 0; i < 3 * DRAFT_WEEKS && out.length < count; i++, day.setUTCDate(day.getUTCDate() + 7)) {
      const date = day.toISOString().slice(0, 10), mv = (series.meetingMoved || {})[date];
      if (Moves.isOccurrence(series.meeting, series.eventStart || '', date) && !(mv && mv.cancelled) && !taken.has(date)) out.push(date);
    }
    return out;
  }
  async function draft(request) {
    const a = await actor(request); requireAssign(a);
    const d = request.data || {}, action = clean(d.action);
    if (!['draw', 'publish', 'discard', 'tell'].includes(action)) error('invalid-argument', 'Unknown draft action.');
    const today = londonNow().slice(0, 10);
    let id = clean(d.seasonId);
    if (action !== 'draw' || id) {
      if (!/^[a-z0-9-]{1,64}$/.test(id)) error('invalid-argument', 'Invalid season.');
    }
    const had = id ? await seasons.doc(id).get() : null;
    if (had && (!had.exists || !ownsSeason(a.series, had.data()))) error('not-found', 'No such draft.');
    // Telling a published rota's presenters their dates, when publishing left that for later.
    if (action === 'tell') {
      if (had.data().publicationState !== 'published') error('failed-precondition', 'Publish the rota first.');
      return { ok: true, id, ...await tellPublished(a, id) };
    }
    if (had && had.data().publicationState !== 'draft') error('failed-precondition', 'That rota is published already: change it on the rota itself.');
    if (action === 'publish') {
      // `tell: false`: publish without telling them; the page then offers to (told: 'skipped'). Otherwise
      // it is 'sending' until tellPublished says how it went, so one cut short is offered again too.
      const quiet = d.tell === false;
      await seasons.doc(id).set({ publicationState: 'published', told: quiet ? 'skipped' : 'sending', ...stamp(a, 'Rota published') }, { merge: true });
      return { ok: true, id, ...(quiet ? { told: 0, failed: 0 } : await tellPublished(a, id)) };
    }
    // What a drawing starts from: asked for now, or as the draft was drawn before (Draw again).
    const drawn = (had && had.data().drawn) || {};
    // Drawn again once its first date has passed: from the rota's next date, a whole number of weeks on.
    const onward = date => { const day = new Date(date + 'T12:00:00Z'); while (day.toISOString().slice(0, 10) < today) day.setUTCDate(day.getUTCDate() + 7); return day.toISOString().slice(0, 10); };
    const start = action !== 'draw' ? '' : clean(d.start) || (iso(drawn.start) ? onward(drawn.start) : ''), label = clean(d.label) || (had && had.data().label) || '';
    const spare = d.spare === undefined || d.spare === null || d.spare === '' ? Number(drawn.spare) || 0 : Number(d.spare);
    let order = [], dates = [];
    if (action === 'draw') {
      if (!iso(start) || start < today) error('invalid-argument', 'Choose the first date, today or later.');
      if (!Moves.isOccurrence(a.series.meeting, a.series.eventStart || '', start)) error('failed-precondition', 'The first date must be one of ' + a.series.rota.the + '’s own dates.');
      if (!label || label.length > 120) error('invalid-argument', 'Give the rota a name (up to 120 characters).');
      if (!Number.isInteger(spare) || spare < 0 || spare > 12) error('invalid-argument', 'Choose between 0 and 12 spare weeks.');
      const [poolSnap, memberDocs, slotDocs, meetingDocs, seasonDocs] = await Promise.all([pools.doc(a.seriesId).get(), allMembers(a), allSlots(a), seriesMeetings(a), allSeasons(a)]);
      const inPool = Object.keys((poolSnap.exists && poolSnap.data().members) || {});
      const institutions = new Map(memberDocs.docs.map(m => [m.id, clean(m.data().institution)]));
      const people = a.people.filter(p => inPool.includes(p.slackId)).map(p => ({ id: p.slackId, institution: institutions.get(p.email) || '' }));
      if (!people.length) error('failed-precondition', 'Nobody is in the presenter pool yet.');
      if (people.length + spare > DRAFT_WEEKS) error('failed-precondition', 'At most ' + DRAFT_WEEKS + ' weeks at a time.');
      // When each last presented: a meeting already held (not skipped) of a published rota, unless recorded as not
      // having presented. A draft whose dates have passed was never held: nobody saw it.
      const live = new Set(seasonDocs.docs.filter(s => s.data().publicationState === 'published').map(s => s.id));
      const held = new Map(meetingDocs.docs.filter(m => live.has(m.data().seasonId)).map(m => [m.data().date, when(m.data(), a.series)]).filter(([, m]) => m.status !== 'skipped' && !upcoming(m, a.series)));
      const last = {};
      slotDocs.docs.map(s => s.data()).forEach(s => { if (s.presenterSlackId && held.has(s.meetingId) && s.outcome !== 'did-not-present' && !(last[s.presenterSlackId] > s.meetingId)) last[s.presenterSlackId] = s.meetingId; });
      order = Rotas.draftOrder(people, last, Math.random);
      // Its own dates, passing over those another season of this rota already has.
      const taken = new Set(meetingDocs.docs.filter(m => m.data().seasonId !== id).map(m => m.data().date));
      dates = datesFrom(a.series, start, order.length + spare, taken);
      if (dates.length < order.length + spare) error('failed-precondition', 'The series ends before everyone has a date.');
      if (!id) id = ('draft-' + start + '-' + Math.random().toString(36).slice(2, 8));
    }
    const ref = seasons.doc(id);
    await db.runTransaction(async tx => {
      const [season, oldMeetings, oldSlots] = await Promise.all([tx.get(ref), tx.get(meetings.where('series', '==', a.seriesId)), tx.get(slots.where('seriesId', '==', a.seriesId))]);
      if (season.exists && (!ownsSeason(a.series, season.data()) || season.data().publicationState !== 'draft')) error('aborted', 'That rota changed. Reload it first.');
      // The draft's own meetings and their slots go: a draft is nobody's but the organisers'.
      const mine = oldMeetings.docs.filter(m => m.data().seasonId === id), gone = new Set(mine.map(m => m.data().date));
      const going = oldSlots.docs.filter(s => gone.has(s.data().meetingId));
      if (going.some(s => pending(s.data()))) error('failed-precondition', 'A swap or offer is pending in this draft: settle it first.');
      mine.forEach(m => tx.delete(m.ref));
      going.forEach(s => tx.delete(s.ref));
      if (action === 'discard') { if (season.exists) tx.delete(ref); return; }
      if (dates.some(date => oldMeetings.docs.some(m => m.data().date === date && m.data().seasonId !== id))) error('aborted', 'A meeting was added on one of those dates. Draw again.');
      tx.set(ref, { series: a.seriesId, label, regularTime: (season.exists && season.data().regularTime) || '', location: (season.exists && season.data().location) || '', rotationDescription: (season.exists && season.data().rotationDescription) || '',
        publicationState: 'draft', drawn: { start, spare, at: now() }, ...stamp(a, 'Rota drawn') });
      dates.forEach((date, i) => {
        tx.set(meetingRef(a.seriesId, date), { date, seasonId: id, location: '', status: 'scheduled', origin: 'site', series: a.seriesId, createdAt: now(), createdBy: a.email, ...stamp(a, 'Rota drawn') });
        tx.set(slots.doc(Rotas.slotId(a.series.page, a.seriesId, date, 1)), { seriesId: a.seriesId, meetingId: date, date, slotNumber: 1, presenterSlackId: order[i] || '', legacyMemberId: '', legacyName: '', topic: '', projectId: '', slidesUrl: '', ...noPaper(a.series),
          outcome: 'unconfirmed', revision: 0, origin: 'site', createdAt: now(), ...stamp(a, order[i] ? 'Rota drawn' : 'Open slot created') });
      });
    });
    return { ok: true, id, meetings: dates.length, presenters: order.length };
  }
  async function saveMeeting(request) {
    const a = await actor(request); requireAdmin(a); const d = request.data || {}, date = clean(d.date);
    if (!iso(date) || !clean(d.seasonId) || clean(d.location).length > 200) error('invalid-argument', 'Check the meeting details.');
    const hasCount = d.slotCount !== undefined && d.slotCount !== null && d.slotCount !== '';
    const count = hasCount ? Number(d.slotCount) : d.format === 'long' ? 1 : 3;
    if (hasCount && (!Number.isInteger(count) || count < 1 || count > 12)) error('invalid-argument', 'Choose between 1 and 12 presentation slots.');
    const ref = meetingRef(a.seriesId, date), seasonRef = db.collection('groupMeetingSeasons').doc(clean(d.seasonId));
    await db.runTransaction(async tx => {
      const [old, season, existing] = await Promise.all([tx.get(ref), tx.get(seasonRef), tx.get(slotsOn(a.seriesId, date))]);
      if (!season.exists || !ownsSeason(a.series, season.data()) || season.data().publicationState !== 'published') error('failed-precondition', 'Publish the season first.');
      const current = existing.docs.filter(doc => doc.data().seriesId === a.seriesId);
      // Only on one of the series' own dates (its weekday, from its first): the time is the series'.
      // (A rota whose organisers record meetings already held takes any past date: it may be from before the series.)
      const held = a.series.rota.pool && date < londonNow().slice(0, 10);
      if (!old.exists && !held && !Moves.isOccurrence(a.series.meeting, a.series.eventStart || '', date)) error('failed-precondition', 'The ' + a.series.rota.one + ' is on ' + ({ MO: 'Monday', TU: 'Tuesday', WE: 'Wednesday', TH: 'Thursday', FR: 'Friday', SA: 'Saturday', SU: 'Sunday' }[a.series.meeting.day] || 'its day') + 's: choose one of its dates.');
      const meeting = { date, seasonId: clean(d.seasonId), location: clean(d.location), status: old.exists ? old.data().status || 'scheduled' : 'scheduled', origin: old.exists ? old.data().origin || 'import' : 'site', ...stamp(a, 'Meeting details updated') };
      if (old.exists) tx.set(ref, meeting, { merge: true });
      else tx.create(ref, { ...meeting, series: a.seriesId, createdAt: now(), createdBy: a.email });
      if (!old.exists || hasCount) {
        const difference = count - current.length;
        if (difference < 0) {
          const removable = current.filter(doc => untouchedSlot(doc.data())).sort((x, y) => y.data().slotNumber - x.data().slotNumber);
          if (removable.length < -difference) error('failed-precondition', 'Only untouched open slots can be removed. This meeting has too many assigned or edited slots for that count.');
          removable.slice(0, -difference).forEach(doc => tx.delete(doc.ref));
        } else if (difference > 0) {
          const used = new Set(current.map(doc => doc.data().slotNumber));
          let added = 0;
          for (let number = 1; number <= 12 && added < difference; number++) {
            if (used.has(number)) continue;
            tx.create(slots.doc(Rotas.slotId(a.series.page, a.seriesId, date, number)), { seriesId: a.seriesId, meetingId: date, date, slotNumber: number, presenterSlackId: '', legacyMemberId: '', legacyName: '', topic: '', projectId: '', slidesUrl: '', ...noPaper(a.series), outcome: 'unconfirmed', revision: 0, origin: 'site', createdAt: now(), ...stamp(a, 'Open slot created') });
            added++;
          }
          if (added !== difference) error('failed-precondition', 'This meeting has no available slot numbers.');
        }
      }
    });
    return { ok: true };
  }
  async function configureSlot(request) {
    const a = await actor(request); requireAdmin(a);
    const d = request.data || {}, ref = slotRef(d.slotId), type = clean(d.slotType), title = clean(d.topic);
    if (!['presentation', 'discussion'].includes(type) || title.length > 140 || (type === 'discussion' && !title)) error('invalid-argument', 'Choose a slot type and give the discussion a title (up to 140 characters).');
    await db.runTransaction(async tx => {
      const s = await tx.get(ref); if (!s.exists) error('not-found', 'Slot not found.');
      const v = s.data(), m = await tx.get(meetingRef(a.seriesId, v.meetingId));
      if (v.seriesId !== a.seriesId || !m.exists || !upcoming(m.data(), a.series) || pending(v) || v.revision !== d.revision) error('failed-precondition', 'This slot changed or its meeting is no longer upcoming.');
      if (!discussion(v) && (v.presenterSlackId || v.legacyMemberId || v.legacyName || v.topic || v.projectId || v.slidesUrl || hasPaper(v))) error('failed-precondition', 'Only an empty, unassigned presentation slot can become a BOLD discussion.');
      if (type === 'presentation' && !discussion(v)) error('failed-precondition', 'This is already a presentation slot.');
      tx.update(ref, { slotType: type, topic: type === 'discussion' ? title : '', revision: v.revision + 1, ...stamp(a, type === 'discussion' ? 'BOLD discussion configured' : 'Presentation slot restored') });
    });
    return { ok: true };
  }
  async function createSlot(request) {
    const a = await actor(request); requireAdmin(a); const d = request.data || {}, date = clean(d.date), number = Number(d.slotNumber);
    if (!iso(date) || !Number.isInteger(number) || number < 1 || number > 12) error('invalid-argument', 'Invalid meeting or slot number.');
    const mRef = meetingRef(a.seriesId, date), id = Rotas.slotId(a.series.page, a.seriesId, date, number), ref = slots.doc(id);
    await db.runTransaction(async tx => {
      const [m, s] = await Promise.all([tx.get(mRef), tx.get(ref)]);
      if (!m.exists || !upcoming(m.data(), a.series) || when(m.data(), a.series).status !== 'scheduled') error('failed-precondition', 'This meeting cannot take that slot.');
      if (s.exists) error('already-exists', 'That slot already exists.');
      tx.create(ref, { seriesId: a.seriesId, meetingId: date, date, slotNumber: number, presenterSlackId: '', legacyMemberId: '', legacyName: '', topic: '', projectId: '', slidesUrl: '', ...noPaper(a.series), outcome: 'unconfirmed', revision: 0, origin: 'site', createdAt: now(), ...stamp(a, 'Open slot created') });
    });
    return { id };
  }
  async function deleteSlot(request) {
    const a = await actor(request); requireAdmin(a); const ref = slotRef(request.data && request.data.slotId), quiet = (request.data || {}).tell === false;
    let was = null, meeting = null, off = '';
    await db.runTransaction(async tx => {
      const s = await tx.get(ref); if (!s.exists) error('not-found', 'Slot not found.');
      const v = s.data();
      const m = await tx.get(meetingRef(a.seriesId, v.meetingId)), toCome = m.exists && upcoming(m.data(), a.series);
      // An untouched open slot at any time; of a meeting to come, a presentation slot whoever is on it (the
      // organisers settle their rota), or a new BOLD discussion. Never one with a swap or an offer pending,
      // nor one of a meeting already held, which is the record of who presented.
      const removable = untouchedSlot(v) || toCome && !pending(v) && (!discussion(v) || v.origin === 'site' && !v.presenterSlackId && !v.legacyMemberId && !v.legacyName);
      if (v.seriesId !== a.seriesId || !removable) error('failed-precondition', pending(v) ? 'A swap or an offer is pending on this slot: settle it first.' : 'Only a slot of a meeting to come, or an untouched open slot, can be removed.');
      was = v; meeting = toCome && !(await draftSeason(tx, m.data())) ? m.data() : null;
      if (meeting) { const after = untoldAfter(meeting, v.slotNumber, v.presenterSlackId || '', '', quiet); off = after.off; tx.update(m.ref, { untold: after.untold }); }
      tx.delete(ref);
    });
    // Whoever was on it is told (`tell: false`: the organiser chose not to, and the page offers to later).
    if (meeting && !quiet) await tellAssigned(a, was, meeting, '', off, 'removed-' + was.revision);
    return { ok: true };
  }
  async function deleteMeeting(request) {
    const a = await actor(request); requireAdmin(a); const date = clean(request.data && request.data.date);
    if (!iso(date)) error('invalid-argument', 'Invalid date.');
    const ref = meetingRef(a.seriesId, date);
    // saveMeeting creates its open slots, so a new meeting goes with them as long as
    // nobody has touched one (the same test as deleteSlot).
    await db.runTransaction(async tx => {
      const [m, existing] = await Promise.all([tx.get(ref), tx.get(slotsOn(a.seriesId, date))]);
      const untouched = existing.docs.every(d => d.data().seriesId === a.seriesId && untouchedSlot(d.data()));
      if (!m.exists || m.data().origin !== 'site' || !untouched) error('failed-precondition', 'Only a new meeting whose slots are all untouched can be removed.');
      existing.docs.forEach(d => tx.delete(d.ref));
      tx.delete(ref);
    }); return { ok: true };
  }
  async function saveSeason(request) {
    const a = await actor(request); requireAdmin(a); const d = request.data || {}, id = clean(d.id);
    const state = clean(d.publicationState) || 'draft';
    if (!/^[a-z0-9-]{1,64}$/.test(id) || !clean(d.label) || clean(d.label).length > 120 || clean(d.rotationDescription).length > 2000 || !['draft', 'published'].includes(state)) error('invalid-argument', 'Check the season details.');
    const seasonRef = db.collection('groupMeetingSeasons').doc(id);
    // Checked and written together: of two rotas saving a season under one ID at once, one has it and the other is refused.
    await db.runTransaction(async tx => {
      const had = await tx.get(seasonRef);
      if (had.exists && !ownsSeason(a.series, had.data())) error('already-exists', 'Another rota has a season with that ID: choose another.');
      // A drawn draft (groupRotaDraft) keeps its meetings as a draft, and is published there, where its presenters are told.
      const drawnDraft = had.exists && !!had.data().drawn && had.data().publicationState === 'draft';
      if (drawnDraft && state !== 'draft') error('failed-precondition', 'Publish a drawn rota with its Publish button, which asks whether to tell its presenters.');
      if (!drawnDraft && state === 'draft' && (await tx.get(meetings.where('series', '==', a.seriesId))).docs.some(doc => doc.data().seasonId === id)) error('failed-precondition', 'A season with published meetings cannot become a draft.');
      tx.set(seasonRef, { series: a.seriesId, label: clean(d.label), regularTime: clean(d.regularTime), location: clean(d.location), rotationDescription: clean(d.rotationDescription), publicationState: state, ...stamp(a, 'Season details updated') }, { merge: true });
    });
    return { ok: true };
  }
  // What one request reads more than once (the page's access and snapshot together): read once.
  const once = (a, key, read) => (a.reads = a.reads || {})[key] || (a.reads[key] = read());
  const allSlots = a => once(a, 'slots', () => slots.where('seriesId', '==', a.seriesId).get());
  // This rota's registrations, each under its person's Slack id (registration).
  const rotaMembers = a => once(a, 'rotaMembers', async () => {
    const own = firstRota(a.series) ? '' : a.seriesId + '_';
    return { docs: (await db.collection('groupRotaMembers').get()).docs.filter(d => d.id.startsWith(own) && /^[A-Z0-9]+$/.test(d.id.slice(own.length)))
      .map(d => ({ id: d.id.slice(own.length), data: () => d.data() })) };
  });
  const allMembers = a => once(a, 'members', () => db.collection('members').get());
  const seriesMeetings = a => once(a, 'meetings', () => meetings.where('series', '==', a.seriesId).get());
  const allSeasons = a => once(a, 'seasons', async () => ({ docs: (await db.collection('groupMeetingSeasons').get()).docs.filter(doc => ownsSeason(a.series, doc.data())) }));
  const staff = a => once(a, 'staff', () => Promise.all([rolesEmails('admins'), rolesEmails('pis')]));
  async function access(request) {
    let a;
    try { a = await actor(request, false); }
    catch (e) {
      signedInEmail(request);
      if (!(e instanceof HttpsError)) throw e;
      return { slackId: '', registered: false, eligible: false, admin: false, reason: String(e.message || 'The rota is unavailable').replace(/\.$/, ''), swaps: [] };
    }
    return accessOf(a);
  }
  async function accessOf(a) {
    const [ownSwaps, offeredSwaps, openOffers, assigned, registered, memberships, [admins, pis], eventDocs, seasonDocs, people] = await Promise.all([
      swaps.where('requesterSlackId', '==', a.slackId).get(), swaps.where('recipientSlackId', '==', a.slackId).get(), offers.where('status', '==', 'pending').get(),
      allSlots(a), rotaMembers(a), allMembers(a), staff(a), seriesMeetings(a), allSeasons(a), seesPeople(a.email)
    ]);
    const byEmail = new Map(memberships.docs.map(d => [d.id, d.data()]));
    const bySlack = new Map(registered.docs.map(d => [d.id, d.data()]));
    const eligiblePeople = a.people.filter(p => siteRole(p.email, admins, pis) || internalCategory((byEmail.get(p.email) || {}).category));
    const activePeople = eligiblePeople.filter(p => !bySlack.has(p.slackId) || bySlack.get(p.slackId).active !== false);
    // Names go only as far as the rota shows them: the presenters of meetings they see.
    // The whole presenter pool (for offering a slot) to rota managers and whoever has People's View.
    const dates = new Set(visibleMeetings(a, eventDocs, seasonDocs).map(doc => doc.data().date));
    const shown = assigned.docs.map(d => d.data()).filter(v => v.seriesId === a.seriesId && dates.has(v.meetingId)).map(v => v.presenterSlackId);
    // Where organisers set the presenters, they choose from the whole roster.
    // The presenter pool's names go to whoever sees the rota.
    const [pool, declines] = await Promise.all([Rotas.arranged(a.series.rota) ? poolFor(a, memberships, assigned) : null, Rotas.arranged(a.series.rota) && a.admin ? declinesFor(a) : null]);
    const visibleIds = new Set(shown.concat(a.admin || people ? activePeople.map(p => p.slackId) : [], a.admin && a.series.rota.pool ? a.people.map(p => p.slackId) : [], pool ? pool.members : []).filter(Boolean));
    return { slackId: a.slackId, seriesId: a.seriesId, rota: a.series.page, seriesHidden: !!a.series.hidden, registered: a.registered, eligible: a.eligible, admin: a.admin, canSeeDrafts: a.canSeeDrafts,
      people: a.people.filter(p => visibleIds.has(p.slackId)).map(p => ({ slackId: p.slackId, name: p.name, eligible: activePeople.some(x => x.slackId === p.slackId) })),
      reason: !a.slackId ? 'Your Slack account is not uniquely matched in the roster' : a.series.rota.pool ? '' : !a.eligible ? 'Only BOLD-internal members and above can present' : !a.registered ? 'Resume rota participation to use this action' : '',
      ...(pool ? { pool } : {}),
      ...(declines ? { declines } : {}),
      // This rota's open offers: to whoever one is for, to accept or decline (`mine`); to its organisers, whom it
      // awaits and how the message went (`notificationState`: sent, pilot, site, failed, uncertain, queued).
      offers: openOffers.docs.map(d => ({ id: d.id, ...d.data(), at: (assigned.docs.find(x => x.id === d.data().slotId && x.data().seriesId === a.seriesId) || { data: () => null }).data() }))
        .filter(o => (a.admin || a.slackId && o.recipientSlackId === a.slackId) && o.at)
        .map(o => ({ id: o.id, slotId: o.slotId, date: o.at.meetingId, slotNumber: o.at.slotNumber, mine: !!a.slackId && o.recipientSlackId === a.slackId, expiresAt: o.expiresAt, ...(a.admin ? { recipientSlackId: o.recipientSlackId, notificationState: o.notificationState || 'queued' } : {}) })),
      // Their swaps on this rota: another rota's are on its own page.
      swaps: [...ownSwaps.docs, ...offeredSwaps.docs].filter((s, i, arr) => arr.findIndex(x => x.id === s.id) === i && assigned.docs.some(d => d.id === s.data().slotId && d.data().seriesId === a.seriesId)).map(s => ({ id: s.id, ...s.data() })) };
  }
  // Who declined a slot of this rota and why, newest first: for its organisers, where they set the presenters.
  async function declinesFor(a) {
    const found = await db.collection('groupRotaDeclines').where('seriesId', '==', a.seriesId).get();
    return found.docs.map(x => x.data()).sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, 30)
      .map(x => ({ bySlackId: x.bySlackId || '', date: x.date || '', slotNumber: x.slotNumber || 0, reason: x.reason || '', at: x.at || 0, topic: (x.original && x.original.topic) || '' }));
  }
  // What the page shows of the pool: who is in it, and whether they themselves nominate themselves; to organisers
  // also who else does, and the roles they can add by (those of BOLD-internal members and above).
  // `asked`: the open slots they have asked to present at; to organisers `asks`, who asks for which, oldest first.
  async function poolFor(a, memberships, slotDocs) {
    const snap = await pools.doc(a.seriesId).get(), had = snap.exists ? snap.data() : {};
    const members = had.members || {}, nominations = had.nominations || {}, today = londonNow().slice(0, 10);
    const asks = slotDocs.docs.filter(s => { const v = s.data(); return v.seriesId === a.seriesId && !v.presenterSlackId && !v.legacyName && !v.legacyMemberId && String(v.meetingId) >= today; })
      .flatMap(s => Object.entries(asksOf(had.requests, s.id, s.data())).map(([slackId, r]) => ({ slotId: s.id, date: s.data().meetingId, slotNumber: s.data().slotNumber, slackId, at: r.at || 0 }))).sort((x, y) => x.at - y.at);
    const out = { member: !!(a.slackId && members[a.slackId]), nominated: !!(a.slackId && nominations[a.slackId]), asked: asks.filter(x => x.slackId === a.slackId).map(x => x.slotId), members: Object.keys(members).sort() };
    if (!a.admin) return out;
    return { ...out, asks, nominations: Object.keys(nominations).sort((x, y) => (nominations[x].at || 0) - (nominations[y].at || 0)),
      roles: [...new Set(memberships.docs.filter(m => internalCategory(m.data().category)).map(m => clean(m.data().role)).filter(Boolean))].sort() };
  }
  // The meetings `a` sees: in a published season (any, for managers), and released and
  // visible to them unless they manage the rota.
  // The meetings `a` sees: those in a published season (any, for managers). Seeing the series
  // (checked in actor) is seeing its meetings: they're hidden or released with it.
  function visibleMeetings(a, eventDocs, seasonDocs) {
    const published = new Set(seasonDocs.docs.filter(doc => a.admin || doc.data().publicationState === 'published').map(doc => doc.id));
    return eventDocs.docs.filter(doc => published.has(doc.data().seasonId));
  }
  async function seesPeople(email) {
    try { await requireAccess(email, 'people', 'view'); return true; }
    catch (e) { if (e instanceof HttpsError) return false; throw e; }
  }
  async function snapshot(request) { return snapshotOf(await actor(request, false), request); }
  // The rota page: who they are and what they see, in one call (one start-up, the roster read once).
  async function page(request) {
    const a = await actor(request, false);
    const [acc, snap] = await Promise.all([accessOf(a), snapshotOf(a, request)]);
    return { access: acc, snapshot: snap };
  }
  async function snapshotOf(a, request) {
    const pick = (id, data, keys) => Object.fromEntries([['id', id], ...keys.filter(key => data[key] !== undefined).map(key => [key, data[key]])]);
    // A project page asks only for its own talks: those slots, and none of the people.
    const projectId = clean(request.data && request.data.projectId);
    if (projectId.length > 100) error('invalid-argument', 'Invalid project.');
    const [eventDocs, slotDocs, memberDocs, membershipDocs, seasonDocs, [admins, pis]] = await Promise.all([
      seriesMeetings(a), projectId ? slots.where('projectId', '==', projectId).get() : allSlots(a),
      projectId ? { docs: [] } : rotaMembers(a), projectId ? { docs: [] } : allMembers(a),
      allSeasons(a), projectId ? [[], []] : staff(a)
    ]);
    const byEmail = new Map(membershipDocs.docs.map(d => [d.id, d.data()]));
    const bySlack = new Map(memberDocs.docs.map(d => [d.id, d.data()]));
    const published = new Set(seasonDocs.docs.filter(doc => a.admin || doc.data().publicationState === 'published').map(doc => doc.id));
    const visible = visibleMeetings(a, eventDocs, seasonDocs).map(doc => pick(doc.id, when(doc.data(), a.series),
      // `untold`, to its organisers: whom they have still to tell of a change to its slots (untoldAfter).
      ['date', 'onDate', 'seasonId', 'startTime', 'durationMinutes', 'timeZone', 'location', 'status', 'skipReason', 'origin'].concat(a.admin ? ['untold'] : [])));
    const dates = new Set(visible.map(m => m.date));
    return {
      meetings: visible,
      slots: slotDocs.docs.filter(doc => doc.data().seriesId === a.seriesId && dates.has(doc.data().meetingId)).map(doc => pick(doc.id, doc.data(),
        ['meetingId', 'date', 'slotNumber', 'slotType', 'presenterSlackId', 'legacyMemberId', 'legacyName', 'topic', 'slidesUrl', 'projectId', ...Rotas.PAPER_FIELDS, 'outcome', 'revision', 'pendingActionId', 'origin'])),
      members: projectId ? [] : a.people.filter(p => siteRole(p.email, admins, pis) || internalCategory((byEmail.get(p.email) || {}).category))
        .map(p => ({ id: p.slackId, active: !bySlack.has(p.slackId) || bySlack.get(p.slackId).active !== false })),
      seasons: seasonDocs.docs.filter(doc => published.has(doc.id)).map(doc => pick(doc.id, doc.data(), ['label', 'regularTime', 'location', 'rotationDescription', 'publicationState', 'drawn', 'told'].concat(a.admin ? ['toldFailed'] : [])))
    };
  }
  async function register(request) {
    const a = await actor(request); if (!a.eligible) error('permission-denied', 'Only BOLD-internal members and above can present.');
    await registration(a.series, a.slackId).set({ active: true, updatedAt: now(), updatedBy: a.email }, { merge: true });
    return { ok: true };
  }
  async function leave(request) {
    const a = await actor(request); if (!a.eligible) error('permission-denied', 'Only presenters can leave rota participation.');
    await registration(a.series, a.slackId).set({ active: false, updatedAt: now(), updatedBy: a.email }, { merge: true });
    return { ok: true };
  }
  async function slackCommand(body) {
    if (body.command !== '/rota' || !body.user_id) return null;
    if (body.team_id !== 'T0B7DUVFEM8') return 'This command is available only in the BOLD Slack workspace.';
    const person = await db.collection('people').doc(body.user_id).get();
    if (!person.exists) return 'Your Slack account is not yet in the BOLD.OS roster.';
    const parts = clean(body.text).toLowerCase().split(/\s+/);
    const status = await presenterStatus(body.user_id);
    if (!status.eligible) return 'Only BOLD-internal members and above can present.';
    if (parts[0] === 'leave') {
      await db.collection('groupRotaMembers').doc(body.user_id).set({ active: false, updatedAt: now(), updatedBy: 'slack:' + body.user_id }, { merge: true });
      return 'You have left future rota registration. Published assignments are unchanged.';
    }
    if (parts[0] !== 'join') return 'You are automatically in the rota pool. Use `/rota leave` to opt out or `/rota join` to resume.';
    await db.collection('groupRotaMembers').doc(body.user_id).set({ active: true, updatedAt: now(), updatedBy: 'slack:' + body.user_id }, { merge: true });
    return 'You are in the rota pool. Existing assignments have not changed.';
  }
  async function sendSwap(id, token) {
    const ref = swaps.doc(id), snap = await ref.get(); if (!snap.exists || snap.data().status !== 'pending') return;
    const s = snap.data(); const nref = notifications.doc('swap-' + id);
    const reserved = await db.runTransaction(async tx => {
      const n = await tx.get(nref);
      if (n.exists && ['sending', 'sent', 'pilot', 'uncertain'].includes(n.data().status)) return false;
      tx.set(nref, { kind: 'swap', swapId: id, status: 'sending', at: now() }); return true;
    });
    if (!reserved) return;
    try {
      const [left, right] = await Promise.all([slots.doc(s.slotId).get(), slots.doc(s.otherSlotId).get()]);
      if (!left.exists || !right.exists) throw Error('A slot is missing');
      const a = left.data(), b = right.data(), series = await slotSeries(a);
      const result = await pilotSlack(token, 'rota-swaps', 'Group meeting slot swap requests', { emails: [await recipientEmail(s.recipientSlackId)], actionsRequired: true, requireDelivery: true, suppressPilotInbox: true,
        text: Rotas.capital(series.rota.one) + ' swap: please confirm or decline.',
        blocks: [
          { type: 'section', text: { type: 'mrkdwn', text: '<@' + s.requesterSlackId + '> requests a ' + series.rota.one + ' swap: ' + a.date + ' for ' + b.date + '. Review the <' + pageUrl(series) + '|rota> before deciding.' } },
          { type: 'actions', elements: [
            { type: 'button', text: { type: 'plain_text', text: 'Confirm' }, action_id: 'rota_swap_confirm', value: id },
            { type: 'button', text: { type: 'plain_text', text: 'Decline' }, action_id: 'rota_swap_decline', value: id }
          ] }
        ] });
      const state = result.pilot ? 'pilot' : 'sent';
      await nref.set({ status: state, at: now() }, { merge: true });
      await ref.update({ notificationState: state });
    } catch (e) {
      // Slack may have accepted a request before its response was lost. Inspect
      // this record before a manual retry rather than blindly posting twice.
      const state = definite(e) ? 'failed' : 'uncertain';
      await nref.set({ status: state, error: String(e).slice(0, 300), at: now() }, { merge: true });
      await ref.update({ notificationState: state }); logger.error('Rota swap delivery ' + state, { id, error: String(e) });
    }
  }
  async function retrySwap(request) {
    const a = await actor(request), id = clean(request.data && request.data.id) || '_';
    const snap = await swaps.doc(id).get();
    if (!(await onRota(a, snap))) error('not-found', 'Swap not found.');
    if (snap.data().status !== 'pending') error('failed-precondition', 'This request is no longer pending.');
    if (snap.data().requesterSlackId !== a.slackId && !a.admin) error('permission-denied', 'This is another presenter’s request.');
    if (snap.data().notificationState !== 'failed') error('failed-precondition', 'Inspect uncertain deliveries before retrying.');
    await sendSwap(id, botToken.value());
    return { notificationState: (await swaps.doc(id).get()).data().notificationState };
  }
  // What the person who clicked is told, in place of the message's buttons.
  const SAID = {
    accepted: 'You accepted the slot. It is yours on the rota.', declined: 'You declined.', confirmed: 'Swap confirmed. The rota is updated.',
    cancelled: 'This was withdrawn.', expired: 'This has expired.', invalidated: 'The rota changed since this was sent, so nothing was changed.',
  };
  async function answer(payload, text) {
    if (!payload.response_url || !/^https:\/\/hooks\.slack\.com\//.test(payload.response_url)) return;
    try { await fetch(payload.response_url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ replace_original: true, text }) }); }
    catch (e) { logger.warn('Rota Slack answer failed', { error: String(e) }); }
  }
  async function slackAction(payload) {
    const action = (payload.actions || [])[0];
    if (!action) return false;
    const offer = ['rota_offer_accept', 'rota_offer_decline'].includes(action.action_id);
    if (!offer && !['rota_swap_confirm', 'rota_swap_decline'].includes(action.action_id)) return false;
    const by = payload.user && payload.user.id, id = String(action.value || '');
    try {
      const out = offer
        ? await finishOffer(id, action.action_id === 'rota_offer_accept' ? 'accepted' : 'declined', by)
        : await finishSwap(id, action.action_id === 'rota_swap_confirm' ? 'confirmed' : 'declined', by);
      const status = out.status;
      await answer(payload, (SAID[status] || 'Already decided: ' + status + '.') + ' <' + out.url + '|Open the rota>');
    } catch (e) {
      await answer(payload, e instanceof HttpsError ? e.message : 'That didn’t work. Try again from the rota.');
      if (!(e instanceof HttpsError)) throw e;
    }
    return true;
  }
  async function remind(token) {
    // Until the series has its page attached (the release), there is nothing to remind.
    const series = await rotaSeries().catch(e => { if (e instanceof HttpsError && e.code === 'failed-precondition') return null; throw e; });
    if (!series) return;
    if (series.hidden) return;
    const configSnap = await db.collection('groupRotaConfig').doc('current').get();
    const config = configSnap.exists ? configSnap.data() : {};
    if (!config.reminderChannelId || !config.remindersEnabled) return;
    const london = londonNow().slice(0, 10);
    const target = new Date(london + 'T12:00:00Z'); target.setUTCDate(target.getUTCDate() + 7);
    const date = target.toISOString().slice(0, 10), m = await meetingRef(series.id, date).get();
    if (!m.exists || when(m.data(), series).status !== 'scheduled') return;
    const rows = await slotsOn(series.id, date).get();
    const lines = rows.docs.map(d => d.data()).sort((a,b) => a.slotNumber - b.slotNumber).map(s => discussion(s) ? 'BOLD discussion — ' + (s.topic || 'Discussion')
      : s.presenterSlackId
      ? '<@' + s.presenterSlackId + '> — ' + (s.topic || 'Topic to come') + (s.slidesUrl ? '' : ' · please add slides: ' + link(s, series))
      : 'Open presentation slot: ' + link(s, series));
    const ref = notifications.doc('reminder-' + date + '-' + config.reminderChannelId);
    const reserved = await db.runTransaction(async tx => {
      const old = await tx.get(ref); if (old.exists) return false;
      tx.create(ref, { kind: 'reminder', date, channel: config.reminderChannelId, status: 'sending', at: now() }); return true;
    });
    if (!reserved) return;
    try {
      const posted = await pilotSlack(token, 'rota-reminders', 'Group meeting rota reminders', { channel: config.reminderChannelId, requireDelivery: true, text: 'Next Monday’s group meeting (' + date + ')\n' + lines.join('\n') + '\n' + pageUrl(series) });
      await ref.update({ status: posted.pilot ? 'pilot' : 'sent', at: now() });
    } catch (e) { await ref.update({ status: 'uncertain', error: String(e).slice(0,300), at: now() }); logger.error('Rota reminder uncertain', { date, error: String(e) }); }
  }
  return {
    groupRotaAccess: onCall(access), groupRotaSnapshot: onCall(snapshot), groupRotaPage: onCall(page), groupRotaRegister: onCall(register), groupRotaLeave: onCall(leave),
    groupRotaEdit: onCall(details), groupRotaClaim: onCall(claim), groupRotaRecuse: onCall({ secrets: [botToken] }, recuse),
    groupRotaRequestSwap: onCall({ secrets: [botToken] }, async request => { const result = await requestSwap(request); await sendSwap(result.id, botToken.value()); return { id: result.id, notificationState: (await swaps.doc(result.id).get()).data().notificationState }; }),
    groupRotaRetrySwap: onCall({ secrets: [botToken] }, retrySwap),
    groupRotaCancelSwap: onCall(cancelSwap), groupRotaOutcome: onCall(outcome),
    groupRotaOfferShort: onCall({ secrets: [botToken] }, offerSlot), groupRotaCancelOffer: onCall(cancelOffer), groupRotaAnswerOffer: onCall(answerOffer),
    groupRotaAssign: onCall({ secrets: [botToken] }, assign), groupRotaTellAssigned: onCall({ secrets: [botToken] }, tellPending), groupRotaSaveMeeting: onCall(saveMeeting), groupRotaSaveSeason: onCall(saveSeason), groupRotaConfigureSlot: onCall(configureSlot),
    groupRotaMove: onCall(move), groupRotaPool: onCall(pool), groupRotaAsk: onCall({ secrets: [botToken] }, ask), groupRotaShift: onCall(shift), groupRotaDraft: onCall({ secrets: [botToken], timeoutSeconds: 300 }, draft),
    // The week before a meeting: Monday at 09:00 its presenter is asked for their paper; Wednesday and Friday at 12:00, reminded (turns).
    groupRotaTurns: onSchedule({ schedule: '0 9 * * 1', timeZone: 'Europe/London', secrets: [botToken] }, async () => turns()),
    groupRotaTurnReminders: onSchedule({ schedule: '0 12 * * 3,5', timeZone: 'Europe/London', secrets: [botToken] }, async () => turns()),
    groupRotaCreateSlot: onCall(createSlot), groupRotaDeleteSlot: onCall({ secrets: [botToken] }, deleteSlot), groupRotaDeleteMeeting: onCall(deleteMeeting),
    groupRotaReminder: onSchedule({ schedule: '0 14 * * 1', timeZone: 'Europe/London', secrets: [botToken] }, async () => remind(botToken.value())),
    groupRotaExpireSwaps: onSchedule({ schedule: 'every 30 minutes', timeZone: 'Europe/London' }, async () => {
      const due = await swaps.where('status', '==', 'pending').where('expiresAt', '<=', now()).get();
      for (const s of due.docs) await finishSwap(s.id, 'expired', s.data().recipientSlackId);
      const oldOffers = await offers.where('status', '==', 'pending').where('expiresAt', '<=', now()).get();
      for (const o of oldOffers.docs) await finishOffer(o.id, 'expired', o.data().recipientSlackId);
    }),
    slackAction, slackCommand, offerWork, _internal: { upcoming, packageOf, url, turns }
  };
};
