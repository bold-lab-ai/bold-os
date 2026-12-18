'use strict';
// Page owners, the server's part (functions/page-owners.js says what they are): who owns the pages a proposed change or
// a pull request changes, and asking them to review it.
//   branches/{id}.owners: [{ email, name, slackId, pages }], the owners asked to review it (index.js onBranchWritten tells them)
//   pullOwners/{number}: { sha, ownersAt, asked: [email] }, the owners asked on a pull request of the site's, once each
//   settings/pageOwners: { owners, updatedAt, updatedBy }; settings/pageOwnerPulls: { from }, the first look at them
const O = require('./page-owners');
const REPO = 'bold-os', WAIT = 8000;
const PAGE = /^page:[a-z0-9-]{1,80}\.html$/, SLACK_ID = /^U[A-Z0-9]{2,20}$/, MAX = 10;

module.exports = function pageOwnerJobs({ db, logger, access, accessLib, branchLib, isFullWrite, githubApp, org, siteUrl, deliver, projectCards, projectIdOf, isPastPaper, fetchImpl }){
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
  // Who submitted a project or a problem, as its owners: [{ slackId, name }] (nobody once they've left BOLD).
  async function submitterOf(key){
    const [kind, id] = key.split('/');
    let person = null;
    if (kind === 'projects') {
      const card = (await projectCards(id))[0], email = String((card && card.data.submittedBy && card.data.submittedBy.email) || '').toLowerCase();
      person = email ? await personAt(email) : null;
    } else {
      const s = await db.collection('problemBank').doc(id).get(), d = (s.exists && s.data()) || {};
      person = (d.createdBy && await personAt(String(d.createdBy).toLowerCase())) || (d.owner_id && await personOf(d.owner_id)) || null;
    }
    return person ? [{ slackId: person.slackId, name: person.name }] : [];
  }
  // The owners set, and `key`'s submitter where it's a project or a problem nobody was set on.
  async function withDefault(owners, key){ return O.isThing(key) && !O.own(owners, key).length ? Object.assign({}, owners, { [key]: await submitterOf(key) }) : owners; }
  // A project or a problem is shown to whoever sees it: Projects' View or being on it; the Problem Bank's.
  async function sees(email, key){
    const [kind, id] = String(key).split('/');
    if (kind === 'problemBank') return access.can(email, 'problem-bank', 'view');
    if (kind !== 'projects' || await access.can(email, 'projects', 'view')) return true;
    const ws = await db.collection('projectWorkspaces').doc(id).get();
    return ws.exists && (ws.data().members || []).map((e) => String(e).toLowerCase()).indexOf(email) >= 0;
  }
  // Every project and problem `email` sees, with who submitted it: [{ key, area, title, href, submitter: [{ slackId, name }] }].
  async function things(email){
    const [projects, problems] = await Promise.all([access.can(email, 'projects', 'view'), access.can(email, 'problem-bank', 'view')]);
    const none = { docs: [] }, get = (on, q) => (on ? q.get() : Promise.resolve(none));
    const [people, own, cards, bank] = await Promise.all([db.collection('people').get(), get(projects, db.collection('projects')), get(projects, db.collectionGroup('cards')), get(problems, db.collection('problemBank'))]);
    const byEmail = {}, byId = {}, out = [], seen = {};
    people.docs.forEach((d) => { const p = d.data(), x = { slackId: String(p.slackId || d.id), name: String(p.name || '') }; byId[x.slackId] = x; const e = String(p.email || '').toLowerCase(); if (e && !byEmail[e]) byEmail[e] = x; });
    const who = (x) => (x ? [x] : []);
    // A project's cards (its own, and those on venues' boards), oldest first: the first says who submitted it.
    own.docs.concat(cards.docs).map((d) => ({ id: d.id, board: d.ref.parent.parent ? d.ref.parent.parent.id : '', d: d.data() })).filter((c) => !isPastPaper(c.d))
      .sort((a, b) => (a.d.createdAt || 0) - (b.d.createdAt || 0)).forEach((c) => {
        const pid = projectIdOf(c.d, c.id);
        if (seen[pid]) return;
        seen[pid] = true;
        out.push({ key: 'projects/' + pid, area: 'projects', title: c.d.title || 'Untitled', href: 'project.html#id=' + encodeURIComponent(pid) + (c.board ? '&board=' + encodeURIComponent(c.board) : ''),
          submitter: who(byEmail[String((c.d.submittedBy && c.d.submittedBy.email) || '').toLowerCase()]) });
      });
    bank.docs.forEach((s) => { const d = s.data(); if (!d.archived) out.push({ key: 'problemBank/' + s.id, area: 'problem-bank', title: d.title || 'Untitled', href: 'problem.html?problem=' + encodeURIComponent(s.id),
      submitter: who(byEmail[String(d.createdBy || '').toLowerCase()] || byId[d.owner_id]) }); });
    return out;
  }
  // Why `email` can't review a change to `pages` by `contributors` ('' if they can).
  async function cannotReview(email, pages, contributors){
    const full = await isFullWrite(email);
    return branchLib.cannotDecide({ status: 'open', pages, contributors }, email, full, full ? 'exec' : await access.groupFor(email));
  }
  // pages: [{ key, area }] → [{ email, name, slackId, pages: [key] }], each once: all of a page's owners. Those who have
  // left BOLD are passed over, for whoever owns the set if nobody's left.
  async function ownersOf(owners, pages){
    const people = {}, out = [];
    for (const p of pages){
      for (const level of O.chain(owners, p.key, p.area)){
        let any = false;
        for (const { slackId } of level.owners){
          if (!(slackId in people)) people[slackId] = await personOf(slackId);
          const who = people[slackId];
          if (!who) continue;
          any = true;
          const had = out.find((x) => x.email === who.email);
          if (had) { if (had.pages.indexOf(p.key) < 0) had.pages.push(p.key); } else out.push(Object.assign({}, who, { pages: [p.key] }));
        }
        if (any) break;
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
    if (O.isThing(key)) return (await (key.startsWith('projects/') ? projectCards(key.slice(9)).then((c) => c.length) : db.doc(key).get().then((s) => s.exists))) ? [] : null;
    if (PAGE.test(key)) return O.fileKey(key.slice(5)) === key ? [] : null;
    const [collection, slug] = key.split('/'), page = branchLib.pageKey(collection, slug);
    return page === key && (await db.doc(page).get()).exists ? [page] : null;
  }
  // Sets who owns `key`, all of them (slackIds; none: nobody of its own, its set's then) → { added, had, owners }: who's
  // new, and who had it before ([{ email, name, slackId }]). Throws { code, message }.
  // full: a PI or admin, who sets any; anyone else only where they're one of its own owners. claim: `by` becomes an
  // owner of a page, beside its own if it has any.
  async function set(key, slackIds, by, { full = true, claim = false, area = '' } = {}){
    const no = (code, message) => Object.assign(new Error(message), { code });
    const pages = await pagesUnder(String(key || ''));
    if (!pages || (claim && (key === O.SITE || /^set:/.test(key)))) throw no('not-found', 'That page isn’t there.');
    const ids = (slackIds || []).map(String).filter((x, i, all) => all.indexOf(x) === i);
    if (ids.length > MAX) throw no('invalid-argument', 'A page has ' + MAX + ' owners at most.');
    const r = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref), owners = Object.assign({}, (s.exists && s.data().owners) || {}), now = await withDefault(owners, key), was = O.own(now, key);
      const had = await ownersOf(now, [{ key, area }]), mine = (await Promise.all(was.map((o) => personOf(o.slackId)))).filter(Boolean);
      if (!claim && !full && !mine.some((p) => p.email === by)) throw no('permission-denied', 'Only its own owners, PIs and admins can change who owns it.');
      if (claim && O.isThing(key) && mine.some((p) => p.email !== by)) throw no('failed-precondition', O.names(mine.map((p) => p.name)) + (mine.length > 1 ? ' own' : ' owns') + ' it: ask to be added.');
      const me = claim ? await personAt(by) : null;
      if (claim && !me) throw no('failed-precondition', 'You aren’t on People yet: ask a PI or admin.');
      const next = claim ? mine.filter((p) => p.email !== by).concat([me]) : [], added = [];
      if (next.length > MAX) throw no('failed-precondition', 'It has ' + MAX + ' owners already.');
      if (!claim) for (const id of ids){
        const who = SLACK_ID.test(id) ? await personOf(id) : null;
        if (who) next.push(who); else if (!was.some((o) => o.slackId === id)) throw no('failed-precondition', 'They aren’t in BOLD.');
      }
      for (const who of next){
        if (mine.some((p) => p.email === who.email)) continue;
        // Nobody reviews changes to a project or a problem: anyone in BOLD can own one they're given.
        const why = O.isThing(key) && !claim ? '' : await cannotReview(who.email, pages, []);
        if (why) throw no(claim ? 'permission-denied' : 'failed-precondition', (claim ? 'You can’t own it, as you' : (who.name || 'They') + ' can’t own it, as they') + ' couldn’t review it: ' + why.charAt(0).toLowerCase() + why.slice(1));
        added.push(who);
      }
      if (next.length) owners[key] = next.map((p) => ({ slackId: p.slackId, name: p.name })); else delete owners[key];
      tx.set(ref, { owners, updatedAt: Date.now(), updatedBy: by });
      return { added, had, owners };
    });
    if (O.isThing(key)) return r;
    // What's open already is asked about too.
    for (const d of (await db.collection('branches').where('status', 'in', ['open', 'draft']).get()).docs)
      await sync(d.id, r.owners).catch((err) => logger.warn('page owners: an open change’s owners couldn’t be set', { id: d.id, error: String((err && err.message) || err) }));
    return r;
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
  return { read, withDefault, submitterOf, sees, things, ownersOf, personAt, forBranch, sync, set, pulls };
};
