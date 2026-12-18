'use strict';
// Page owners, the server's part (functions/page-owners.js says what they are): who owns the pages a proposed change or
// a pull request changes, and asking them to review it.
//   branches/{id}.owners: [{ email, name, slackId, pages }], the owners asked to review it (index.js onBranchWritten tells them)
//   pullOwners/{number}: { sha, ownersAt, asked: [email] }, the owners asked on a pull request of the site's, once each
//   settings/pageOwners: { owners, updatedAt, updatedBy }; settings/pageOwnerPulls: { from }, the first look at them
const O = require('./page-owners');
const REPO = 'bold-os', WAIT = 8000;
const PAGE = /^page:[a-z0-9-]{1,80}\.html$/, SLACK_ID = /^U[A-Z0-9]{2,20}$/;

module.exports = function pageOwnerJobs({ db, logger, access, accessLib, branchLib, isFullWrite, githubApp, org, siteUrl, deliver, fetchImpl }){
  const ref = db.collection('settings').doc('pageOwners');
  async function read(){ const s = await ref.get(), d = (s.exists && s.data()) || {}; return { owners: d.owners || {}, at: d.updatedAt || 0 }; }

  async function personOf(slackId){
    const s = await db.collection('people').where('slackId', '==', String(slackId)).limit(1).get();
    const p = s.empty ? null : s.docs[0].data(), email = String((p && p.email) || '').toLowerCase();
    return email ? { email, name: String(p.name || ''), slackId } : null;
  }
  async function personAt(email){
    const s = await db.collection('people').where('email', '==', email).limit(1).get(), p = s.empty ? null : s.docs[0].data();
    return p ? { email, name: String(p.name || ''), slackId: String(p.slackId || s.docs[0].id) } : null;
  }
  // Why `email` can't review a change to `pages` by `contributors` ('' if they can).
  async function cannotReview(email, pages, contributors){
    const full = await isFullWrite(email);
    return branchLib.cannotDecide({ status: 'open', pages, contributors }, email, full, full ? 'exec' : await access.groupFor(email));
  }
  // pages: [{ key, area }] → [{ email, name, slackId, pages: [key] }], each once. Someone who has left BOLD is passed
  // over for whoever owns the set.
  async function ownersOf(owners, pages){
    const people = {}, out = [];
    for (const p of pages){
      for (const { owner } of O.chain(owners, p.key, p.area)){
        if (!(owner.slackId in people)) people[owner.slackId] = await personOf(owner.slackId);
        const who = people[owner.slackId];
        if (!who) continue;
        const had = out.find((x) => x.email === who.email);
        if (had) { if (had.pages.indexOf(p.key) < 0) had.pages.push(p.key); } else out.push(Object.assign({}, who, { pages: [p.key] }));
        break;
      }
    }
    return out;
  }
  // The owners to ask to review branch b ({ pages, contributors }): not who committed to it, nor who can't decide it.
  async function forBranch(b, given){
    const owners = given || (await read()).owners, pages = b.pages || [];
    const all = await ownersOf(owners, pages.map((p) => ({ key: p, area: branchLib.areaOf(p, accessLib.guideArea) })));
    const can = await Promise.all(all.map((x) => cannotReview(x.email, pages, b.contributors || [])));
    return all.filter((x, i) => !can[i]);
  }
  // A branch's owners as its pages and who has committed to it are now.
  async function sync(id, given){
    const bref = db.collection('branches').doc(id);
    await db.runTransaction(async (tx) => {
      const s = await tx.get(bref), b = s.exists ? s.data() : null;
      if (!branchLib.isOpen(b)) return;
      const owners = await forBranch(b, given);
      if (JSON.stringify(owners) !== JSON.stringify(b.owners || [])) tx.update(bref, { owners });
    });
  }

  // Pure but for the document it looks for: what `key` is, or why it can't have an owner.
  async function pagesUnder(key){
    if (key === O.SITE) return [];
    if (/^set:/.test(key)) {
      const area = key.slice(4);
      if (!accessLib.PAGES.some((p) => p[0] === area)) return null;
      return area === 'boldiquette' ? ['handbook/boldiquette'] : [];
    }
    if (PAGE.test(key)) return O.fileKey(key.slice(5)) === key ? [] : null;
    const [collection, slug] = key.split('/'), page = branchLib.pageKey(collection, slug);
    return page === key && (await db.doc(page).get()).exists ? [page] : null;
  }
  // Sets who owns `key` (slackId '': nobody of its own, its set's then) → { before, owner }. Throws { code, message }.
  // full: a PI or admin, who sets any; anyone else hands over or gives up what's their own. claim: `by` becomes the
  // owner of a page that has none of its own (or whose owner has left BOLD).
  async function set(key, slackId, by, { full = true, claim = false } = {}){
    const no = (code, message) => Object.assign(new Error(message), { code });
    const pages = await pagesUnder(String(key || ''));
    if (!pages || (claim && (key === O.SITE || /^set:/.test(key)))) throw no('not-found', 'That page isn’t there.');
    if (!slackId && key === O.SITE) throw no('invalid-argument', 'BOLD.OS needs an owner: its pages without one of their own are theirs.');
    let who = null;
    if (claim || slackId) {
      who = claim ? await personAt(by) : SLACK_ID.test(slackId) ? await personOf(slackId) : null;
      if (!who) throw no('failed-precondition', claim ? 'You aren’t on People yet: ask a PI or admin.' : 'They aren’t in BOLD.');
      const why = await cannotReview(who.email, pages, []);
      if (why && claim) throw no('permission-denied', 'You can’t own it, as you couldn’t review it: ' + why.charAt(0).toLowerCase() + why.slice(1));
      if (why) throw no('failed-precondition', (who.name || 'They') + ' can’t own it, as they couldn’t review it: ' + why.charAt(0).toLowerCase() + why.slice(1));
    }
    const r = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref), owners = Object.assign({}, (s.exists && s.data().owners) || {}), before = owners[key] || null;
      const had = before && (claim || !full) ? await personOf(before.slackId) : null;
      if (claim && had && had.email !== by) throw no('failed-precondition', (had.name || 'Someone') + ' owns it already: they, or a PI or admin, can hand it over on Page owners.');
      if (!claim && !full && !(had && had.email === by)) throw no('permission-denied', 'Only its own owner, PIs and admins can change who owns it.');
      if (who) owners[key] = { slackId: who.slackId, name: who.name }; else delete owners[key];
      tx.set(ref, { owners, updatedAt: Date.now(), updatedBy: by });
      return { before, owners };
    });
    // What's open already is asked about too.
    for (const d of (await db.collection('branches').where('status', 'in', ['open', 'draft']).get()).docs)
      await sync(d.id, r.owners).catch((err) => logger.warn('page owners: an open change’s owners couldn’t be set', { id: d.id, error: String((err && err.message) || err) }));
    return { before: r.before, owner: who, owners: r.owners };
  }

  async function siteFiles(){
    const r = await (fetchImpl || fetch)(siteUrl + 'page-files.json', { signal: AbortSignal.timeout(WAIT) });
    if (!r.ok) throw new Error('page-files.json: HTTP ' + r.status);
    const list = (await r.json()).pages;
    if (!Array.isArray(list) || !list.length) throw new Error('page-files.json lists no pages');
    return list;
  }
  // The site's open pull requests: the owners of the pages each changes asked to review it, on GitHub, or, with no
  // GitHub account linked, on BOLD.OS. Once each, so one taken off isn't asked again; not for drafts, nor for those
  // opened before the first look.
  async function pulls(){
    const start = db.collection('settings').doc('pageOwnerPulls'), was = await start.get(), now = Date.now();
    if (!was.exists) { await start.set({ from: now }); return; }
    const from = was.data().from, { owners, at } = await read();
    if (!Object.keys(owners).length) return;
    const base = '/repos/' + org + '/' + REPO;
    const open = (await githubApp('GET', base + '/pulls?state=open&sort=created&direction=desc&per_page=100')).filter((p) => !p.draft && Date.parse(p.created_at) >= from);
    let list = null;
    for (const p of open){
      try {
        const doc = db.collection('pullOwners').doc(String(p.number)), s = await doc.get(), d = (s.exists && s.data()) || {}, asked = (d.asked || []).slice();
        if (d.sha === p.head.sha && d.ownersAt === at) continue;
        list = list || await siteFiles();
        const files = [];
        for (let n = 1; n <= 5; n++){
          const part = await githubApp('GET', base + '/pulls/' + p.number + '/files?per_page=100&page=' + n);
          part.forEach((f) => files.push(f.filename, f.previous_filename));
          if (part.length < 100) break;
        }
        const pages = O.pagesOfFiles(files.filter(Boolean), list);
        const who = (await ownersOf(owners, pages.map((x) => ({ key: O.fileKey(x.page), area: x.area })))).filter((x) => asked.indexOf(x.email) < 0);
        for (const x of who){
          const link = await db.collection('githubLinks').doc(x.email).get(), login = String((link.exists && link.data().github) || '');
          if (login && login.toLowerCase() === String((p.user && p.user.login) || '').toLowerCase()) continue;   // their own
          let onGithub = false;
          if (login) {
            try { await githubApp('POST', base + '/pulls/' + p.number + '/requested_reviewers', { reviewers: [login] }); onGithub = true; }
            catch (err) { if (err.status !== 422) throw err; }   // 422: GitHub won't have them review it (no access to the repository)
          }
          if (!onGithub) await deliver([x.email], { feature: 'review-asked', href: p.html_url,
            text: 'Pull request #' + p.number + ', “' + p.title + '”, changes a page you own: please review it on GitHub.' + (login ? '' : ' Link your GitHub account on your profile to be asked there.') });
          asked.push(x.email);
          await doc.set({ asked, at: now }, { merge: true });
        }
        await doc.set({ sha: p.head.sha, ownersAt: at, asked, at: now });
      } catch (err) { logger.warn('page owners: a pull request’s owners couldn’t be asked', { number: p.number, error: String((err && err.message) || err) }); }
    }
  }
  return { read, personOf, forBranch, sync, set, pulls };
};
