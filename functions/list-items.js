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

module.exports = function listItems({ db, HttpsError, onCall, logger, access, signedInEmail, isFullWrite, rolesEmails, deliver, series, files, FieldValue, SITE_URL, secrets }){
  const bad = (m) => new HttpsError('invalid-argument', m);
  const itemKinds = require('./item-kinds')({ db, access, series, FieldValue });
  const entry = (store) => { const k = itemKinds.of(store); if (!k) throw bad('That isn’t one of the lists.'); return k; };
  const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' });

  // Its versions, for the lists with the shared pages: written with each change, as only this changes them (index.js
  // listVersionOps, as for an accepted proposal). The others' are their collection's own (recordVersions).
  function version(batch, ref, data, kind, by, note){
    data = Object.assign({}, data);
    entry(ref.parent.id).live.forEach((k) => { delete data[k]; });
    const v = ref.collection('versions').doc(), brief = { at: Date.now(), by, note: note || '', kind, proposedBy: null };
    batch.set(v, Object.assign({ data }, brief));
    if (entry(ref.parent.id).open(data)) batch.set(db.collection('changelog').doc(v.id), Object.assign({ collection: ref.parent.id, docId: ref.id, title: entry(ref.parent.id).title(data, ref.id) }, brief));
  }

  // A list's items in the order set by hand, those without a place last, by title.
  async function ordered(store){
    const of = (s) => s.data().order || Infinity, name = (s) => entry(store).title(s.data(), s.id);
    return (await db.collection(store).get()).docs.sort((a, b) => (of(a) === of(b) ? name(a).localeCompare(name(b)) : of(a) - of(b)));
  }
  // Its days have started: the PIs and admins hear, as whoever can object should know there's something to look at.
  async function tellStarted(store, id, x){
    const e = entry(store), by = String(x.createdBy || '').toLowerCase();
    const staff = (await rolesEmails('pis')).concat(await rolesEmails('admins')).map((m) => String(m).toLowerCase()).filter((m) => m !== by);
    await deliver(staff, { text: '🌱 ' + ((x.probation || {}).by || 'Someone') + ' added ' + lists.an(e.store.one) + ': ' + e.title(x, id) + '. It’s on probation until ' + day(x.probation.until) + ': keep it, or object, on its page.',
      href: SITE_URL + e.href(x, id), feature: 'list-added', source: store + '/' + id, about: e.title(x, id) });
  }

  const call = onCall({ secrets, timeoutSeconds: 120, memory: '512MiB' }, async (request) => {
    const email = signedInEmail(request).toLowerCase(), name = String(request.auth.token.name || ''), d = request.data || {}, now = Date.now();
    const e = entry(d.store), store = e.store.store, me = { email, name };
    if (d.action === 'add') {
      await access.requireAccess(email, e.def.area, 'edit');
      const no = e.cannotAdd(email, await isFullWrite(email));
      if (no) throw new HttpsError('permission-denied', no);
      const c = await e.checked(d, email);
      if (c.error) throw bad(c.error);
      const data = Object.assign({}, c.value, c.made, e.store.id ? { [e.store.id]: c.id } : {},
        { createdAt: now, createdBy: email, updatedAt: now, updatedBy: email, probation: starts(!!c.made.hidden, now, name, d.why) });
      if (e.def.sort === 'order') data.order = (await ordered(store)).length + 1;   // last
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
      await Promise.all([e.added(id, data, me), data.probation.until ? tellStarted(store, id, data) : null]).catch((err) => logger.warn('Telling of a new item failed', { store, id, error: String(err && err.message || err) }));
      return { id, href: e.href(data, id) };
    }

    const id = String(d.id || '');
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw bad('Which one?');
    const ref = db.collection(store).doc(id), snap = await ref.get(), x = snap.exists ? snap.data() : null;
    if (!x) throw new HttpsError('not-found', 'It isn’t on the list any more.');
    const full = await isFullWrite(email);

    if (d.action === 'keep' || d.action === 'object') {
      if (!(await e.visible(email, x, full))) throw new HttpsError('permission-denied', 'You can’t see it.');
      const why = cannotJudge(x, email, full, full ? 'exec' : await access.groupFor(email), now);
      if (why) throw new HttpsError('permission-denied', why);
      const adder = String(x.createdBy || '').toLowerCase();
      const tell = (text, feature, to) => Promise.resolve(deliver([adder], { text, href: to || SITE_URL + e.href(x, id), feature, source: store + '/' + id, about: e.title(x, id) }))
        .catch((err) => logger.warn('Telling whoever added it failed', { store, id, error: String(err && err.message || err) }));
      if (d.action === 'keep') {
        await ref.update({ probation: FieldValue.delete() });
        await tell('✅ ' + (name || 'Someone') + ' kept your ' + e.store.one + ', ' + e.title(x, id) + ': it’s no longer on probation.', 'probation-kept');
        return { ok: true };
      }
      const reason = String(d.reason || '').trim().slice(0, MAX_REASON);
      if (!reason) throw bad('Say why, for whoever added it.');
      const kept = db.collection('listRemoved').doc(), data = Object.assign({}, x);
      e.passing.forEach((k) => { delete data[k]; });
      await kept.set({ store, id, title: e.title(x, id), by: { email: adder, name: (x.probation || {}).by || '' }, data, reason, objectedBy: me, at: now });
      try {
        if (!(await e.remove(id, x))) {
          const credit = e.credit(email, now, 'Objected to while on probation'), batch = db.batch();
          if (credit) await ref.update(credit);
          batch.delete(ref);
          if (e.def.own && !e.def.tracked) version(batch, ref, x, 'deleted', me, 'Objected to while on probation');
          await batch.commit();
          if (e.files.length) await files.forget(x, e.files);
        }
      } catch (err) { await kept.delete(); throw err; }
      await tell('✋ ' + (name || 'Someone') + ' objected to your ' + e.store.one + ', ' + e.title(x, id) + ', so it’s off the list: “' + reason + '” You can fix it and add it again.', 'probation-objected',
        SITE_URL + e.def.page + '#probation');
      return { ok: true };
    }

    // Its file (a `file` field): a link to it for whoever sees it; put there or taken off by whoever changes it.
    if (d.action === 'link' || d.action === 'upload' || d.action === 'unfile') {
      const field = String(d.field || '');
      if (e.files.indexOf(field) < 0) throw bad('It has no such file.');
      if (!(await e.visible(email, x, full))) throw new HttpsError('permission-denied', 'You can’t see it.');
      const no = d.action === 'link' ? '' : await e.cannotChange(x, email, full);
      if (no) throw new HttpsError('permission-denied', no);
      if (d.action !== 'link') await access.requireAccess(email, e.def.area, 'edit');
      try {
        if (d.action === 'link') return await files.link(store, id, field);
        if (d.action === 'unfile') return await files.remove(store, id, field, me);
        return await files.upload(store, id, field, d.name, d.file, me);
      } catch (err) { if (err && err.deskCode) throw new HttpsError(err.deskCode, err.message); throw err; }
    }
    // Something only its kind does (item-kinds.js `acts`): a server's manual status.
    if (d.action === 'act') {
      const act = Object.prototype.hasOwnProperty.call(e.acts, String(d.act)) && e.acts[d.act];
      if (!act) throw bad('Unknown action.');
      await access.requireAccess(email, e.def.area, 'edit');
      const no = await e.cannotChange(x, email, full);
      if (no) throw new HttpsError('permission-denied', no);
      const set = act(x, d, now, email);
      if (set.error) throw bad(set.error);
      await ref.update(Object.assign(set, { updatedAt: now, updatedBy: email }));
      await e.changed(id, x);
      return { ok: true };
    }
    // Its place on a list whose order is set by hand: one up or down. All are numbered afresh, so equal or missing ones can't stick.
    if (d.action === 'move') {
      const no = e.def.sort === 'order' ? await e.cannotChange(x, email, full) : 'This list isn’t ordered by hand.';
      if (no) throw new HttpsError('permission-denied', no);
      await access.requireAccess(email, e.def.area, 'edit');
      const all = await ordered(store), i = all.findIndex((s) => s.id === id), to = i + (d.up === true ? -1 : 1);
      if (to < 0 || to >= all.length) return { ok: true };
      all.splice(to, 0, all.splice(i, 1)[0]);
      const batch = db.batch();
      all.forEach((s, k) => { if (s.data().order !== k + 1) batch.update(s.ref, { order: k + 1 }); });
      await batch.commit();
      return { ok: true };
    }

    // An item of a list with the shared pages: whoever `changes` says changes and removes it at once (item-kinds.js
    // cannotChange); anyone else proposes it (branchCommit), if its list takes proposals.
    if (d.action === 'save' || d.action === 'remove') {
      if (!e.def.own) throw bad('It’s changed on its own page.');
      await access.requireAccess(email, e.def.area, 'edit');
      const no = await e.cannotChange(x, email, full);
      if (no) throw new HttpsError('permission-denied', no);
      const batch = db.batch(), note = String(d.note || '').trim().slice(0, 300);
      if (d.action === 'remove') { if (!(await e.remove(id, x))) batch.delete(ref); version(batch, ref, x, 'deleted', me, note); }
      else {
        const r = await e.changing(x, d.after, email, full);
        if (r.error) throw bad(r.error);
        const up = Object.assign(r.value, { updatedAt: now, updatedBy: email, changeNote: note });
        const gone = {}, whole = Object.assign({}, x, up);
        (r.drop || []).forEach((k) => { gone[k] = FieldValue.delete(); delete whole[k]; });
        batch.update(ref, Object.assign(gone, up)); version(batch, ref, whole, 'edited', me, note);
      }
      await batch.commit();
      if (d.action === 'save') await e.changed(id, x);
      if (d.action === 'remove' && e.files.length) await files.forget(x, e.files);
      return { ok: true };
    }
    throw bad('Unknown action.');
  });
  return { listItems: call, release, tellStarted };
};
Object.assign(module.exports, { starts, release, cannotJudge });
