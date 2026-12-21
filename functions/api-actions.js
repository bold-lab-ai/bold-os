// ---------- BOLD.OS for agents: acting (functions/api.js) ----------
// One tool per feature of the site, each with an `action`, for tokens a PI or admin has
// let act. Each does exactly what the page does, as the token's owner:
// - what a page writes to Firestore itself is written as them under the security
//   rules (asUser: a sign-in token for them, then Firestore's REST API), so the rules
//   decide, as on the page;
// - what a page does through a callable goes through that same callable (act).
// So every check, Slack message and version-history entry is the page's own.
// Not here: the Internal Review Board (it saves whole boards at once), files
// (uploading slides) and the site's settings.
const commitmentModel = require('./project-commitment');
const makeRegisteredCard = require('./make-registered-card');
const research = require('./research-map');
const pitchModel = require('./project-pitch');

// The web app's public key (src/_data/site.js): it names the project, grants nothing.
const WEB_API_KEY = 'AIzaSyDNKEMYuV0gehbKoM2acafzVbBQL489yDY';
const FIRESTORE = 'https://firestore.googleapis.com/v1/projects/bold-d7ff2/databases/(default)/documents';

// JSON → Firestore REST values, and back.
function toValue(v){
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  return { mapValue: { fields: toFields(v) } };
}
function toFields(o){
  const out = {};
  Object.keys(o).forEach((k) => { if (o[k] !== undefined) out[k] = toValue(o[k]); });
  return out;
}

const lists = require('./collections');
const Rotas = require('./rota-kinds');
const via = require('./agent-via');
module.exports = function(ctx){
  const { db, admin, logger, httpError, act, resolve, cardOf, lab, words, fold, matches, url, isFullWrite, seesEvent, SITE_URL, fetchImpl, checkTool } = ctx;
  const doFetch = fetchImpl || fetch;

  // ---------- writing as the person, under the rules ----------
  const idTokens = {}; // email → { token, until }
  async function idTokenFor(email){
    const hit = idTokens[email];
    if (hit && hit.until > Date.now()) return hit.token;
    let custom;
    try {
      const user = await admin.auth().getUserByEmail(email);
      custom = await admin.auth().createCustomToken(user.uid);
    } catch (err) {
      logger.error('asUser: no sign-in token', { error: String(err.message || err) });
      throw httpError(503, 'BOLD.OS can’t act as you yet: its server needs permission to sign in for people (an admin grants it the Service Account Token Creator role).');
    }
    const r = await doFetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=' + WEB_API_KEY, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: custom, returnSecureToken: true }),
    });
    const j = await r.json();
    if (!r.ok || !j.idToken) { logger.error('asUser: sign-in failed', { error: JSON.stringify(j).slice(0, 300) }); throw httpError(503, 'BOLD.OS couldn’t sign in as you — try again.'); }
    idTokens[email] = { token: j.idToken, until: Date.now() + 50 * 60000 };
    return j.idToken;
  }
  // A Firestore write as `who`: create (auto id, or `id`), set (replace), update (these
  // fields of an existing document) or delete. → the document's id.
  async function asUser(who, op, docPath, data, id){
    const token = await idTokenFor(who.email);
    // By an agent: what's written says so.
    if (data) data = Object.assign({}, data, via.on(docPath, op, data));
    let endpoint = FIRESTORE + '/' + docPath, method = 'PATCH', body = null;
    if (op === 'create') { method = 'POST'; if (id) endpoint += '?documentId=' + encodeURIComponent(id); body = { fields: toFields(data) }; }
    else if (op === 'set') body = { fields: toFields(data) };
    else if (op === 'update') {
      endpoint += '?' + Object.keys(data).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&') + '&currentDocument.exists=true';
      body = { fields: toFields(data) };
    } else if (op === 'delete') method = 'DELETE';
    const r = await doFetch(endpoint, { method, headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (r.ok) {
      const j = method === 'DELETE' ? {} : await r.json(), made = j.name ? j.name.split('/').pop() : docPath.split('/').pop();
      return made;
    }
    const j = await r.json().catch(() => ({}));
    const status = (j.error && j.error.status) || '';
    if (status === 'PERMISSION_DENIED') throw httpError(403, 'BOLD.OS’s rules don’t let you do that (as on the page).');
    if (status === 'NOT_FOUND') throw httpError(404, 'That isn’t there any more.');
    if (status === 'ALREADY_EXISTS') throw httpError(409, 'That already exists.');
    logger.error('asUser: write failed', { op, docPath, status: r.status, error: JSON.stringify(j).slice(0, 300) });
    throw httpError(400, 'That didn’t work: ' + ((j.error && j.error.message) || r.status));
  }

  const need = (v, what) => { if (v === undefined || v === null || String(v).trim() === '') throw httpError(400, 'Give ' + what + '.'); return typeof v === 'string' ? v.trim() : v; };
  const http = (u) => { if (u && !/^https?:\/\/\S+$/.test(u)) throw httpError(400, 'Links start with https://: ' + u); return u || ''; };
  const iso = (d, what) => { if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw httpError(400, 'Give ' + what + ' as YYYY-MM-DD.'); return d || ''; };
  const ACTIONS = (list) => ({ type: 'string', enum: list });
  const nameOfMe = (who) => who.name || who.email;

  // ---------- the BOLDiquette and the guides: a page ----------
  // page: 'boldiquette' or a guide's slug → { col, slug, ref, data }.
  async function pageOf(page){
    const p = String(page || '').trim();
    if (!/^[a-z0-9-]{1,80}$/.test(p)) throw httpError(400, 'Give the page: "boldiquette" or a guide’s slug (from search or read_page).');
    const col = p === 'boldiquette' ? 'handbook' : 'guides';
    const snap = await db.collection(col).doc(p).get();
    if (!snap.exists) throw httpError(404, 'No page “' + p + '”.');
    return { col, slug: p, data: snap.data(), href: p === 'boldiquette' ? 'boldiquette.html' : 'guide.html?guide=' + encodeURIComponent(p) };
  }
  function partOf(pg, partId){
    const part = (pg.data.parts || []).find((x) => x.id === partId);
    if (!part) throw httpError(404, 'No part “' + partId + '” on that page: read_page lists them.');
    return part;
  }

  async function readPage(who, a){
    const pg = await pageOf(a.page);
    const proposals = (await db.collection(pg.col).doc(pg.slug).collection('proposals').where('status', '==', 'open').get()).docs
      .map((d) => { const q = d.data(); return { id: d.id, commits: q.kind === 'batch' ? (q.changes || []).map((c) => ({ kind: c.kind, part_id: c.partId || '', note: c.note || '', by: (c.by && c.by.name) || '' })) : undefined,
        kind: q.kind, part_id: q.partId || '', title: (q.after && q.after.title) || (q.before && q.before.title) || '', note: q.note || '', by: (q.by && q.by.name) || '', url: url('proposal.html?b=' + encodeURIComponent(d.id)) }; });
    if (a.part) {
      const p = partOf(pg, String(a.part));
      return { title: pg.data.title, url: url(pg.href + '#' + (pg.col === 'guides' ? 'p-' : '') + p.id), parts: [{ id: p.id, section: p.section || '', title: p.title, body: p.body }],
        open_proposals: proposals.filter((q) => q.part_id === p.id || (q.commits || []).some((c) => c.part_id === p.id)) };
    }
    return {
      title: pg.data.title, description: pg.data.description || '', url: url(pg.href),
      parts: (pg.data.parts || []).map((p) => ({ id: p.id, section: p.section || '', title: p.title, body: p.body })),
      open_proposals: proposals,
    };
  }

  async function comments(who, a){
    const pg = await pageOf(a.page), col = pg.col + '/' + pg.slug + '/comments';
    const by = { email: who.email, name: nameOfMe(who) }, now = Date.now();
    const existing = async () => {
      const s = await db.collection(pg.col).doc(pg.slug).collection('comments').doc(need(a.comment_id, 'the comment_id')).get();
      if (!s.exists) throw httpError(404, 'No such comment.');
      return Object.assign({ id: s.id }, s.data());
    };
    const text = () => { const t = need(a.text, 'the text'); if (t.length > 2000) throw httpError(400, 'At most 2000 characters.'); return t; };
    switch (a.action) {
      case 'add': {
        const part = partOf(pg, need(a.part_id, 'the part_id')), quote = need(a.quote, 'the quote: the words in the part the comment is about');
        if (quote.length > 500) throw httpError(400, 'Quote at most 500 characters.');
        const at = part.body.indexOf(quote);
        if (at === -1) throw httpError(400, 'Quote words exactly as they are in the part’s text.');
        const id = await asUser(who, 'create', col, { partId: part.id, quote, prefix: part.body.slice(Math.max(0, at - 30), at), suffix: part.body.slice(at + quote.length, at + quote.length + 30), text: text(), by, at: now });
        return { id, url: url(pg.href + '#c=' + id) };
      }
      case 'reply': {
        const c = await existing(), root = c.parent || c.id;
        const id = await asUser(who, 'create', col, { text: text(), by, at: now, parent: root, partId: c.partId || '' });
        return { id, url: url(pg.href + '#c=' + root) };
      }
      // A proposed change's discussion is its conversation (2026-11-07): started, or added to.
      case 'on_proposal': {
        const pid = need(a.proposal_id, 'the proposal_id');
        // Its conversation: the one it had from before branches (b.talk), else the branch's own.
        const bs = await db.collection('branches').doc(pid).get(), t = bs.exists && bs.data().talk;
        const r = await act(who, 'commentConversation', { on: t && t.on ? t.on : 'branch/' + pid, text: text() });
        return Object.assign({}, r, { url: url('proposal.html?b=' + encodeURIComponent(pid)) });
      }
      // Make it a conversation (commentConversation): the whole thread, copied to Conversations; it goes on there.
      case 'to_conversation': {
        const c = await existing();
        const r = await act(who, 'commentConversation', { on: pg.col + '/' + pg.slug, id: c.parent || c.id, topicId: a.topic_id });
        return Object.assign({}, r, { url: url('conversations.html#post=' + encodeURIComponent(r.id)) });
      }
      case 'edit': { const c = await existing(); await asUser(who, 'update', col + '/' + c.id, { text: text(), editedAt: now }); return { ok: true }; }
      case 'resolve': { const c = await existing(); await asUser(who, 'update', col + '/' + c.id, { resolved: true, resolvedBy: who.email, resolvedByName: via.actor(nameOfMe(who)), resolvedAt: now }); return { ok: true }; }
      case 'delete': {
        const c = await existing();
        // A thread's first comment takes its replies with it, as on the page.
        if (!c.parent) for (const r of (await db.collection(pg.col).doc(pg.slug).collection('comments').where('parent', '==', c.id).get()).docs) await asUser(who, 'delete', col + '/' + r.id);
        await asUser(who, 'delete', col + '/' + c.id);
        return { ok: true };
      }
    }
    throw httpError(400, 'Unknown action.');
  }

  // Every change is a commit on a branch of the site (#324, functions/branches.js): on `a.branch` (an open one, by
  // its id), or on a new one opened with it. → { branch, url (its page), note }.
  async function commitAs(who, a, target, change){
    if (a.branch !== undefined && !/^[A-Za-z0-9]{1,40}$/.test(String(a.branch))) throw httpError(400, 'branch is a proposed change’s id (from read_page or the branch’s address, proposal.html?b=<id>).');
    if (a.reviewer !== undefined && !/^U[A-Z0-9]{2,20}$/.test(String(a.reviewer))) throw httpError(400, 'reviewer is a person’s Slack id (find_people: the id in their profile address, person.html?id=<id>).');
    const r = await act(who, 'branchCommit', Object.assign({ target, change }, a.branch ? { on: String(a.branch) } : {}));
    // Its preferred reviewer, asked to review it (branchMeta checks they may decide it).
    if (a.reviewer) await act(who, 'branchMeta', { id: r.id, reviewer: String(a.reviewer) });
    return { branch: r.id, number: r.num ? '#' + r.num : '', url: url('proposal.html?b=' + encodeURIComponent(r.id)),
      note: a.branch ? 'Committed to it.' : 'Opened a proposed change with it, on its own page: commit more to it with branch "' + r.id + '"; someone BOLD-internal who hasn’t committed to it (a PI or admin, for the BOLDiquette) accepts or declines it; with no decision it’s accepted by itself 7 days after its last commit (one of Jude’s prompts never is: it waits).' };
  }
  // Withdraw, accept or decline a proposed change (a branch), by its id (proposal_id).
  async function decideBranchAs(who, a){
    const id = need(a.proposal_id || a.branch, 'the proposal_id: the proposed change’s id');
    if (!/^[A-Za-z0-9]{1,40}$/.test(String(id))) throw httpError(400, 'No such proposed change.');
    if (a.action === 'withdraw') return act(who, 'branchMeta', { id, withdraw: true });
    if (a.action === 'accept' || a.action === 'decline') {
      const s = await db.collection('branches').doc(id).get();
      if (!s.exists) throw httpError(404, 'No such proposed change.');
      return act(who, 'decideBranch', { id, accept: a.action === 'accept', editedAt: s.data().editedAt || s.data().at || 0 });
    }
    throw httpError(400, 'Unknown action.');
  }

  // A skill's proposed change (kind 'skill', as pages/skill.js makes it): its title,
  // description, instructions and files after the change, from what's given.
  const SKILL_CONTENT = ['title', 'description', 'body', 'files'];
  async function skillProposals(who, a, name){
    const snap = await db.collection('skills').doc(name).get();
    if (!snap.exists) return newSkill(who, a, name);
    const cur = {}, col = 'skills/' + name + '/proposals';
    SKILL_CONTENT.forEach((k) => { const v = snap.data()[k]; cur[k] = v !== undefined ? v : (k === 'files' ? [] : ''); });
    if (a.action === 'propose') {
      const note = need(a.note, 'a note: what you changed and why, for whoever reviews it');
      const after = JSON.parse(JSON.stringify(cur));
      ['title', 'description', 'body'].forEach((k) => { if (a[k] !== undefined) after[k] = String(a[k]); });
      if (Array.isArray(a.files)) after.files = a.files.map((f) => ({ path: need(f.path, 'each file’s path'), content: String(f.content || '') }));
      (a.set_files || []).forEach((f) => {
        const path = need(f.path, 'each file’s path');
        if (path === 'SKILL.md' || path.split('/').some((x) => !x || x === '.' || x === '..')) throw httpError(400, 'Not a file path: ' + path);
        after.files = after.files.filter((x) => x.path !== path).concat([{ path, content: String(f.content || '') }]);
      });
      (a.remove_files || []).forEach((path) => { after.files = after.files.filter((x) => x.path !== path); });
      if (JSON.stringify(after) === JSON.stringify(cur)) throw httpError(400, 'That changes nothing.');
      return commitAs(who, a, { collection: 'skills', slug: name }, { kind: 'skill', before: cur, after, note });
    }
    return decideBranchAs(who, a);
  }

  // A new skill (no skill by that name yet): its title, description, instructions and files.
  async function newSkill(who, a, name){
    if (a.action !== 'propose') return decideBranchAs(who, a);
    if (/anthropic|claude/.test(name)) throw httpError(400, 'Claude doesn’t accept “anthropic” or “claude” in a skill’s name.');
    const note = need(a.note, 'a note: what the skill is for and why it’s needed');
    const after = { title: need(a.title, 'its title'), description: need(a.description, 'its description (what it does and when to use it)'), body: need(a.body, 'its instructions (SKILL.md)'),
      files: (a.files || a.set_files || []).map((f) => ({ path: need(f.path, 'each file’s path'), content: String(f.content || '') })) };
    if (after.description.length > 1024) throw httpError(400, 'A skill’s description is at most 1024 characters.');
    return commitAs(who, a, { collection: 'skills', slug: name }, { kind: 'new', before: null, after, note });
  }

  // A tool on the Tools pages (agentTools/{name}): a new one, a change, or removing it.
  async function toolProposals(who, a, name){
    if (a.action !== 'propose') return decideBranchAs(who, a);
    const note = need(a.note, 'a note: what it changes and why, for whoever reviews it');
    const snap = await db.collection('agentTools').doc(name).get(), cur = snap.exists ? snap.data() : null;
    if (a.remove === true) {
      if (!cur) throw httpError(404, 'There’s no tool called ' + name + '.');
      return commitAs(who, a, { collection: 'agentTools', slug: name }, { kind: 'delete', before: null, after: null, note });
    }
    const proposed = {};
    ['title', 'description', 'code'].forEach((k) => { if (a[k] !== undefined) proposed[k] = String(a[k]); });
    if (a.acting !== undefined) proposed.acting = a.acting === true;
    if (a.input !== undefined) proposed.input = a.input;
    // Checked as it would be accepted: name, inputs, code that compiles.
    const checked = checkTool(name, Object.assign({}, cur || {}, proposed));
    const after = {};
    Object.keys(checked).forEach((k) => { if (!cur || JSON.stringify(cur[k]) !== JSON.stringify(checked[k])) after[k] = checked[k]; });
    if (cur && !Object.keys(after).length) throw httpError(400, 'That changes nothing.');
    const r = await commitAs(who, a, { collection: 'agentTools', slug: name }, { kind: cur ? 'tool' : 'new', before: null, after: cur ? after : checked, note });
    return Object.assign(r, { reviewed: 'Claude reviews it meanwhile; once accepted, every agent gets it.' });
  }

  // An item of one of the lists with the shared pages (functions/collections.js): a new one is on the list at once, on
  // probation (list-items.js); a change to one, or removing it, is proposed.
  async function listProposals(who, a, def, id){
    if (a.action !== 'propose') return decideBranchAs(who, a);
    const store = def.stores[0].store, snap = id ? await db.collection(store).doc(id).get() : { exists: false }, cur = snap.exists ? snap.data() : null;
    if (a.remove === true || (id && !cur)) {
      if (!cur) throw httpError(404, 'There’s no ' + def.one + ' called ' + id + '. To add one, give the page "' + def.key + ':".');
      return commitAs(who, a, { collection: store, slug: id }, { kind: 'delete', before: null, after: null, note: need(a.note, 'a note: why') });
    }
    const keys = ['title', 'description'].concat(def.fields.map((f) => f.key)), side = (d) => { const o = {}; keys.forEach((k) => { if (d[k] !== undefined) o[k] = d[k]; }); return o; };
    const given = Object.assign({}, a.fields || {});
    ['title', 'description'].forEach((k) => { if (a[k] !== undefined) given[k] = a[k]; });
    const r = lists.check(def, Object.assign(side(cur || {}), given));
    if (r.error) throw httpError(400, r.error + ' Its fields: ' + def.fields.map((f) => f.key + ' (' + f.type + (f.required ? ', required' : '') + ')').join(', ') + '.');
    if (!cur) {
      const made = await act(who, 'listItems', { action: 'add', store, after: r.value, why: a.note || '' });
      return { id: made.id, url: url(made.href), note: 'It’s on the list, on probation for ' + lists.PROBATION_DAYS + ' days: someone BOLD-internal can object and take it off.' };
    }
    return commitAs(who, a, { collection: store, slug: id }, { kind: 'item', before: side(cur), after: r.value, note: need(a.note, 'a note: what you changed and why') });
  }

  async function proposals(who, a){
    const sk = /^skill:([a-z0-9-]{1,64})$/.exec(String(a.page || ''));
    if (sk) return skillProposals(who, a, sk[1]);
    const li = /^([a-z][a-z0-9-]{1,40}):([a-z0-9-]{0,60})$/.exec(String(a.page || '')), of = li && li[1] !== 'tool' && lists.get(li[1]);
    if (of && of.own) return listProposals(who, a, of, li[2]);
    const tl = /^tool:([a-z][a-z0-9_]{2,40})$/.exec(String(a.page || ''));
    if (tl) return toolProposals(who, a, tl[1]);
    if (a.action !== 'propose') return decideBranchAs(who, a);
    const pg = await pageOf(a.page);
    {
      const note = need(a.note, 'a note: what you changed and why, for whoever reviews it');
      const kind = a.kind;
      let q;
      const side = (p) => { const o = { title: p.title, body: p.body }; if (p.section) o.section = p.section; return o; };
      if (kind === 'add') {
        const after = { title: need(a.title, 'the part’s title'), body: need(a.body, 'the part’s text') };
        if (a.section) after.section = String(a.section).trim();
        // Its id: one given (a part the site looks for by id, as the BOLDiquette's `access`), if
        // it's free; else a new one.
        let partId = Math.random().toString(36).slice(2, 10);
        if (a.part_id) {
          partId = String(a.part_id).trim();
          if (!/^[a-z0-9-]{1,64}$/.test(partId)) throw httpError(400, 'A part’s id is lowercase letters, digits and dashes.');
          if ((pg.data.parts || []).some((p) => p.id === partId)) throw httpError(400, 'There’s already a part “' + partId + '”: propose an edit to it instead.');
        }
        q = { kind, partId, before: null, after, note };
      } else if (kind === 'edit') {
        const p = partOf(pg, need(a.part_id, 'the part_id'));
        const after = { title: a.title !== undefined ? String(a.title).trim() : p.title, body: a.body !== undefined ? String(a.body) : p.body };
        if (a.section !== undefined) after.section = String(a.section).trim(); else if (p.section) after.section = p.section;
        q = { kind, partId: p.id, before: side(p), after, note };
      } else if (kind === 'remove') {
        const p = partOf(pg, need(a.part_id, 'the part_id'));
        q = { kind, partId: p.id, before: side(p), after: null, note };
      } else throw httpError(400, 'kind is add, edit or remove.');
      return commitAs(who, a, { collection: pg.col, slug: pg.slug }, q);
    }
  }

  // ---------- a project's board (project page, Board tab) ----------
  // Cards are projectWorkspaces/{pid}/work/{id}, written as the page writes them (firestore.rules
  // decides who may); list is projectWork's, the cards and what it adds from GitHub and the site.
  const WORK_COLUMNS = { todo: 'To do', doing: 'In progress', review: 'Waiting for review', done: 'Done' };
  async function work(who, a){
    const c = await cardOf(a.project_id);
    const pid = c.data.projectId || c.id, col = 'projectWorkspaces/' + pid + '/work';
    const ref = db.collection('projectWorkspaces').doc(pid).collection('work');
    const wsOf = async () => (await db.collection('projectWorkspaces').doc(pid).get()).data() || {};
    const milestonesOf = (ws) => ((ws.work || {}).milestones || []);
    if (a.action === 'list') {
      const [r, snap, ws] = await Promise.all([act(who, 'projectWork', { project: pid }), ref.get(), wsOf()]);
      const milestones = milestonesOf(ws), milestoneName = (id) => ((milestones.find((s) => s.id === id) || {}).name || '');
      return {
        milestones: milestones.map((s) => ({ name: s.name, start: s.start || '', end: s.end || '' })),
        cards: snap.docs.map((d) => { const x = d.data(); return { card_id: d.id, number: r.cardNumbers && r.cardNumbers[d.id] ? '#' + r.cardNumbers[d.id] : '', title: x.title, type: x.kind || '', description: x.notes || '', column: WORK_COLUMNS[x.column], milestone: milestoneName(x.milestone), labels: x.labels || [], assigned_to: (x.assignees || []).map((p) => p.name), links: (x.links || []).map((l) => l.url),
          images: (x.images || []).map((i) => i.url), url: url(pageOf(d.id)) }; }),
        elsewhere: (r.items || []).map((x) => ({ number: x.num ? '#' + x.num : x.source === 'github' ? x.repo + '#' + x.number : '', kind: x.kind === 'pr' ? 'pull request' : x.kind === 'proposal' ? 'proposed change' : x.kind, title: x.title, url: x.url,
          type: x.type, column: WORK_COLUMNS[x.column], state: x.state, from: x.by ? x.by.name || x.by.login || '' : '', on_it: (x.on || []).map((p) => p.name || p.login), waiting_for: x.waiting || '', since: x.since ? new Date(x.since).toISOString().slice(0, 10) : '' })),
        problems: r.errors || [],
      };
    }
    // A card's own page: the project's Board tab, opened on it.
    function pageOf(id){ return 'project.html#id=' + encodeURIComponent(c.id) + (c.boardId ? '&board=' + encodeURIComponent(c.boardId) : '') + '&tab=work&card=' + encodeURIComponent(id); }
    const now = Date.now();
    let assignees;
    if (a.assign_to !== undefined) {
      const q = String(a.assign_to || '').trim();
      if (!q) assignees = [];
      else if (q.toLowerCase() === 'me') assignees = [{ email: who.email, name: nameOfMe(who) }];
      else {
        const ms = await lab.members();
        const m = ms.find((x) => String(x.email || x._id).toLowerCase() === q.toLowerCase()) || ms.find((x) => fold(x.name) === fold(q));
        if (!m) throw httpError(404, 'No one in BOLD called “' + q + '”.');
        assignees = [{ email: String(m.email || m._id).toLowerCase(), name: m.name || m.email }];
      }
    }
    const links = a.links === undefined ? undefined : (a.links || []).slice(0, 10).map((u) => {
      u = http(String(u).trim());
      const g = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/(pull|issues)\/(\d+)/i.exec(u);
      return g ? { type: g[3].toLowerCase() === 'pull' ? 'pr' : 'issue', ref: (g[1] + '/' + g[2] + '#' + g[4]).toLowerCase(), url: g[0], label: g[1] + '/' + g[2] + '#' + g[4] } : { type: 'url', url: u, label: u };
    });
    if (a.column !== undefined && !WORK_COLUMNS[a.column]) throw httpError(400, 'The column is one of todo, doing, review, done.');
    // Hand-made cards never wait for review (2026-11-04): nobody reviews them, so review is done.
    if (a.column === 'review') a.column = 'done';
    // Its milestone, by name or id ("" for none), from the board's milestones (Board settings).
    let milestone;
    if (a.milestone !== undefined) {
      const q = String(a.milestone || '').trim();
      const s = q && milestonesOf(await wsOf()).find((x) => x.id === q || fold(x.name) === fold(q));
      if (q && !s) throw httpError(404, 'No milestone called “' + q + '” on this board: add it in Board settings.');
      milestone = s ? s.id : '';
    }
    // Its labels (several, e.g. Good first issue): the whole list, as given ([] for none).
    let labels;
    if (a.labels !== undefined) {
      // A client with the tool's older description sends the list as text: JSON, or names split by commas.
      if (typeof a.labels === 'string') { try { a.labels = JSON.parse(a.labels); } catch (e) { a.labels = a.labels.split(','); } }
      if (!Array.isArray(a.labels)) throw httpError(400, 'labels is a list of names.');
      labels = Array.from(new Set(a.labels.map((l) => String(l || '').trim().slice(0, 40)).filter(Boolean))).slice(0, 10);
    }
    if (a.action === 'add') {
      const d = { title: need(a.title, 'a title').slice(0, 200), notes: String(a.description !== undefined ? a.description : a.notes || '').slice(0, 20000), kind: a.type || '', column: a.column || 'todo',
        assignees: assignees || [], assigneeEmails: (assignees || []).map((x) => x.email), links: links || [], ...(milestone ? { milestone } : {}), ...(labels && labels.length ? { labels } : {}),
        // Posted in the project's Slack channel (onWorkCardAdded) unless post_in_channel is false.
        announce: a.post_in_channel !== false,
        by: { email: who.email, name: nameOfMe(who) }, at: now, movedAt: now, updatedAt: now, updatedBy: who.email };
      const id = await asUser(who, 'create', col, d);
      return { card_id: id, url: url(pageOf(id)) };
    }
    const id = need(a.card_id, 'the card_id');
    const cur = await ref.doc(id).get();
    if (!cur.exists) throw httpError(404, 'No card with that id on this board.');
    if (a.action === 'remove') { await asUser(who, 'delete', col + '/' + id); return { ok: true }; }
    // Its conversation (talk.js, since 2026-11-07): conversations/cm-card-<project>-<card>; before it's
    // started, what its comments said. Read it, or add to it (commentConversation starts it if need be).
    if (a.action === 'comments') {
      const post = await db.collection('conversations').doc('cm-card-' + pid + '-' + id).get();
      if (post.exists) {
        const p = post.data(), ms = (await post.ref.collection('messages').get()).docs.map((d) => Object.assign({ id: d.id }, d.data()));
        const t = (x) => (x && x.toMillis ? x.toMillis() : Number(x) || 0);
        return { conversation: post.id, comments: [{ id: post.id, by: p.name || '', at: new Date(t(p.at)).toISOString(), text: p.body }]
          .concat(ms.sort((x, y) => t(x.at) - t(y.at)).map((m) => ({ id: m.id, by: m.name || '', at: new Date(t(m.at)).toISOString(), text: m.body, answers: m.parent }))), url: url(pageOf(id)) };
      }
      const cs = await ref.doc(id).collection('comments').orderBy('at').get();
      return { comments: cs.docs.map((d) => { const m = d.data(); return { id: d.id, by: (m.by && (m.by.name || m.by.email)) || '', at: new Date(m.at || 0).toISOString(), text: m.text, edited: !!m.editedAt }; }), url: url(pageOf(id)) };
    }
    if (a.action === 'comment' || a.action === 'to_conversation') {
      const t = a.action === 'comment' ? need(a.text, 'the text') : '';
      if (t.length > 10000) throw httpError(400, 'At most 10000 characters.');
      const r = await act(who, 'commentConversation', { on: 'card/' + pid + '/' + id, text: t });
      return Object.assign({}, r, { url: url(pageOf(id)) });
    }
    const x = cur.data();
    const next = { title: x.title, notes: x.notes || '', kind: a.type !== undefined ? String(a.type) : x.kind || '', column: x.column, assignees: x.assignees || [], assigneeEmails: x.assigneeEmails || [], links: x.links || [],
      ...(x.images ? { images: x.images } : {}), ...(x.milestone ? { milestone: x.milestone } : {}), ...(x.labels ? { labels: x.labels } : {}),
      ...(x.announce !== undefined ? { announce: x.announce } : {}), ...(x.doneQuiet !== undefined ? { doneQuiet: x.doneQuiet } : {}), by: x.by, ...(x.byAgent ? { byAgent: x.byAgent } : {}), at: x.at, movedAt: x.movedAt || x.at, updatedAt: now, updatedBy: who.email };
    if (a.action === 'move') { next.column = need(a.column, 'the column'); next.movedAt = now; }
    else {
      if (a.title !== undefined) next.title = need(a.title, 'a title').slice(0, 200);
      const desc = a.description !== undefined ? a.description : a.notes;
      if (desc !== undefined) next.notes = String(desc).slice(0, 20000);
      if (assignees) { next.assignees = assignees; next.assigneeEmails = assignees.map((p) => p.email); }
      if (links) next.links = links;
      if (milestone !== undefined) { if (milestone) next.milestone = milestone; else delete next.milestone; }
      if (labels !== undefined) next.labels = labels;
      if (a.column !== undefined && a.column !== x.column) { next.column = a.column; next.movedAt = now; }
    }
    await asUser(who, 'set', col + '/' + id, next);
    return { ok: true };
  }

  // ---------- projects ----------
  const cardPath = (c) => c.boardId ? 'boards/' + c.boardId + '/cards/' + c.id : 'projects/' + c.id;
  async function projects(who, a){
    const user = { name: nameOfMe(who), email: who.email };
    const needsCommitment = ['register', 'join', 'set_commitment'].includes(a.action);
    const commitment = needsCommitment ? commitmentModel.required(a.commitment, (_, msg) => httpError(400, msg)) : null;
    if (a.action === 'register') {
      const title = need(a.title, 'a title');
      // A stepping stone has a pitch (pitch_parts, project-pitch.js), every part written, its abstract the parts joined;
      // a pan-project, moonshot or northstar an abstract.
      const pitched = (a.level === undefined || a.level === 'project') && a.project_kind !== 'pan';
      const pitchBad = pitched ? pitchModel.issue(a.pitch_parts, true) : '';
      if (pitchBad) throw httpError(400, pitchBad + ' (pitch_parts: ' + pitchModel.KEYS.join(', ') + ')');
      const pitchParts = pitched ? pitchModel.normalize(a.pitch_parts) : null;
      const abstract = pitched ? pitchModel.text(pitchParts) : need(a.abstract, 'an abstract');
      // Proposed (#226): a PI or admin approves it, then its channel, meeting, slides and notes are made.
      // Within the standard compute allowance unless gpu_hours is given (more than it): see projectProposal.
      const more = a.gpu_hours !== undefined && a.gpu_hours !== null && a.gpu_hours !== '';
      const hours = more ? Number(String(a.gpu_hours).replace(/[,\s]/g, '')) : 0;
      if (more && (!isFinite(hours) || hours <= 0)) throw httpError(400, 'Give the GPU hours it needs (gpu_hours), or leave it out for the standard allowance.');
      const pan = a.project_kind === 'pan';
      if (a.project_kind !== undefined && !['normal','pan'].includes(a.project_kind)) throw httpError(400,'Choose normal or pan for project_kind.');
      // Its level and what it's part of (#248): required, as on the form. A stepping stone explores its
      // open problem (#41) and has a verifier plan; a northstar or moonshot has neither.
      const links = research.normalizeLinks({ level: a.level, parents: a.parents, problems: a.problems, connection: a.connection });
      const stone = links.level === 'project';
      const problem = stone ? need(a.problem_id, 'an open Problem Bank ID') : '';
      if (stone && links.problems.indexOf(problem) < 0) links.problems.unshift(problem);
      const issue = research.linkIssue(links);
      if (issue) throw httpError(400, issue + ' (parents: their project ids, from list_projects)');
      if (more && !stone) throw httpError(400, 'Only a stepping stone asks for more compute.');
      // A stepping stone needs its channel; a northstar or moonshot may have one.
      const ch = stone || a.slack_channel ? await act(who, 'projectChannel', { name: (pan ? 'pan-' + need(a.slack_channel, 'its Slack channel (pan-…)').replace(/^#/, '').replace(/^(pan-|proj-)/, '').toLowerCase().replace(/\s+/g,'-') : need(a.slack_channel, 'its Slack channel (proj-…)')), mode: 'check' }) : null;
      const card = makeRegisteredCard(user, { title, abstractText: abstract, keywords: (a.keywords || []).map(String), slackChannel: '' });
      if (pitchParts) card.pitch = pitchParts;
      if (a.one_liner) card.oneLiner = oneLinerOf(a.one_liner);
      if (pan) { card.projectKind = 'pan'; card.linkedProjectIds = a.linked_project_ids || []; }
      if (stone) { card.openProblemId = problem; if (a.verification_plan !== undefined) card.verificationPlan = a.verification_plan; }
      Object.assign(card, stone ? {} : { level: links.level }, { parents: links.parents, problems: links.problems, connection: links.connection });
      card.setUpChannel = ch ? '#' + ch.name : '';
      if (!stone) { card.setUpDocs = false; card.setUpSkipped = ['docs', 'repo', 'meeting'].concat(ch ? [] : ['channel']); }
      card.proposal = Object.assign({ status: 'proposed', more, at: Date.now(), by: who.email }, more ? { gpuHours: Math.round(hours) } : {});
      if (a.meeting) card.setUpMeeting = a.meeting;
      const id = card.id; delete card.id;
      await act(who, 'benchmarkRegistry', {action:'create_project_proposal', project_id:id, card, commitment});
      return { id, url: url('project.html#id=' + encodeURIComponent(id)), slack_channel: ch ? '#' + ch.name : '', note: 'Proposed. BOLD-internal and above: within the standard allowance it\u2019s approved at once; asking for more, PIs and admins have 7 days, then it\u2019s approved by itself. Below BOLD-internal: a PI or admin approves it. Then its channel, meeting, slides and notes are set up.' };
    }
    const c = await cardOf(a.id);
    const ws = { id: c.id, board: c.boardId };
    switch (a.action) {
      case 'update': {
        const patch = {};
        const MAP = { title: 'title', abstract: 'abstractText', compute: 'computeEstimate' }, LINKS = { overleaf: 'overleafLink', arxiv: 'arxivLink', pitch: 'pitchLink' };
        Object.keys(MAP).forEach((k) => { if (a[k] !== undefined) patch[MAP[k]] = String(a[k]).trim(); });
        Object.keys(LINKS).forEach((k) => { if (a[k] !== undefined) patch[LINKS[k]] = http(String(a[k]).trim()); });
        if (patch.title === '') throw httpError(400, 'The title can’t be blank.');
        // A stepping stone's pitch, part by part; off a venue its abstract is the pitch joined (at a venue it's the paper's).
        const isPitched = research.levelOf(c.data) === 'project' && c.data.projectKind !== 'pan';
        if (a.pitch_parts !== undefined) {
          if (!isPitched) throw httpError(400, 'Only a stepping stone has a pitch: change its abstract.');
          const merged = pitchModel.normalize(Object.assign({}, c.data.pitch || {}, a.pitch_parts || {}));
          const bad = pitchModel.issue(merged, true);
          if (bad) throw httpError(400, bad);
          patch.pitch = merged;
          if (!c.boardId) patch.abstractText = pitchModel.text(merged);
        } else if (patch.abstractText !== undefined && isPitched && !c.boardId && pitchModel.has(c.data.pitch)) {
          throw httpError(400, 'A stepping stone’s abstract is its pitch: change pitch_parts.');
        }
        if (a.one_liner !== undefined) patch.oneLiner = oneLinerOf(a.one_liner);
        if (a.keywords !== undefined) patch.keywords = (a.keywords || []).map(String);
        // Its level and what it's part of (#248): the whole set, checked as on the page.
        if (a.level !== undefined || a.parents !== undefined || a.problems !== undefined || a.connection !== undefined) {
          const d = c.data, links = research.normalizeLinks({ level: a.level !== undefined ? a.level : research.levelOf(d), parents: a.parents !== undefined ? a.parents : d.parents,
            problems: a.problems !== undefined ? a.problems : d.problems, connection: a.connection !== undefined ? a.connection : d.connection });
          const issue = research.linkIssue(links);
          if (issue) throw httpError(400, issue);
          if (links.parents.indexOf(c.data.projectId || c.id) >= 0) throw httpError(400, 'It can’t be part of itself.');
          Object.assign(patch, { level: links.level, parents: links.parents, problems: links.problems, connection: links.connection });
        }
        if (a.slack_channel !== undefined) {
          // As on the page: a new name renames the old channel in Slack (or links one that exists).
          const r = await act(who, 'projectChannel', { name: a.slack_channel, mode: 'rename', from: c.data.slackChannel || '', project: ws });
          patch.slackChannel = '#' + r.name;
        }
        if (!Object.keys(patch).length) throw httpError(400, 'Say what to change.');
        patch.updatedAt = Date.now();
        await asUser(who, 'update', cardPath(c), patch);
        return { ok: true, changed: Object.keys(patch).filter((k) => k !== 'updatedAt') };
      }
      case 'remove': await asUser(who, 'delete', cardPath(c)); return { ok: true };
      case 'join': case 'set_commitment':
        await act(who, 'projectWorkspace', {...ws, action: a.action === 'join' ? 'join' : 'setCommitment', commitment});
        return {ok: true, project: c.data.title};
      case 'follow': case 'unfollow':
        await act(who, 'projectWorkspace', Object.assign({ action: a.action }, ws));
        return { ok: true, project: c.data.title };
      case 'leave': case 'start': case 'plan': case 'complete': case 'reopen': case 'pause_meeting': case 'resume_meeting':
        await act(who, 'projectWorkspace', Object.assign({ action: a.action.replace('_meeting', '') }, ws));
        return { ok: true, project: c.data.title };
      case 'set_meeting': case 'remove_meeting':
        await act(who, 'projectWorkspace', Object.assign({ action: 'meeting', meeting: a.action === 'remove_meeting' ? null : need(a.meeting, 'the meeting') }, ws));
        return { ok: true };
      case 'submit_to_venue': {
        const boards = await lab.boards();
        const v = need(a.venue, 'the venue');
        const b = boards.find((x) => x._id === v || fold(x.label) === fold(v));
        if (!b) throw httpError(404, 'No venue “' + v + '”. Venues: ' + boards.filter((x) => (x.status || 'approved') !== 'pending').map((x) => x.label).join(', '));
        const d = c.data;
        const next = makeRegisteredCard(user, { title: d.title, abstractText: d.abstractText, keywords: d.keywords, slackChannel: d.slackChannel, computeEstimate: d.computeEstimate });
        ['authors', 'authorEmails', 'overleafLink', 'arxivLink', 'pitchLink', 'pitch', 'oneLiner', 'level', 'parents', 'problems', 'connection'].forEach((k) => { if (d[k]) next[k] = d[k]; });
        const r = await act(who, 'projectWorkspace', Object.assign({ action: 'submit', venue: b._id, card: next }, ws));
        return { ok: true, url: url('project.html#id=' + encodeURIComponent(r.cardId) + '&board=' + encodeURIComponent(r.boardId)) };
      }
    }
    throw httpError(400, 'Unknown action.');
  }

  // A project's one-liner, refused rather than cut when too long.
  function oneLinerOf(v){
    const t = String(v || '').replace(/\s+/g, ' ').trim();
    if (t.length > pitchModel.ONE_LINER_MAX) throw httpError(400, 'The headline (one_liner) can be at most ' + pitchModel.ONE_LINER_MAX + ' characters.');
    return t;
  }

  async function presentations(who, a){
    const c = await cardOf(a.project_id), pid = c.data.projectId || c.id;
    const col = 'projectWorkspaces/' + pid + '/presentations';
    if (a.action === 'remove') { await asUser(who, 'delete', col + '/' + need(a.presentation_id, 'the presentation_id')); return { ok: true }; }
    let old = null;
    if (a.action === 'update') {
      const s = await db.collection('projectWorkspaces').doc(pid).collection('presentations').doc(need(a.presentation_id, 'the presentation_id')).get();
      if (!s.exists) throw httpError(404, 'No such presentation.');
      old = s.data();
    } else if (a.action !== 'add') throw httpError(400, 'Unknown action.');
    // Where it was given: one of the site's events, a venue on the board, or a name.
    let occasion = old && old.occasion;
    if (a.event || a.venue || a.where) {
      if (a.event) {
        const e = (await lab.eventsFor(who.email)).find((x) => x._id === a.event || fold(x.title) === fold(a.event));
        if (!e) throw httpError(404, 'No event “' + a.event + '”.');
        occasion = { kind: 'event', id: e._id, label: e.title };
      } else if (a.venue) {
        const b = (await lab.boards()).find((x) => x._id === a.venue || fold(x.label) === fold(a.venue));
        if (!b) throw httpError(404, 'No venue “' + a.venue + '”.');
        occasion = { kind: 'venue', id: b._id, label: b.label || b._id };
      } else occasion = { kind: 'other', id: '', label: String(a.where).trim().slice(0, 200) };
    }
    if (!occasion) throw httpError(400, 'Say where it was given: event, venue or where.');
    const t = {
      title: a.title !== undefined ? String(a.title).trim() : old ? old.title : '',
      type: a.type !== undefined ? a.type : old ? old.type : 'research-talk',
      date: iso(a.date !== undefined ? a.date : old ? old.date : '', 'the date'),
      presenter: a.presenter !== undefined ? String(a.presenter).trim() : old ? old.presenter : nameOfMe(who),
      occasion,
      slidesUrl: http(a.slides !== undefined ? String(a.slides).trim() : old ? old.slidesUrl : ''),
      recordingUrl: http(a.recording !== undefined ? String(a.recording).trim() : old ? old.recordingUrl : ''),
      by: old ? old.by : { email: who.email, name: nameOfMe(who) }, ...(old && old.byAgent ? { byAgent: old.byAgent } : {}), at: Date.now(),
    };
    if (!t.title) throw httpError(400, 'Give it a title.');
    if (!t.date) throw httpError(400, 'Give its date.');
    // An older project has no workspace yet: set it up first, as the page does.
    if (!(await db.collection('projectWorkspaces').doc(pid).get()).exists) await act(who, 'projectWorkspace', { action: 'setUp', id: c.id, board: c.boardId });
    if (old) { await asUser(who, 'set', col + '/' + a.presentation_id, t); return { ok: true }; }
    return { id: await asUser(who, 'create', col, t) };
  }

  // ---------- the service desk ----------
  async function introductions(who, a){
    const now = Date.now();
    switch (a.action) {
      case 'offer': {
        const org = need(a.organisation, 'the company or institution'), area = String(a.area || '').trim();
        if (org.length > 120 || area.length > 300) throw httpError(400, 'That’s too long.');
        return { id: await asUser(who, 'create', 'introOffers', { org, area, by: { email: who.email, name: nameOfMe(who) }, at: now, updatedAt: now }) };
      }
      case 'edit_offer': {
        const s = await db.collection('introOffers').doc(need(a.offer_id, 'the offer_id')).get();
        if (!s.exists) throw httpError(404, 'No such offer.');
        await asUser(who, 'update', 'introOffers/' + s.id, { org: a.organisation !== undefined ? need(a.organisation, 'the organisation') : s.data().org, area: a.area !== undefined ? String(a.area).trim() : s.data().area || '', updatedAt: now });
        return { ok: true };
      }
      case 'withdraw_offer': return act(who, 'introRequest', { action: 'withdrawOffer', offerId: need(a.offer_id, 'the offer_id') });
      case 'ask': return act(who, 'introRequest', { action: 'create', offerId: need(a.offer_id, 'the offer_id'), why: need(a.why, 'what you’d like and why') });
      case 'accept': case 'decline': case 'done': return act(who, 'introRequest', { action: a.action, id: need(a.request_id, 'the request_id'), reply: a.note || '' });
      case 'withdraw_request': return act(who, 'introRequest', { action: 'withdraw', id: need(a.request_id, 'the request_id') });
    }
    throw httpError(400, 'Unknown action.');
  }

  async function letters(who, a){
    const fields = (x) => ({ purpose: x.purpose, cv: x.cv, howWorked: x.how_worked, statement: x.statement, best: x.best, extra: x.extra });
    const recipients = (list) => (list || []).map((r) => ({ id: r.id, name: r.name, url: r.url || '', deadline: r.deadline || '', sentBy: r.sent_by === 'requester' ? 'requester' : 'writer' }));
    // The first drafter: a name, '' (or "nobody") for none; left out, unchanged.
    const people = async () => (await lab.people()).map((p) => ({ email: p.email, name: p.name || '' }));
    const drafter = async (v) => v === undefined ? undefined : (!String(v).trim() || /^(nobody|none)$/i.test(String(v).trim())) ? '' : resolve(await people(), v, 'people in BOLD');
    if (a.action === 'ask') {
      const pool = await people();
      return act(who, 'letterRequest', Object.assign({ action: 'create', writerEmail: resolve(pool, a.referee, 'people in BOLD'), recipients: recipients(a.recipients) },
        { purpose: a.purpose, cv: a.cv, howWorked: a.how_worked, statement: a.statement || '', best: a.best || '', extra: a.extra || '', drafterEmail: (await drafter(a.first_drafter)) || '' }));
    }
    const id = need(a.request_id, 'the request_id');
    const s = await db.collection('letterRequests').doc(id).get();
    const x = s.exists ? s.data() : null;
    if (!x || (x.requesterEmail !== who.email && x.writerEmail !== who.email && !(x.drafterEmail && x.drafterEmail === who.email))) throw httpError(404, 'No such request.');
    switch (a.action) {
      case 'update': {
        // The whole request, as the page sends it: what's given replaces what was there.
        const f = fields(a), merged = {};
        Object.keys(f).forEach((k) => { merged[k] = f[k] !== undefined ? f[k] : x[k] || ''; });
        const dr = await drafter(a.first_drafter);
        if (dr !== undefined) merged.drafterEmail = dr;
        return act(who, 'letterRequest', Object.assign({ action: 'update', id, recipients: a.recipients ? recipients(a.recipients) : x.recipients }, merged));
      }
      case 'send_draft': return act(who, 'letterRequest', { action: 'draft', id, text: a.draft_text || '', url: a.draft_url || '', note: a.draft_note || '' });
      case 'withdraw': case 'acknowledge': return act(who, 'letterRequest', { action: a.action, id });
      case 'mark_submitted': case 'unmark_submitted': {
        const rs = x.recipients || [], want = need(a.recipient, 'the recipient (its name)');
        const r = rs.find((y) => y.id === want) || rs.find((y) => fold(y.name) === fold(want)) || rs.find((y) => matches(y.name, words(want)));
        if (!r) throw httpError(404, 'No recipient “' + want + '”: ' + rs.map((y) => y.name).join(', '));
        return act(who, 'letterRequest', { action: a.action === 'mark_submitted' ? 'submit' : 'unsubmit', id, recipientId: r.id, letterUrl: a.letter_url || '' });
      }
    }
    throw httpError(400, 'Unknown action.');
  }

  async function supervision(who, a){
    if (a.action === 'ask_to_join') {
      const pool = (await lab.studies()).map((s) => ({ email: s._id, name: s.name || '' }));
      return act(who, 'studyRequest', { action: 'request', student: resolve(pool, a.student, 'the students with supervision meetings'), note: a.note || '' });
    }
    const id = need(a.request_id, 'the request_id');
    if (a.action === 'withdraw') return act(who, 'studyRequest', { action: 'withdraw', id });
    if (a.action === 'approve' || a.action === 'decline') return act(who, 'studyRequest', { action: 'decide', id, accept: a.action === 'approve' });
    throw httpError(400, 'Unknown action.');
  }

  // Recurring events every few weeks (eventSeries of kind 'meeting'; functions/series.js), through its callable.
  async function labMeetings(who, a){
    const full = await isFullWrite(who.email);
    const pool = (await lab.seriesFor(who.email)).filter((x) => x.kind !== 'editions' && (x.hidden === false || full || (x.organisers || []).indexOf(who.email) >= 0))
      .map((x) => ({ id: x._id, name: x.title }));
    const meeting = () => ({ day: String(a.day || '').toUpperCase(), time: a.time, minutes: Number(a.minutes || 60), every: Number(a.every || 1),
      until: a.until || '', link: a.link || '' });
    const invite = () => a.invite && a.invite !== 'join' ? { mode: 'group', group: a.invite } : { mode: 'join' };
    if (a.action === 'add') return act(who, 'listItems', { action: 'add', store: 'eventSeries', after: { kind: 'meeting', title: need(a.title, 'a title'), description: a.description || '', meeting: meeting(), invite: invite(), organisers: [], visibleTo: a.visible || 'internal' } }).then((r) => Object.assign({}, r, { url: url(r.href) }));
    const id = pool.find((x) => x.id === a.meeting) ? a.meeting : (pool.find((x) => fold(x.name) === fold(a.meeting)) || {}).id;
    if (!id) throw httpError(404, 'No recurring event “' + (a.meeting || '') + '”.');
    if (a.action === 'update') {
      const s = (await lab.seriesFor(who.email)).find((x) => x._id === id);
      const m = Object.assign({}, s.meeting, a.day ? { day: String(a.day).toUpperCase() } : {}, a.time ? { time: a.time } : {}, a.minutes ? { minutes: Number(a.minutes) } : {},
        a.every ? { every: Number(a.every) } : {}, a.until !== undefined ? { until: a.until } : {}, a.link !== undefined ? { link: a.link } : {});
      return act(who, 'eventSeries', { action: 'save', id, title: a.title || s.title, description: a.description !== undefined ? a.description : s.description,
        meeting: m, invite: a.invite ? invite() : s.invite, organisers: s.organisers,
        // What it doesn't change stays: who sees it, and who must join it.
        visibleTo: a.visible || s.visibleTo || 'internal', requiredFor: s.requiredFor || '' });
    }
    if (['join', 'leave', 'pause', 'resume', 'release', 'hide', 'delete'].indexOf(a.action) >= 0) return act(who, 'eventSeries', { action: a.action, id });
    throw httpError(400, 'Unknown action.');
  }

  // ---------- you ----------
  const PROFILE = { role: 'role', institution: 'institution', interests: 'interests', pillars: 'pillars', based_in: 'basedIn', pronouns: 'pronouns',
    links: 'links', contact: 'contact', contact_email: 'contactEmail', booking_url: 'bookingUrl', feedback: 'feedback', start_date: 'startDate', end_date: 'endDate', list_on_website: 'listOnWebsite' };
  async function profile(who, a){
    switch (a.action) {
      case 'update': {
        const patch = {};
        Object.keys(PROFILE).forEach((k) => { if (a[k] !== undefined) patch[PROFILE[k]] = a[k]; });
        if (!Object.keys(patch).length) throw httpError(400, 'Say what to change: ' + Object.keys(PROFILE).join(', ') + '.');
        if (patch.bookingUrl) http(patch.bookingUrl);
        const ref = db.collection('members').doc(who.email), was = await ref.get();
        const doc = Object.assign({}, was.exists ? was.data() : {}, patch, { name: (was.exists && was.data().name) || nameOfMe(who), email: who.email, updatedAt: Date.now() });
        // Only the keys the page writes; the rest (who approved them, their group) stay.
        if (was.exists) await asUser(who, 'update', 'members/' + who.email, Object.assign(patch, { updatedAt: doc.updatedAt }));
        else await asUser(who, 'create', 'members', doc, who.email);
        return { ok: true, changed: Object.keys(patch).filter((k) => k !== 'updatedAt') };
      }
      // Asking for another group means accepting what it asks of you (Who is BOLD), which is
      // the person's own act: on group-request.html, not through an agent. The PIs and admins decide.
      case 'ask_group': {
        const g = need(a.group, 'the group (exec, staff, internal, associate or pan)');
        return { done: false, message: 'Asking for another group means accepting what it asks of you: your person does it themselves on BOLD.OS, where they read the terms and tick that they accept them. The PIs and admins decide.', url: url('group-request.html?to=' + encodeURIComponent(g)) };
      }
      case 'withdraw_group_request': return act(who, 'groupRequest', { action: 'withdraw', id: need(a.request_id, 'the request_id') });
      case 'set_inviter': {
        let email = '';
        if (a.inviter) email = resolve((await lab.people()).map((p) => ({ email: p.email, name: p.name || '' })), a.inviter, 'people in BOLD');
        return act(who, 'setMyInviter', { email });
      }
      // The profile photo, as on Profile (profilePhoto): Slack's, a new one (base64 JPEG, PNG or WebP, 256 KB at most), or none.
      case 'use_slack_photo': return act(who, 'profilePhoto', { action: 'slack' });
      case 'set_photo': return act(who, 'profilePhoto', { action: 'replace', image: need(a.image, 'the image, base64 (JPEG, PNG or WebP, 256 KB at most)') });
      case 'remove_photo': return act(who, 'profilePhoto', { action: 'remove' });
      case 'confirm_invite': case 'deny_invite':
        return act(who, 'confirmJoinInvite', Object.assign({ confirm: a.action === 'confirm_invite' }, a.request_id ? { id: a.request_id } : { member: resolve((await lab.members()).map((m) => ({ email: m.email || m._id, name: m.name || '' })), a.member, 'members') }));
    }
    throw httpError(400, 'Unknown action.');
  }

  // ---------- PIs and admins (events: adding is the table's Edit; see firestore.rules) ----------
  async function events(who, a){
    const now = Date.now();
    if (a.action === 'add') {
      const title = need(a.title, 'a title'), start = iso(need(a.start, 'the start date'), 'the start date'), end = iso(a.end || start, 'the end date');
      if (end < start) throw httpError(400, 'It has to end on or after the day it starts.');
      const visibleTo = ['public', 'everyone', 'associate', 'internal', 'staff', 'exec'].indexOf(a.visible) >= 0 ? a.visible : 'internal';
      const r = await act(who, 'listItems', { action: 'add', store: 'events', after: { title, startDate: start, endDate: end, place: a.place || '', description: a.description || '', inviteGroup: 'none', visibleTo } }), slug = r.id;
      return { slug, url: url('event.html?event=' + slug), note: 'It starts hidden: you release it (action release), which shows it to the lab and has Google Calendar invite its group. Tell your person exactly that first. Once released it’s on probation for 7 days: someone BOLD-internal can object and take it off the list.' };
    }
    const full = await isFullWrite(who.email);
    // Hidden ones: a PI's or admin's, or the ones they added. Releasing and hiding are
    // whoever added it's (or its series' organisers'), as on the page: the rules decide.
    const e = (await lab.eventsFor(who.email)).filter((x) => x.hidden === false || full || x.createdBy === who.email)
      .find((x) => x._id === a.event || fold(x.title) === fold(a.event));
    if (!e) throw httpError(404, 'No event “' + a.event + '”.');
    const stamp = { updatedAt: now, updatedBy: who.email };
    switch (a.action) {
      case 'update': {
        const patch = {};
        if (a.title !== undefined) patch.title = need(a.title, 'a title');
        if (a.start !== undefined) patch.startDate = iso(a.start, 'the start date');
        if (a.end !== undefined) patch.endDate = iso(a.end, 'the end date');
        if (a.place !== undefined) patch.place = String(a.place);
        if (a.description !== undefined) patch.description = String(a.description);
        await asUser(who, 'update', 'events/' + e._id, Object.assign(patch, stamp));
        return { ok: true };
      }
      case 'release': case 'hide': await asUser(who, 'update', 'events/' + e._id, Object.assign({ hidden: a.action === 'hide' }, stamp)); return { ok: true };
      case 'delete': await asUser(who, 'delete', 'events/' + e._id); return { ok: true };
    }
    throw httpError(400, 'Unknown action.');
  }

  async function requests(who, a){
    switch (a.action) {
      case 'list': {
        if (!(await isFullWrite(who.email))) throw httpError(403, 'Only PIs and admins see requests.');
        const [j, g] = await Promise.all([
          db.collection('joinRequests').where('status', '==', 'open').get(), db.collection('groupRequests').where('status', '==', 'open').get(),
        ]);
        return {
          join: j.docs.map((d) => { const x = d.data(); return { id: d.id, name: x.name, role: x.role || '', institution: x.institution || '', invited_by: (x.invitedBy && x.invitedBy.name) || '', at: x.at, url: url('join-requests.html#r=' + d.id) }; }),
          group: g.docs.map((d) => { const x = d.data(); return { id: d.id, name: x.name, from: x.from, to: x.to, note: x.note || '', url: url('join-requests.html#g=' + d.id) }; }),
        };
      }
      case 'approve_join': case 'decline_join': return act(who, 'decideJoinRequest', { id: need(a.request_id, 'the request_id'), accept: a.action === 'approve_join' });
      // Ask the applicant to change it (#261): the lab's account emails them a link to it.
      case 'ask_join_changes': return act(who, 'joinChanges', { action: 'ask', id: need(a.request_id, 'the request_id'), note: need(a.note, 'the note: what they should change') });
      case 'approve_group': case 'decline_group': return act(who, 'groupRequest', { action: 'decide', id: need(a.request_id, 'the request_id'), accept: a.action === 'approve_group' });
      case 'set_group': {
        const email = resolve((await lab.members()).map((m) => ({ email: m.email || m._id, name: m.name || '' })), a.member, 'members');
        await asUser(who, 'update', 'members/' + String(email).toLowerCase(), { category: need(a.group, 'the group'), categoryBy: who.email, categoryAt: Date.now(), ...via.edited() });
        return { ok: true };
      }
    }
    throw httpError(400, 'Unknown action.');
  }

  async function skills(who, a){
    const name = need(a.name, 'the skill’s name');
    const now = Date.now(), stamp = { updatedAt: now, updatedBy: who.email, changeNote: String(a.change_note || '').trim() };
    const s = await db.collection('skills').doc(name).get();
    switch (a.action) {
      case 'add':
        if (s.exists) throw httpError(409, 'There’s already a skill called ' + name + '.');
        await asUser(who, 'create', 'skills', Object.assign({ name, title: a.title || name, description: need(a.description, 'a description'), body: need(a.body, 'its SKILL.md body'), files: [], createdAt: now, createdBy: who.email }, stamp), name);
        return { url: url('skill.html?skill=' + encodeURIComponent(name)) };
      case 'update': throw httpError(400, 'A change to a skill is proposed: use proposals with page "skill:' + name + '".');
      case 'delete': if (!s.exists) throw httpError(404, 'No skill called ' + name + '.'); await asUser(who, 'delete', 'skills/' + name); return { ok: true };
    }
    throw httpError(400, 'Unknown action.');
  }

  // The rota page's own callables enforce Slack identity, registration,
  // ownership, administrator status and slot revisions. Keep one action path.
  // `rota` names another rota than the group meetings' (rota-kinds.js), by its page.
  const rotaPage = (a) => { const page = Rotas.pageOf(a.rota);
    if (!Rotas.rotaOf(page)) throw httpError(400, 'No rota called ' + page + '. The rotas: ' + Rotas.all.map((r) => r.page).join(', ') + '.');
    return page; };
  const forRota = (page, data) => page === Rotas.FIRST ? data : { ...data, rota: page };
  async function groupRota(who, a){
    const action = String(a.action || ''), page = rotaPage(a);
    if (action === 'skip_meeting') {
      const access = await act(who, 'groupRotaAccess', forRota(page, {}));
      return act(who, 'moveMeeting', { kind: 'series', id: access.seriesId, scope: 'once', date: a.date, to: { cancelled: true } });
    }
    const table = {
      register: ['Register', []], leave: ['Leave', []],
      edit: ['Edit', ['slotId', 'revision', 'topic', 'projectId', 'slidesUrl', 'paperUrl', 'abstract', 'why', 'auditNote']],
      claim: ['Claim', ['slotId']], recuse: ['Recuse', ['slotId', 'revision', 'reason']],
      request_swap: ['RequestSwap', ['slotId', 'otherSlotId']],
      cancel_swap: ['CancelSwap', ['id']], retry_swap: ['RetrySwap', ['id']],
      outcome: ['Outcome', ['slotId', 'revision', 'outcome']],
      assign: ['Assign', ['slotId', 'revision', 'presenterSlackId', 'name', 'tell']], tell_assigned: ['TellAssigned', ['date']],
      offer_slot: ['OfferShort', ['slotId', 'recipientSlackId']], offer_short: ['OfferShort', ['slotId', 'recipientSlackId']], cancel_offer: ['CancelOffer', ['id']],
      answer_offer: ['AnswerOffer', ['id', 'decision']],
      save_season: ['SaveSeason', ['id', 'label', 'regularTime', 'location', 'rotationDescription', 'publicationState']],
      save_meeting: ['SaveMeeting', ['date', 'seasonId', 'slotCount', 'location']],
      configure_slot: ['ConfigureSlot', ['slotId', 'revision', 'slotType', 'topic']],
      move: ['Move', ['slotId', 'otherSlotId', 'revision', 'otherRevision']],
      pool: ['Pool', ['poolAction', 'slackId', 'slackIds', 'role']], ask: ['Ask', ['askAction', 'slotId', 'slackId']], shift: ['Shift', ['date']], draft: ['Draft', ['draftAction', 'seasonId', 'label', 'start', 'spare', 'tell']],
      create_slot: ['CreateSlot', ['date', 'slotNumber']],
      delete_slot: ['DeleteSlot', ['slotId', 'tell']], delete_meeting: ['DeleteMeeting', ['date']],
    };
    const spec = table[action];
    if (!spec) throw httpError(400, 'Unknown rota action.');
    const payload = {};
    // The pool's own action is `poolAction` here (`action` chooses pool): the callable's `action`.
    spec[1].forEach((key) => { if (a[key] !== undefined) payload[key === 'poolAction' || key === 'draftAction' || key === 'askAction' ? 'action' : key] = a[key]; });
    return act(who, 'groupRota' + spec[0], forRota(page, payload));
  }

  // ---------- reading, for acting ----------
  async function listSkills(){
    return { skills: (await lab.skills()).map((x) => ({ name: x._id, title: x.title || x.name || x._id, description: x.description || '', url: url('skill.html?skill=' + encodeURIComponent(x._id)) })) };
  }
  async function getSkill(who, a){
    const x = (await lab.skills()).find((s) => s._id === a.name);
    if (!x) throw httpError(404, 'No skill called ' + a.name + '.');
    return { name: x._id, title: x.title || '', description: x.description || '', body: x.body || '',
      files: (x.files || []).map((f) => ({ path: f.path || f.name || '', content: typeof f.content === 'string' ? f.content : '' })),
      download: SITE_URL ? url('skill.html?skill=' + encodeURIComponent(x._id)) : '' };
  }
  // What waits on someone, as the rota's page shows it and from the call it makes (groupRotaAccess), so an
  // agent is given what its person is: `offers`, the slots offered to them (to an organiser, every open offer
  // and whom it awaits); to an organiser of a rota that has them, `requests` (who asks to present at which
  // open slot) and `nominations` (who puts themselves forward for the pool). People by name and Slack id.
  async function rotaWaiting(who, page, date){
    let access;
    try { access = await act(who, 'groupRotaAccess', forRota(page, {})); }
    catch (e) { logger.warn('Rota requests unavailable to an agent', { error: String(e && e.message || e) }); return {}; }
    if (!access || !access.slackId) return {};
    const name = Object.fromEntries((access.people || []).map((p) => [p.slackId, p.name || '']));
    const person = (id) => ({ slack_id: id, name: name[id] || '' });
    const slot = (x) => !date || x.date === date ? { slot_id: x.slotId, date: x.date, slot: x.slotNumber, url: url(page + '?date=' + encodeURIComponent(x.date) + '&slot=' + encodeURIComponent(x.slotNumber)) } : null;
    const pool = access.admin && access.pool || {};
    return {
      offers: (access.offers || []).map((o) => { const at = slot(o);
        return at && { id: o.id, ...at, for_you: !!o.mine, expires_at: o.expiresAt || 0, ...(o.recipientSlackId ? { to: person(o.recipientSlackId), message: o.notificationState || '' } : {}) }; }).filter(Boolean),
      ...(pool.asks ? { requests: pool.asks.map((r) => { const at = slot(r); return at && { ...at, ...person(r.slackId), asked_at: r.at || 0 }; }).filter(Boolean) } : {}),
      ...(pool.nominations ? { nominations: pool.nominations.map(person) } : {}),
    };
  }
  async function listGroupRota(who, a){
    const [seasons, meetings, slots, people, seriesList] = await Promise.all([lab.rotaSeasons(), lab.rotaMeetings(), lab.rotaSlots(), lab.people(), lab.series()]);
    const page = rotaPage(a), rota = Rotas.rotaOf(page), series = seriesList.find((s) => s.page === page);
    const manager = series && ((series.organisers || []).includes(who.email) || await isFullWrite(who.email));
    if (!series || (!manager && (series.hidden || !(await seesEvent(who.email, series))))) return { url: url(page), seasons: [], meetings: [], slots: [] };
    const published = new Set(seasons.filter((s) => Rotas.ownsSeason(page, series._id, s) && (manager || s.publicationState === 'published')).map((s) => s._id));
    const visible = [];
    // Seeing the series is seeing its meetings.
    for (const m of meetings) if (m.series === series._id && published.has(m.seasonId) && (!a.date || m.date === a.date)) visible.push(m);
    const dates = new Set(visible.map((m) => m.date));
    const names = Object.fromEntries(people.map((p) => [p.slackId || p._id, p.name || '']));
    return { url: url(page), ...await rotaWaiting(who, page, a.date), seasons: seasons.filter((s) => published.has(s._id)).map((s) => ({ id: s._id, label: s.label, regular_time: s.regularTime, location: s.location })),
      meetings: visible.map((m) => { const mv = (series.meetingMoved || {})[m.date], mt = series.meeting || {}, moved = mv && !mv.cancelled ? mv : null;
        return { date: moved ? moved.date : m.date, ...(moved ? { moved_from: m.date } : {}), start_time: moved ? moved.time : mt.time || '', location: m.location || '',
          status: (mv && mv.cancelled) || m.status === 'skipped' ? 'skipped' : m.status || 'scheduled', skip_reason: m.skipReason || '', url: url(page + '?date=' + m.date) }; }),
      slots: slots.filter((s) => s.seriesId === series._id && dates.has(s.meetingId)).map((s) => ({ id: s._id, date: s.date, slot: s.slotNumber, slot_type: s.slotType === 'discussion' ? 'discussion' : 'presentation',
        presenter: s.slotType === 'discussion' ? 'BOLD' : names[s.presenterSlackId] || s.legacyName || 'Open slot', unresolved: s.slotType === 'discussion' ? false : !!(s.presenterSlackId && !names[s.presenterSlackId]) || !!(s.legacyName && !s.presenterSlackId),
        topic: s.topic || '', project_id: s.projectId || '', slides: s.slidesUrl || '', ...(rota.paper ? { paper: s.paperUrl || '', abstract: s.abstract || '', why: s.why || '' } : {}), outcome: s.outcome || 'unconfirmed', revision: s.revision || 0, pending_action_id: s.pendingActionId || '',
        url: url(page + '?date=' + encodeURIComponent(s.date) + '&slot=' + encodeURIComponent(s.slotNumber)) })) };
  }

  const S = (props, required) => ({ type: 'object', properties: props, required: required || ['action'] });
  const str = (d) => ({ type: 'string', description: d });
  // The rota tools are the group meetings' unless `rota` names another (rota-kinds.js).
  const OTHER_ROTAS = Rotas.all.filter((r) => !r.first);
  const ROTA_ARG = { type: 'string', enum: Rotas.all.map((r) => r.page), description: 'The rota, by its page (default: ' + Rotas.FIRST + ').' };
  const ROTA_NOTE = 'The same for ' + OTHER_ROTAS.map((r) => r.the + ' (rota: ' + r.page + ')').join(', ') + '.';
  const READ = [
    { name: 'list_group_rota', description: 'Published group meeting dates and slots, including presenter, topic, slides, outcome, project link and stable slot revision. Also what waits on your person: offers (slots offered to them: group_rota answer_offer) and, if they organise the rota, every open offer, requests (who asks to present at an open slot: group_rota ask, askAction approve or decline) and nominations (who puts themselves forward for the presenter pool: group_rota pool, poolAction accept or dismiss). A date narrows the result. ' + ROTA_NOTE,
      inputSchema: S({ date: str('Optional YYYY-MM-DD meeting date.'), rota: ROTA_ARG }, []), run: listGroupRota },
    { name: 'list_benchmarks', description: 'Read the Problem Bank. The default lists problems and latest verifiers. For a project proposal, problem_choices lists active research questions and releases lists reusable pinned verifiers.',
      inputSchema: S({view:ACTIONS(['problems','releases','problem_choices']),cursor:{description:'Pass back the cursor returned for this view. For GET requests, encode the release cursor as JSON.'}}, []),
      run: (who,a) => {
        const views = {problems:'list', releases:'benchmark_catalogue', problem_choices:'open_choices'};
        const view = a.view || 'problems';
        if (!Object.hasOwn(views,view)) throw httpError(400,'Choose problems, releases, or problem_choices.');
        let cursor = a.cursor;
        if (view === 'releases' && typeof cursor === 'string') {
          try { cursor = JSON.parse(cursor); } catch { throw httpError(400,'Invalid release page cursor.'); }
        }
        return act(who,'benchmarkRegistry',{action:views[view],cursor});
      } },

    { name: 'read_page', description: 'The BOLDiquette or a how-to guide in full, with each part’s id (for commenting and proposing changes) and the open proposed changes; or one part of it.',
      inputSchema: S({ page: str('"boldiquette", or a guide’s slug (in its url: guide.html?guide=<slug>).'), part: str('Only this part: its id.') }, ['page']), run: readPage },
    { name: 'list_skills', description: 'The lab’s Claude skills (Skills page).', inputSchema: S({}, []), run: listSkills },
    { name: 'get_skill', description: 'One skill: its SKILL.md and files, to use or install it.', inputSchema: S({ name: str('The skill’s name.') }, ['name']), run: getSkill },
  ];
  const WRITE = [
    {name:'pan_projects', description:'For existing pan-projects, preview membership and channel changes, or convert an existing project between normal and pan. Create pan-projects through projects(action=register, project_kind=pan), using the normal proposal workflow. Call preview first, show every returned effect to your person and obtain confirmation before apply. Use the confirmation digest from that exact preview; conversions back remove all linked-project relationships and inherited-only members. The same project permissions and stale-preview checks apply as on the site.',
      inputSchema:S({action:ACTIONS(['choices','snapshot','preview','apply']),operation:ACTIONS(['update']),id:str('Stable project ID'),kind:ACTIONS(['normal','pan']),channelName:str('Rename the private pan- channel; keep the existing channel ID'),linkedProjectIds:{type:'array',items:{type:'string'}},confirmation:str('The digest returned by preview, after showing its effects and obtaining confirmation')}),run:async(who,a)=>{
        const pool=await lab.people(), data={...a};
        const result=await act(who,'panProjects',data), identities=new Map(pool.map(p=>[String(p.email || '').toLowerCase(),p.slackId || p.name || 'BOLD member']));
        const clean=v=>typeof v==='string'?(identities.get(v.toLowerCase()) || (/^[^ @]+@[^ @]+$/.test(v)?'BOLD member':v)):Array.isArray(v)?v.map(clean):v && typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[clean(k),clean(x)])):v;
        return clean(result);
      }},
    { name: 'group_rota', run: groupRota,
      description: 'The group meeting rota: BOLD-internal members and above are included automatically; register resumes participation after leaving. Presenters can edit their assigned talk, claim an open presentation slot, decline a slot with a private reason, request a confirmed slot swap, or accept or decline a slot offered to them (answer_offer: the slot’s pending action id and a decision; it is also in their To do). Series organisers, PIs and admins can set outcomes, put someone on a slot at once (assign: presenterSlackId from the roster, or name for someone outside it; neither opens the slot; whoever is put on or taken off a slot of a meeting to come is told), offer slots (and withdraw an offer), remove a slot of a meeting to come, manage seasons and meetings, configure an empty slot as a BOLD group discussion with a title, skip an upcoming meeting, or remove an untouched new meeting. BOLD discussions have no Slack presenter and cannot be claimed or swapped. Skipping uses the Calendar cancellation flow, which may email Google Calendar guests. Swap and offer actions tell the other person, on BOLD.OS and Slack. All actions use the same callables and permissions as the rota page. ' + ROTA_NOTE + ' Where organisers set the presenters (the reading group), assign takes anyone in the roster, and they move a presenter with their paper to another slot (otherSlotId, otherRevision), which messages nobody; nobody is told of a meeting in a draft. Its presenter pool (action pool, with poolAction): anyone who sees the rota nominates themselves, withdraws or leaves; organisers add people (slackId, slackIds) or everyone BOLD-internal with a role (addRole), remove them, and accept or dismiss a nomination. There an open slot isn’t claimed but asked for (action ask, with askAction and slotId): anyone who sees the rota asks or withdraws, which sends its organisers a Slack message; an organiser approves (slackId: whose request), which puts them on the slot and in the pool, or declines, each sending whoever asked a Slack message. shift pushes everyone from a date on back a week, up to the first meeting with nobody on it. draft (with draftAction) draws a draft rota from the pool (label, start, spare; or seasonId to draw one again), seen by organisers only, then publishes or discards it (seasonId); publishing shows it to everyone who sees the rota and sends each presenter a Slack message with their date (tell: false to leave that for later, then draftAction tell). Declining a slot there tells its organisers, with the reason.',
      inputSchema: S({ rota: ROTA_ARG, action: ACTIONS(['register', 'leave', 'edit', 'claim', 'recuse', 'request_swap', 'cancel_swap', 'retry_swap', 'outcome', 'assign', 'tell_assigned', 'offer_slot', 'cancel_offer', 'answer_offer', 'save_season', 'save_meeting', 'configure_slot', 'move', 'pool', 'ask', 'shift', 'draft', 'create_slot', 'delete_slot', 'delete_meeting', 'skip_meeting']),
        slotId: str('Stable slot id, from the rota.'), otherSlotId: str('Swap target slot id.'), id: str('Swap id, offer id (the slot’s pending action) or season id, depending on action.'),
        revision: { type: 'integer', description: 'The slot revision shown by the rota; stale edits fail.' }, otherRevision: { type: 'integer', description: 'For move: the other slot’s revision.' },
        presenterSlackId: str('For assign: the presenter’s Slack id, from the roster.'), poolAction: ACTIONS(['nominate', 'withdraw', 'leave', 'add', 'addRole', 'remove', 'accept', 'dismiss']), askAction: ACTIONS(['ask', 'withdraw', 'approve', 'decline']), slackId: str('For pool add, remove, accept and dismiss, and ask approve and decline: whose.'), slackIds: { type: 'array', items: { type: 'string' }, description: 'For pool add: several people.' }, role: str('For pool addRole: the members’ role, e.g. PhD student.'), draftAction: ACTIONS(['draw', 'publish', 'discard', 'tell']), tell: { type: 'boolean', description: 'For assign and delete_slot on a meeting to come: false to not tell whoever is put on the slot or taken off it (they are told by default; tell_assigned with the meeting’s date tells them later). For draft publish: false publishes without messaging the presenters.' }, start: str('For draft draw: the first date, YYYY-MM-DD, one of the rota’s own.'), spare: { type: 'integer', minimum: 0, maximum: 12, description: 'For draft draw: open weeks at the end.' }, name: str('For assign: a presenter outside the roster, by name.'),
        topic: str('Talk topic, up to 140 characters (a paper’s title, up to 300, on a paper rota).'), projectId: str('Optional linked project id.'), slidesUrl: str('Optional HTTPS slides link.'), paperUrl: str('A paper rota’s slot (the reading group): the paper’s HTTPS link.'), abstract: str('A paper rota’s slot: the paper’s abstract, up to 5,000 characters.'), why: str('A paper rota’s slot: why this paper, one or two sentences.'), auditNote: str('Administrator correction note.'),
        reason: str('Recusal reason: private on the group meetings, seen by the organisers where they set the presenters.'),
        outcome: ACTIONS(['unconfirmed', 'presented', 'did-not-present']), recipientSlackId: str('Verified recipient Slack id.'), decision: ACTIONS(['accept', 'decline']),
        date: str('Meeting date, YYYY-MM-DD.'), slotNumber: { type: 'integer' }, slotCount: { type: 'integer', minimum: 1, maximum: 12, description: 'Number of meeting slots, for save_meeting.' }, slotType: ACTIONS(['presentation', 'discussion']), seasonId: str('Season id.'),
        location: str('Meeting location.'), label: str('Season label.'), regularTime: str('Season regular time.'),
        rotationDescription: str('Season rotation description.'), publicationState: ACTIONS(['draft', 'published']) }) },
    { name:'create_open_problem', description:'Save a scientific problem. Select its definer from the lab roster and its category: method (its solutions are scored by a verifier), benchmark (building the benchmark is the goal) or open_question (an observation or a high-level idea to follow; give only its title and inspiration). Projects and collaborators are optional. Ask about verifier reminders for a method problem only.',
      inputSchema:S({title:str('Problem title'),owner_id:str('Slack ID of the problem definer'),significance:str('Why it matters'),
        difficulties:str('What makes it difficult'),existing_solutions:str('Current frontier'),collaborators:str('Collaborator names'),
        projects:{type:'array',items:{type:'object',properties:{id:str('Project ID'),board:str('Board ID if applicable')},required:['id']}},
        category:{type:'string',enum:['method','benchmark','open_question'],description:'The problem’s category. Only a method problem needs a verifier. Without it, builds_benchmark decides: a benchmark or a method.'},
        inspiration:str('An open question’s inspiration: an observation or a high-level idea. Required for an open question, which needs no significance, difficulties or existing_solutions.'),
        builds_benchmark:{type:'boolean',description:'This problem builds a benchmark and skips the verifier step. Older form of category: benchmark.'},
        reminders:{type:'boolean',description:'Required for a method problem. Choose whether to receive verifier reminders.'},request_id:str('Stable request UUID')},['title','owner_id','request_id']),
      run:(who,a)=>act(who,'benchmarkRegistry',{...a,action:'create'}) },
    { name: 'register_benchmark', description: 'Register an implemented evaluator from AutoKaggle Lite in the Problem Bank, linked to its Lite session. A project is optional. The server derives its stage from the evidence, shown as reported by AutoKaggle. Approval is a PI’s or admin’s, on the page; a release is written once. Retries reuse the same registration key. This saves lab records; it sends no messages or invitations.',
      inputSchema: S({registration:{type:'object',description:'The bold.autokaggle.registration.v1 record from the validated release.'}},['registration']),
      run: (who,a) => act(who,'benchmarkRegistry',{action:'register',registration:a.registration}) },
    { name:'edit_problem',description:'Edit a field of a problem or archive it. A verifier contract belongs to its released version.',
      inputSchema:S({problem_id:str('Problem Bank ID'),changes:{type:'object',description:'Only fields to change: title, owner_id, significance, difficulties, existing_solutions, projects, collaborators, archived, category (method, benchmark or open_question), inspiration, builds_benchmark.'}},['problem_id','changes']),
      run:(who,a)=>act(who,'benchmarkRegistry',{...a,action:'update'}) },
    { name: 'comments', run: comments,
      description: 'Comment on the BOLDiquette or a guide, as on the page: add (on words quoted from a part), reply, on_proposal (discuss a proposed change: its conversation, started or added to), edit or delete your own, resolve, or to_conversation: make a thread a conversation (copied to Conversations with its replies, each by whoever wrote it; it goes on there and takes no more replies here: everyone who sees Conversations is told, so ask your person first). People tagged or replied to get Slack messages.',
      inputSchema: S({ action: ACTIONS(['add', 'reply', 'on_proposal', 'edit', 'resolve', 'delete', 'to_conversation']), page: str('"boldiquette" or a guide’s slug.'), part_id: str('add: the part (read_page).'),
        topic_id: str('to_conversation: the topic chosen by your person (list_conversation_topics).'), quote: str('add: words from the part, exactly as written.'), text: str('The comment (Markdown, @Name to tag).'), comment_id: str('reply, edit, resolve, delete, to_conversation.'), proposal_id: str('on_proposal.') }, ['action', 'page']) },
    { name: 'proposals', run: proposals,
      description: 'Propose a change to the BOLDiquette, a guide, a skill or a tool: this is how BOLD.OS, and the MCP with it, improves itself. Every change is a commit on a proposed change (a branch of the site, with its own page, as a pull request): propose opens one with it, or, given branch, adds it to that open one (anyone may commit to any), so one proposed change can change several pages together. Anyone BOLD-internal who hasn’t committed to it (a PI or admin, for the BOLDiquette) accepts it, all its pages at once; with no decision for 7 days after its last commit, it’s accepted by itself. Actions: propose (with a note on why), withdraw (whoever opened it, or a PI or admin), or, for anyone BOLD-internal (PIs and admins for the BOLDiquette), accept or decline (proposal_id: its id). ' +
        'For the BOLDiquette or a guide: kind add, edit or remove a part (read_page). For a skill (page "skill:<name>", get_skill): its new title, description or body (SKILL.md’s instructions), and its files (set_files, remove_files, or all of them in files); a new name proposes a new skill. ' +
        (lists.all.some((d) => d.own) ? 'For an item of a list (page "<list>:<id>"; lists: ' + lists.all.filter((d) => d.own).map((d) => d.key + ' (' + ['title', 'description'].concat(d.fields.map((f) => f.key)).join(', ') + ')').join('; ') + '): its title, description and fields; "<list>:" without an id adds one, on the list at once, on probation for ' + lists.PROBATION_DAYS + ' days (tell your person first); remove: true proposes removing it. ' : '') +
        'For a tool (page "tool:<name>", list_tools): its title, description, acting, input and code; a new name proposes a new tool; remove: true proposes removing it.',
      inputSchema: S({ action: ACTIONS(['propose', 'withdraw', 'accept', 'decline']), page: str('"boldiquette", a guide’s slug, "skill:<name>" or "tool:<name>".'), kind: ACTIONS(['add', 'edit', 'remove']),
        reviewer: str('propose: the Slack id of whom you’d like to review it (find_people: the id in their profile address, person.html?id=<id>); they’re asked to, and anyone else who may still can decide it. Someone BOLD-internal or above who hasn’t committed to it (a PI or admin, for the BOLDiquette).'),
        branch: str('propose: the open proposed change to add this commit to (its id, from the result of an earlier propose or its page’s address, proposal.html?b=<id>). Without it, a new one is opened.'),
        part_id: str('edit, remove: the part. add: optional, its id (else a new one).'), title: str('The part’s title, or the skill’s.'), body: str('The part’s text (Markdown), or the skill’s instructions.'), section: str('Its section (tab).'),
        description: str('A skill’s description.'), files: { type: 'array', description: 'A skill: all its files (besides SKILL.md).', items: { type: 'object', properties: { path: str(''), content: str('') }, required: ['path'] } },
        set_files: { type: 'array', description: 'A skill: files to add or replace.', items: { type: 'object', properties: { path: str(''), content: str('') }, required: ['path'] } },
        remove_files: { type: 'array', items: { type: 'string' }, description: 'A skill: paths to remove.' },
        acting: { type: 'boolean', description: 'A tool: whether it writes or calls the site’s functions.' },
        input: { type: 'object', description: 'A tool: its inputs, { name: { type, description, required } }.' },
        code: str('A tool: the body of an async function (input, bold) returning JSON.'),
        fields: { type: 'object', description: 'An item of a list: its fields.' },
        remove: { type: 'boolean', description: 'A tool or an item of a list: propose removing it.' },
        note: str('propose: what you changed and why.'), proposal_id: str('withdraw, accept, decline: the proposed change’s id.') }, ['action', 'page']) },
    { name: 'projects', run: projects,
      description: 'Projects, as on the Projects page and a project’s page; each is a northstar, a moonshot or a stepping stone (level: project), part of what’s above it (parents, required: a moonshot of northstars, a stepping stone of moonshots or of problems it explores). Propose a new one (register: with its Slack channel, and gpu_hours only if it needs more than the standard compute allowance; once approved (at once for BOLD-internal and above within the allowance), the channel, created if new, its meeting, slides and notes are made), update its fields (a new Slack channel name renames the old channel), remove it, join or leave it, follow or unfollow it (hear of its new conversations without joining it; following also invites you to its Slack channel if you could join it), update your own roles and weekly hours (set_commitment), mark it ongoing (start: being worked on) or back to approved, not started (plan), mark it complete or reopen it, set, remove, pause or resume its weekly meeting, or submit it to a venue on the board.',
      inputSchema: S({ problem_id:str('Required to register a stepping stone. Choose an active problem from list_benchmarks(view=problem_choices).'),
        verification_plan:{type:'object',description:'A stepping stone\u2019s. Link releases from list_benchmarks(view=releases), explain why and when you will add a verifier, or choose benchmark if the project builds one. Choose the project verification plan explicitly, independently of its problem. For an open-question problem, open_question is also available and requires no verifier.',properties:{mode:ACTIONS(['linked','deferred','benchmark','open_question']),releaseIds:{type:'array',items:{type:'string'}},reason:str('Required for deferral.'),expectedOnboarding:str('Required for deferral: expected date or time frame.')},required:['mode']}, action: ACTIONS(['register', 'update', 'remove', 'join', 'leave', 'start', 'plan', 'complete', 'reopen', 'set_commitment', 'follow', 'unfollow', 'set_meeting', 'remove_meeting', 'pause_meeting', 'resume_meeting', 'submit_to_venue']),
        project_kind:ACTIONS(['normal','pan']), linked_project_ids:{type:'array',items:{type:'string'},description:'register: pan-project links, approved projects you can edit.'}, id: str('The project id (list_projects), for all but register.'), title: str(''), abstract: str('A pan-project’s, moonshot’s or northstar’s (a stepping stone has pitch_parts).'),
        one_liner: str('register, update: the one sentence you’d say of it, should it be in the news; one line, its Markdown only bold, italic, links and $LaTeX$, at most ' + pitchModel.ONE_LINER_MAX + ' characters (optional).'),
        pitch_parts: { type: 'object', description: 'register, update: a stepping stone’s pitch (BOLDiquette › Research Project Lifecycle › Write the pitch), every part required to register; update changes the parts given. Markdown. Its abstract is the parts joined, as plain text.', properties: Object.fromEntries(pitchModel.PIECES.map((x) => [x.key, str(x.label + ' (about ' + x.words + ' words, at most ' + pitchModel.MAX_CHARS + ' characters): ' + x.ask)])) }, keywords: { type: 'array', items: { type: 'string' } },
        slack_channel: str('register, update: "proj-…".'), gpu_hours: { type: 'number', description: 'register: only if it needs more than the standard compute allowance, the GPU hours it needs' }, overleaf: str('update'), arxiv: str('update'), pitch: str('update: the pitch deck link'), compute: str('update: the compute estimate'),
        commitment: {type: 'object', description: 'Your own commitment, required to register, join or set_commitment.', required: ['roles', 'hoursPerWeek'],
          properties: {roles: {type: 'array', minItems: 1, uniqueItems: true, items: ACTIONS(commitmentModel.roles)}, hoursPerWeek: {type: 'number', minimum: 0, description: 'Total across all selected roles.'}}},
        meeting: { type: 'object', description: 'register, set_meeting: London time.', properties: { day: ACTIONS(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']), time: str('HH:MM'), minutes: { type: 'integer', enum: [30, 45, 60, 90, 120] }, every: { type: 'integer', enum: [1, 2, 3, 4] }, until: str('YYYY-MM-DD (optional)') } },
        venue: str('submit_to_venue: the venue’s name, e.g. "ICLR 2027".'),
        level: ACTIONS(['northstar', 'moonshot', 'project']), parents: { type: 'array', items: { type: 'string' }, description: 'register, update: what it’s part of, by project id: a moonshot’s northstars, a stepping stone’s moonshots (list_projects gives each one’s level).' },
        problems: { type: 'array', items: { type: 'string' }, description: 'register, update: a stepping stone’s problems in the Problem Bank, by id, if it explores them (instead of, or as well as, moonshots).' },
        connection: str('register, update: how it connects to what it’s part of.') }) },
    { name: 'work', run: work,
      description: 'A project’s board (its Board tab): list everything on it (its cards, its repositories’ issues and pull requests, and on BOLD OS’s everything on BOLD.OS waiting on someone that you can see: proposed changes and requests), each with its type (code, content, request), who it’s from and who’s on it, or add, update, move or remove a card, or read (comments) and add to (comment) a card’s conversation: a thread in Conversations, about the project (the first message starts it; whoever made the card, its assignees and whoever’s in it hear of a reply: tell your person first). A card can be in one of the board’s milestones (set in Board settings), whose progress the board shows, and have labels, several (e.g. Good first issue: something someone new can take on by themselves). Anyone who can edit projects adds a card; whoever made it and whom it’s assigned to change and move it, as do the project’s people, PIs and admins. Link the card to its pull request, issue or proposal so it moves along with it. Adding one posts it in the project’s Slack channel: tell your person that first, or pass post_in_channel: false. A comment sends whoever made the card, its assignees and whoever has commented a Slack message, and moving a card to done tells whoever raised it: tell your person first. Move the cards you work on as you go: doing when you start, review while it waits on someone, done once it’s live.',
      inputSchema: S({ post_in_channel: { type: 'boolean', description: 'add: post it in the project’s Slack channel (default true)' }, action: ACTIONS(['list', 'add', 'update', 'move', 'remove', 'comments', 'comment', 'to_conversation']), project_id: str('The project id (list_projects).'), card_id: str('update, move, remove, comments, comment, to_conversation (list gives it).'), text: str('comment: what you say (Markdown).'),
        title: str('add, update'), description: str('add, update: what it is (Markdown), shown on the card’s page.'), type: ACTIONS(['code', 'content', 'request', 'other']), column: Object.assign(ACTIONS(['todo', 'doing', 'review', 'done']), { description: 'add, update, move: a card made on the board never waits for review: review puts it in done.' }), assign_to: str('add, update: a person’s name or email ("me" for you; "" for nobody).'),
        milestone: str('add, update: the milestone it’s in, by name (list gives the board’s milestones; "" for none).'),
        labels: { type: 'array', items: { type: 'string' }, description: 'add, update: its labels, the whole list (several a card, unlike its one milestone; e.g. "Good first issue"; [] for none).' },
        links: { type: 'array', items: { type: 'string' }, description: 'add, update: https://… links: a GitHub pull request or issue, a proposal, anything.' } }, ['action', 'project_id']) },
    { name: 'presentations', run: presentations,
      description: 'A project’s presentations (its page’s Meetings): add, update or remove a talk about it, with where it was given (one of the site’s events, a venue, or a name) and its slides and recording links.',
      inputSchema: S({ action: ACTIONS(['add', 'update', 'remove']), project_id: str('The project id.'), presentation_id: str('update, remove (get_project lists them).'),
        title: str(''), type: ACTIONS(['research-talk', 'pitch', 'keynote']), date: str('YYYY-MM-DD'), presenter: str('Who gave it (default: you).'),
        event: str('Where: one of the site’s events (name or slug).'), venue: str('Or: a venue on the board.'), where: str('Or: anywhere else, by name.'), slides: str('https://…'), recording: str('https://…') }, ['action', 'project_id']) },
    { name: 'introductions', run: introductions,
      description: 'Introductions (Service desk): offer to introduce people to an organisation you know (no names: the organisation, and a team or area), edit or withdraw your offer (open requests on it are closed), ask on someone’s offer, answer a request asked of you (accept, decline, done), or withdraw your request. The other person gets a Slack message.',
      inputSchema: S({ action: ACTIONS(['offer', 'edit_offer', 'withdraw_offer', 'ask', 'accept', 'decline', 'done', 'withdraw_request']), organisation: str(''), area: str(''),
        offer_id: str('list_introduction_offers'), why: str('ask: what you’d like and why'), request_id: str('my_items'), note: str('accept, decline: a note for them') }) },
    { name: 'letters', run: letters,
      description: 'Recommendation letters (Service desk): ask someone in BOLD for one (optionally naming a first drafter, such as the PhD student you worked with, who writes a first draft for the referee), update or withdraw your request; as a referee, acknowledge it and mark each recipient submitted (or not); as a first drafter, send the draft (only the referee reads it). Only the people on a request see it; the others get a Slack message.',
      inputSchema: S({ action: ACTIONS(['ask', 'update', 'withdraw', 'acknowledge', 'mark_submitted', 'unmark_submitted', 'send_draft']), request_id: str('my_items'), referee: str('ask: their name'),
        first_drafter: str('ask, update: their name ("nobody" for none)'), draft_text: str('send_draft: the draft'), draft_url: str('send_draft: https://… link to it (text, link or both)'), draft_note: str('send_draft: a note for the referee (optional)'),
        purpose: str(''), cv: str('https://… link to your CV'), how_worked: str('How you have worked together, and what you did yourself.'), statement: str('https://… (optional)'), best: str('(optional)'), extra: str('(optional)'),
        recipients: { type: 'array', items: { type: 'object', properties: { name: str(''), url: str(''), deadline: str('YYYY-MM-DD'), sent_by: ACTIONS(['writer', 'requester']) }, required: ['name'] } },
        recipient: str('mark_submitted: the recipient’s name'), letter_url: str('mark_submitted, when you send it yourself') }) },
    { name: 'supervision', run: supervision,
      description: 'Supervision meetings (PhD and Master students’): ask a student to join theirs, withdraw your request; as the student, approve or decline someone’s request. The other gets a Slack message.',
      inputSchema: S({ action: ACTIONS(['ask_to_join', 'withdraw', 'approve', 'decline']), student: str('ask_to_join: their name'), note: str(''), request_id: str('my_items') }) },
    { name: 'lab_meetings', run: labMeetings,
      description: 'Recurring events that meet every 1–4 weeks at a set time (Events; series.html), such as a weekly reading group: add one (it starts hidden, and nobody is invited, until one of its organisers releases it), change, pause, resume, release, hide or delete one you organise (PIs and admins: any); join or leave one that is opt-in. Releasing one has Google Calendar invite everyone it invites: tell your person that, and who, before you do it. Google Calendar sends the invitations.',
      inputSchema: S({ action: ACTIONS(['add', 'update', 'join', 'leave', 'pause', 'resume', 'release', 'hide', 'delete']), meeting: str('Its name or id (all but add).'),
        title: str(''), description: str(''), day: ACTIONS(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']), time: str('HH:MM, London time'), minutes: { type: 'integer', description: '15–240, in 15s (default 60)' },
        every: { type: 'integer', description: 'Every N weeks, 1–4 (default 1)' }, until: str('YYYY-MM-DD, optional last day'), link: str('Its own meeting link (https), instead of a new Google Meet'),
        invite: ACTIONS(['join', 'everyone', 'associate', 'internal', 'staff', 'exec']), visible: ACTIONS(['public', 'everyone', 'associate', 'internal', 'staff', 'exec']) }) },
    { name: 'meetings', run: (who, a) => act(who, 'meeting', { action: a.action === 'invitees' ? 'invitees' : a.action === 'add' ? 'add' : 'channels', channel: a.channel,
        title: a.title, date: a.date, time: a.time, minutes: a.minutes || 60, every: a.every || 0, notes: a.description || '', link: a.link || '' }),
      description: 'Set up a meeting with everyone in one of your Slack channels, as /meeting in Slack and + Add meeting on the Calendar do: list your channels, see whom a meeting in one would invite (its members with a BOLD.OS account), or add one, once or every 1–4 weeks, from the lab’s Google account with a new Google Meet unless you give a link. Adding has Google Calendar email the invitations to all of them: tell your person that, and who (invitees), before you do it. To change or cancel it afterwards, your person does on the Calendar (calendar.html).',
      inputSchema: S({ action: ACTIONS(['channels', 'invitees', 'add']), channel: str('invitees, add: its id (channels lists them) or #name'), title: str('add'), date: str('add: YYYY-MM-DD'), time: str('add: HH:MM, London time'),
        minutes: { type: 'integer', description: 'add: 5–480, in 5s (default 60)' }, every: { type: 'integer', description: 'add: 0 once (default), or every 1–4 weeks' },
        description: str('add: what it’s about, an agenda (optional)'), link: str('add: its own meeting link (https), instead of a new Google Meet') }) },
    { name: 'profile', run: profile,
      description: 'Your profile and place in BOLD: update your details, ask to move to another group (Who is BOLD: gives the page where your person accepts what the group asks of them and sends it; the PIs and admins decide), withdraw that request, say who invited you to the BOLD Slack, confirm (or deny) that you invited someone who says you did, and set your profile photo (your Slack photo, a new image, or none: your initials).',
      inputSchema: S(Object.assign({ action: ACTIONS(['update', 'ask_group', 'withdraw_group_request', 'set_inviter', 'confirm_invite', 'deny_invite', 'use_slack_photo', 'set_photo', 'remove_photo']) },
        ...Object.keys(PROFILE).map((k) => ({ [k]: k === 'pillars' ? { type: 'array', items: { type: 'string' } } : k === 'list_on_website' ? { type: 'boolean' } : str('update') })),
        { group: ACTIONS(['exec', 'staff', 'internal', 'associate', 'pan']), note: str(''), request_id: str(''), inviter: str('set_inviter: their name ("" for nobody)'), member: str('confirm_invite, deny_invite: the member’s name'), image: str('set_photo: the image, base64 (JPEG, PNG or WebP, 256 KB at most)') })) },
    { name: 'events', run: events,
      description: 'The lab’s events: add one (it starts hidden, until you release it), update, release, hide or delete one you added or whose series you organise (PIs and admins: any). Releasing one has Google Calendar invite its group: tell your person that, and who, before you do it.',
      inputSchema: S({ action: ACTIONS(['add', 'update', 'release', 'hide', 'delete']), event: str('Its name or slug (all but add).'), title: str(''), start: str('YYYY-MM-DD'), end: str('YYYY-MM-DD'), place: str(''), description: str(''), visible: ACTIONS(['public', 'everyone', 'associate', 'internal', 'staff', 'exec']) }) },
    { name: 'requests', run: requests,
      description: 'PIs and admins: requests to join BOLD and to change group (the Requests page): list the open ones, approve or decline them (a request to join only if it names you as inviting them, or names nobody; a change of group, any), propose changes to a request to join instead (ask_join_changes, with a note saying what to change: the lab’s Google account emails it to them with a link to their form; tell your person first), or set someone’s group.',
      inputSchema: S({ action: ACTIONS(['list', 'approve_join', 'decline_join', 'ask_join_changes', 'approve_group', 'decline_group', 'set_group']), request_id: str(''), note: str('ask_join_changes: what they should change'), member: str('set_group: their name'), group: ACTIONS(['exec', 'staff', 'internal', 'associate', 'pan']) }) },
    { name: 'skills', run: skills,
      description: 'PIs and admins: add a new Claude skill, or delete one. Changing a skill is a proposal, by anyone (proposals, page "skill:<name>").',
      inputSchema: S({ action: ACTIONS(['add', 'delete']), name: str('The skill’s name.'), title: str(''), description: str(''), body: str('SKILL.md body'), change_note: str('What changed') }, ['action', 'name']) },
  ];
  WRITE.forEach((t) => { t.write = true; if (t.name === 'group_rota' || t.name === 'comments' || t.name === 'events' || t.name === 'lab_meetings' || t.name === 'skills' || t.name === 'projects' || t.name === 'presentations') t.destructive = true; });
  return { READ, WRITE, asUser, toFields, idTokenFor };
};
module.exports.toFields = toFields;
