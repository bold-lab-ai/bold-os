'use strict';
// Adding to the lists of BOLD.OS (functions/collections.js): an event, a guide, a server… Whatever is added is on its
// list at once, on probation: PROBATION_DAYS in which anyone BOLD-internal who didn't add it can keep it (its probation
// ends) or object, with a reason (it comes off the list; whoever added it hears why, and can fix it and add it again).
// Nobody objecting, it stays: the days run out by themselves, no job ends them. Something that starts hidden (an event)
// starts its days as it's released, when people can see it.
//
// On an item: probation { at, by: its adder's name, why, until (ms; none until it's released) }, gone once it's kept.
// Off the list: listRemoved/{id} { store, id, title, by, data, reason, objectedBy, at }, read by whoever added it and PIs
// and admins. Only listItems adds (firestore.rules), so nothing skips its probation, PIs' and admins' own included.

const lists = require('./collections');
const via = require('./agent-via');
const { validateServer } = require('./gpu-model');
const DAY = 86400000, MAX_REASON = 1000;

// Pure: where a new item's probation stands as it's made: hidden, its days wait for its release.
const starts = (hidden, now, name, why) => Object.assign({ at: now, by: name, why: String(why || '').trim().slice(0, 2000) }, hidden ? {} : { until: now + lists.PROBATION_DAYS * DAY });
// Pure: an event or series just released, its days start now → its probation to save, or null.
const release = (x, now) => x && x.probation && !x.probation.until ? Object.assign({}, x.probation, { until: now + lists.PROBATION_DAYS * DAY }) : null;
// Pure: why this person can't keep or object to item `x`, or ''.
function cannotJudge(x, email, full, group, now){
  if (x.probation && !x.probation.until) return 'It isn’t released yet: its probation starts then.';
  if (!lists.onProbation(x, now)) return 'Its probation is over.';
  if (!full && ['internal', 'staff', 'exec'].indexOf(group) < 0) return 'Only BOLD-internal members, PIs and admins can do this.';
  if (String(x.createdBy || '').toLowerCase() === email) return 'You added it: someone else keeps it or objects.';
  return '';
}

module.exports = function listItems({ db, HttpsError, onCall, logger, access, signedInEmail, isFullWrite, rolesEmails, deliver, series, FieldValue, SITE_URL, secrets }){
  const bad = (m) => new HttpsError('invalid-argument', m);
  const href = (e, x, id) => SITE_URL + (/^[a-z0-9-]+\.html/.test((x && x.page) || '') ? x.page : e.store.open + encodeURIComponent(id));
  const entry = (store) => { const e = lists.of(String(store || '')); if (!e) throw bad('That isn’t one of the lists.'); return e; };
  const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' });
  const title = (x, id) => String(x.title || x.name || id);

  // An item as given, checked as its list needs → { id, value, made (what it starts with besides) }; throws.
  async function checked(e, d, email){
    const s = e.store.store, ok = (r) => { if (r.error) throw bad(r.error); return r.value; };
    const tail = () => '-' + Math.random().toString(16).slice(2, 8);
    if (s === 'eventSeries') { const v = await series().newSeries(d.after, email); return { id: (lists.slugify(v.title) || 'event') + tail(), value: v, made: { hidden: true, joined: [] } }; }
    if (s === 'events') { const v = ok(lists.checkEvent(d.after)); return { id: (lists.slugify(v.title) || 'event') + tail(), value: v, made: { hidden: true } }; }
    if (s === 'guides') {
      const v = ok(lists.checkGuide(d.after)), id = String(d.id || '');
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || id.length > 60) throw bad('Its name can only have lowercase letters, numbers and single hyphens.');
      v.parts = v.parts.map((p) => Object.assign(p, { changedBy: email }));
      return { id, value: v, made: {} };
    }
    if (s === 'gpuServers') { const c = validateServer(Object.assign({}, d.after, { id: d.id || (d.after || {}).id })); if (!c.ok) throw bad(c.error); return { id: c.id, value: c.data, made: {} }; }
    const v = ok(lists.check(e.def, d.after)), stem = lists.slugify(v.title);
    if (!stem) throw bad('Give it a title with letters or numbers in it.');
    return { id: stem, value: v, made: {}, next: (n) => stem + '-' + n };
  }

  // Its versions, for the lists with the shared pages: written with each change, as only this changes them (index.js
  // listVersionOps, as for an accepted proposal). The others' are their collection's own (recordVersions).
  function version(batch, ref, data, kind, by, note){
    const v = ref.collection('versions').doc(), brief = { at: Date.now(), by, note: note || '', kind, proposedBy: null, ...via.field() };
    batch.set(v, Object.assign({ data }, brief));
    batch.set(db.collection('changelog').doc(v.id), Object.assign({ collection: ref.parent.id, docId: ref.id, title: title(data, ref.id) }, brief));
  }

  // Its days have started: the PIs and admins hear, as whoever can object should know there's something to look at.
  async function tellStarted(store, id, x){
    const e = lists.of(store), by = String(x.createdBy || '').toLowerCase();
    const staff = (await rolesEmails('pis')).concat(await rolesEmails('admins')).map((m) => String(m).toLowerCase()).filter((m) => m !== by);
    await deliver(staff, { text: '🌱 ' + ((x.probation || {}).by || 'Someone') + ' added ' + lists.an(e.store.one) + ': ' + title(x, id) + '. It’s on probation until ' + day(x.probation.until) + ': keep it, or object, on its page.',
      href: href(e, x, id), feature: 'list-added', source: store + '/' + id, about: title(x, id) });
  }

  const call = onCall({ secrets, timeoutSeconds: 120 }, async (request) => {
    const email = signedInEmail(request).toLowerCase(), name = String(request.auth.token.name || ''), d = request.data || {}, now = Date.now();
    const e = entry(d.store), store = e.store.store, me = { email, name };
    if (d.action === 'add') {
      await access.requireAccess(email, e.def.area, 'edit');
      const c = await checked(e, d, email);
      const data = Object.assign({}, c.value, c.made, e.store.id ? { [e.store.id]: c.id } : {},
        { createdAt: now, createdBy: email, updatedAt: now, updatedBy: email, probation: starts(!!c.made.hidden, now, name, d.why) }, via.field());
      let id = c.id;
      for (let n = 2; ; n++) {
        if (e.store.id) data[e.store.id] = id;
        const ref = db.collection(store).doc(id), batch = db.batch();
        batch.create(ref, data);
        if (e.def.own) version(batch, ref, data, 'created', me, '');
        try { await batch.commit(); break; }
        catch (err) {
          if (err.code !== 6) throw err;   // ALREADY_EXISTS
          if (!c.next || n > 50) throw new HttpsError('already-exists', 'There’s already ' + lists.an(e.store.one) + ' called ' + id + '.');
          id = c.next(n);
        }
      }
      // What it was before someone objected to it: added again, it's done with.
      if (/^[A-Za-z0-9]{1,40}$/.test(String(d.again || ''))) {
        const r = db.collection('listRemoved').doc(d.again), s = await r.get();
        if (s.exists && s.data().by.email === email && s.data().store === store) await r.delete();
      }
      const told = store === 'eventSeries' ? series().tellOrganisers(id, email, name || email.split('@')[0]) : data.probation.until ? tellStarted(store, id, data) : null;
      await Promise.resolve(told).catch((err) => logger.warn('Telling of a new item failed', { store, id, error: String(err && err.message || err) }));
      return { id, href: href(e, data, id).slice(SITE_URL.length) };
    }

    const id = String(d.id || '');
    if (!/^[a-z0-9_-]{1,80}$/.test(id)) throw bad('Which one?');
    const ref = db.collection(store).doc(id), snap = await ref.get(), x = snap.exists ? snap.data() : null;
    if (!x) throw new HttpsError('not-found', 'It isn’t on the list any more.');
    const full = await isFullWrite(email);

    if (d.action === 'keep' || d.action === 'object') {
      await access.requireAccess(email, e.def.area, 'view');
      const why = cannotJudge(x, email, full, full ? 'exec' : await access.groupFor(email), now);
      if (why) throw new HttpsError('permission-denied', why);
      const adder = String(x.createdBy || '').toLowerCase();
      const tell = (text, feature, to) => Promise.resolve(deliver([adder], { text, href: to || href(e, x, id), feature, source: store + '/' + id, about: title(x, id) }))
        .catch((err) => logger.warn('Telling whoever added it failed', { store, id, error: String(err && err.message || err) }));
      if (d.action === 'keep') {
        await ref.update({ probation: FieldValue.delete() });
        await tell('✅ ' + (name || 'Someone') + ' kept your ' + e.store.one + ', ' + title(x, id) + ': it’s no longer on probation.', 'probation-kept');
        return { ok: true };
      }
      const reason = String(d.reason || '').trim().slice(0, MAX_REASON);
      if (!reason) throw bad('Say why, for whoever added it.');
      const kept = db.collection('listRemoved').doc(), data = Object.assign({}, x);
      // A series' Google Calendar event is cancelled with it: it's made again if it's added again.
      ['probation', 'telemetry', 'eventId', 'eventLink', 'meetUrl', 'guests', 'joined'].forEach((k) => { delete data[k]; });
      await kept.set({ store, id, title: title(x, id), by: { email: adder, name: (x.probation || {}).by || '' }, data, reason, objectedBy: me, at: now });
      try {
        if (store === 'eventSeries') await series().removeSeries(id);
        else {
          // Its history credits whoever took it off.
          if (store === 'guides') await ref.update({ updatedBy: email, updatedAt: now, changeNote: 'Objected to while on probation' });
          const batch = db.batch();
          batch.delete(ref);
          if (e.def.own) version(batch, ref, x, 'deleted', me, 'Objected to while on probation');
          await batch.commit();
        }
      } catch (err) { await kept.delete(); throw err; }
      await tell('✋ ' + (name || 'Someone') + ' objected to your ' + e.store.one + ', ' + title(x, id) + ', so it’s off the list: “' + reason + '” You can fix it and add it again.', 'probation-objected',
        SITE_URL + e.def.page + '#probation');
      return { ok: true };
    }

    // An item of a list with the shared pages: whoever added it, and PIs and admins, change and remove it at once;
    // anyone else proposes it (branchCommit).
    if (d.action === 'save' || d.action === 'remove') {
      if (!e.def.own) throw bad('It’s changed on its own page.');
      await access.requireAccess(email, e.def.area, 'edit');
      if (!full && String(x.createdBy || '').toLowerCase() !== email) throw new HttpsError('permission-denied', 'Only whoever added it, PIs and admins change it at once: propose a change instead.');
      const batch = db.batch(), note = String(d.note || '').trim().slice(0, 300);
      if (d.action === 'remove') { batch.delete(ref); version(batch, ref, x, 'deleted', me, note); }
      else {
        const r = lists.check(e.def, d.after);
        if (r.error) throw bad(r.error);
        const up = Object.assign(r.value, { updatedAt: now, updatedBy: email, changeNote: note });
        batch.update(ref, up); version(batch, ref, Object.assign({}, x, up), 'edited', me, note);
      }
      await batch.commit();
      return { ok: true };
    }
    throw bad('Unknown action.');
  });
  return { listItems: call, release, tellStarted, starts };
};
Object.assign(module.exports, { starts, release, cannotJudge });
