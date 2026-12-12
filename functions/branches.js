'use strict';
// Branches of the site (#324, 2026-11-11): every change to the BOLDiquette, a guide, a skill or a tool is made
// on a branch, as on GitHub. A branch (branches/{id}: { title, description, status open | accepted | declined |
// withdrawn | draft, by, at, contributors, pages, editedAt, decidedBy… }) is a proposal of the whole site (or, as a
// draft, not yet: Save draft opens one; nobody is told and it can't be decided until it's marked ready): each page it
// changes keeps its part of it where that page's proposals live, under the branch's own id
// (<collection>/<slug>/proposals/<branch id>, `branch: <id>`): on the BOLDiquette and the guides a batch whose
// changes are its commits, each with who made it and when; on a skill or tool the whole of it as proposed, its
// commits listed. Anyone who can edit a page commits to any open branch (branchCommit, the server only: the
// rules allow no client writes); anyone BOLD-internal who hasn't committed to it (a PI or admin, for the BOLDiquette) accepts or declines it, all its pages
// together or none (decideBranch), or, with nobody deciding for AUTO_DAYS, it's accepted by itself (acceptDueBranches); its author or a PI withdraws it. The pages are drawn as the branch you're
// on makes them (bold.js BOLD.branch), and each branch has its page, as a pull request (proposal.html?b=<id>).

// The lists (functions/collections.js): something new on any of them is proposed on a branch too.
const lists = require('./collections');

const MAX_COMMITS = 50, MAX_PAGES = 20, MAX_TITLE = 120, MAX_DESCRIPTION = 5000, MAX_NOTE = 300, MAX_SIZE = 400000;
const ID = /^[A-Za-z0-9]{1,40}$/, SLUG = /^[a-z0-9_-]{1,64}$/, PART = /^[A-Za-z0-9_-]{1,64}$/;
const PART_KINDS = ['about', 'edit', 'add', 'remove', 'move', 'restore', 'access'];
const WHOLE = { skills: ['skill', 'new'], agentTools: ['tool', 'new', 'delete'] };
const WHOLE_KEYS = { skills: ['title', 'description', 'body', 'files'], agentTools: ['title', 'description', 'acting', 'input', 'code'] };
const COLLECTIONS = ['handbook', 'guides', 'skills', 'agentTools'].concat(lists.stores.filter((s) => s !== 'guides'));
// What can be proposed on a list's items: a new one; and, where its pages are the shared ones, changing and removing one.
const listKinds = (store) => lists.changeable(lists.of(store)) ? ['new', 'item', 'delete'] : ['new'];
const oneOf = (store) => store === 'skills' ? 'skill' : store === 'agentTools' ? 'tool' : lists.of(store).store.one;

class BranchError extends Error { constructor(code, message){ super(message); this.code = code; } }
const bad = (m) => new BranchError('invalid-argument', m);

// Pure: a page a branch can change, 'collection/slug', or null.
function pageKey(collection, slug){
  collection = String(collection || ''); slug = String(slug || '');
  if (COLLECTIONS.indexOf(collection) < 0 || !SLUG.test(slug)) return null;
  if (collection === 'handbook' && slug !== 'boldiquette') return null;
  return collection + '/' + slug;
}
// Pure: its area in Who can see what.
function areaOf(page, guideArea){
  const [collection, slug] = page.split('/');
  return collection === 'handbook' ? 'boldiquette' : collection === 'guides' ? guideArea(slug) : collection === 'skills' ? 'skills' 
    // list_<key>: its area is its key, so a function deployed before the list was described still knows it.
    : collection === 'agentTools' ? 'tools' : /^list_/.test(collection) ? collection.slice(5) : lists.of(collection).def.area;
}
// Pure: whether a page keeps its parts (a batch of changes) or the whole of it (a skill, a tool, an item of a list).
const isWhole = (page) => !/^(handbook|guides)\//.test(page);
// Pure: whether a page's part of a branch makes the page: a new guide is the first of its commits, its others add to it.
const isNew = (q) => !!q && (q.kind === 'new' || (q.kind === 'batch' && !!(q.changes || [])[0] && q.changes[0].kind === 'new'));
// Pure: what the lists show of a page a branch would add (branches/{id}.adds) → { page, title, text }, or null.
function addOf(page, q){
  if (!isNew(q)) return null;
  let a = q.after || {};
  if (q.kind === 'batch') (q.changes || []).forEach((c) => { if (c.kind === 'new' || c.kind === 'about') a = Object.assign({}, a, c.after); });
  return { page, title: text(a.title || page.split('/')[1], 200), text: text(a.description, 300) };
}

const text = (s, max) => String(s == null ? '' : s).trim().slice(0, max);
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const orNull = (v) => (v === undefined ? null : v);

// Pure: a commit asked for, checked as the rules checked proposals → { kind, partId, area?, before, after, note }.
function validChange(page, c){
  if (!isMap(c)) throw bad('No change given.');
  const collection = page.split('/')[0], note = text(c.note, MAX_NOTE);
  if (!note) throw bad('Say what you changed and why, for whoever reviews it.');
  if (JSON.stringify(c).length > MAX_SIZE) throw bad('That change is too big.');
  if (isWhole(page)) {
    const list = !WHOLE[collection];
    if ((list ? listKinds(collection) : WHOLE[collection]).indexOf(c.kind) < 0) throw bad('Unknown kind of change.');
    if (c.kind === 'delete') return { kind: 'delete', partId: '', before: orNull(c.before), after: null, note };
    if (!isMap(c.after) || (!list && Object.keys(c.after).some((k) => WHOLE_KEYS[collection].indexOf(k) < 0))) throw bad('That isn’t ' + lists.an(oneOf(collection)) + '.');
    // An event series is checked where its meeting and its groups are (series.js normalizeSeries), by branchCommit.
    if (list && collection !== 'eventSeries') {
      const r = collection === 'events' ? lists.checkEvent(c.after) : lists.check(lists.of(collection).def, c.after);
      if (r.error) throw bad(r.error);
      return { kind: c.kind, partId: '', before: orNull(c.before), after: r.value, note };
    }
    return { kind: c.kind, partId: '', before: orNull(c.before), after: c.after, note };
  }
  // A new guide, whole: its title and description, and the parts it starts with.
  if (c.kind === 'new' && collection === 'guides') {
    const r = lists.checkGuide(c.after);
    if (r.error) throw bad(r.error);
    return { kind: 'new', partId: '', before: null, after: r.value, note };
  }
  if (PART_KINDS.indexOf(c.kind) < 0 || (c.kind === 'access' && page !== 'handbook/boldiquette')) throw bad('Unknown kind of change.');
  const partId = String(c.partId || '');
  if (partId && !PART.test(partId)) throw bad('Which part?');
  if (['edit', 'add', 'remove', 'move'].indexOf(c.kind) >= 0 && !partId) throw bad('Which part?');
  if (c.before != null && !isMap(c.before)) throw bad('That isn’t a change.');
  if (c.after != null && !isMap(c.after)) throw bad('That isn’t a change.');
  const out = { kind: c.kind, partId, before: orNull(c.before), after: orNull(c.after), note };
  if (c.kind === 'access') {
    const a = c.after || {};
    if (typeof c.area !== 'string' || c.area.length > 40 || typeof a.view !== 'string' || typeof a.edit !== 'string') throw bad('That isn’t a page and its groups.');
    out.area = c.area; out.partId = 'access';
  }
  return out;
}

// Pure: a page's part of a branch with commit c added (prop: what it was, or null) → the proposal doc to save.
// status: the branch's, open or draft.
function withCommit(prop, page, branchId, c, by, at, status){
  const head = { by: prop ? prop.by : by, at: prop ? prop.at : at, status: status || 'open', branch: branchId, editedAt: at, note: prop ? (prop.note || c.note) : c.note };
  const commit = Object.assign({}, c, { by, at });
  if (isWhole(page)) {
    const commits = ((prop && prop.commits) || []).concat([{ kind: c.kind, after: c.after, note: c.note, by, at }]);
    if (commits.length > MAX_COMMITS) throw new BranchError('failed-precondition', 'A branch holds ' + MAX_COMMITS + ' commits to a page at most.');
    // A new skill or tool stays new however it's changed after; a removal is the last word until changed again.
    const kind = prop && prop.kind === 'new' && c.kind !== 'delete' ? 'new' : c.kind;
    return Object.assign(head, { kind, partId: '', before: prop ? orNull(prop.before) : c.before, after: c.after, commits });
  }
  if (c.kind === 'new' && prop) throw new BranchError('already-exists', 'It’s on this branch already: change it instead.');
  const changes = ((prop && prop.changes) || []).concat([commit]);
  if (changes.length > MAX_COMMITS) throw new BranchError('failed-precondition', 'A branch holds ' + MAX_COMMITS + ' commits to a page at most.');
  return Object.assign(head, { kind: 'batch', partId: '', before: null, after: null, changes });
}

// Pure: why `email` can't accept or decline branch b ('' if they can).
// Who decides (2026-12-03): anyone BOLD-internal and above (`group`, access.js groupFor), so whoever knows a guide,
// skill or tool can review changes to it; a change to the BOLDiquette (and with it Who can see what) still takes a
// PI or admin. Never whoever committed to it.
const DECIDERS = ['internal', 'staff', 'exec'];
const touchesBoldiquette = (b) => ((b && b.pages) || []).some((p) => /^handbook\//.test(p));
function cannotDecide(b, email, full, group){
  if (!full && DECIDERS.indexOf(group) < 0) return 'Only BOLD-internal members, PIs and admins can do this.';
  if (!full && touchesBoldiquette(b)) return 'It changes the BOLDiquette: a PI or admin decides it.';
  if (b && b.status === 'draft') return 'It’s a draft: it’s marked ready for review first.';
  if (!b || b.status !== 'open') return 'It has already been decided.';
  if ((b.contributors || []).indexOf(String(email || '').toLowerCase()) >= 0) return 'You’ve committed to it: someone else reviews it.';
  return '';
}
// A branch nobody decides is accepted by itself (2026-11-24, as a project's proposal is): AUTO_DAYS after it was
// opened (or marked ready), or after its last commit if that's later, so a change made late still gets its week.
const AUTO_DAYS = 7, DAY = 86400000;
// Pure: when branch b is accepted by itself (ms), or 0 if it isn't open.
function dueAt(b){
  if (!b || b.status !== 'open') return 0;
  return Math.max(b.readyAt || b.at || 0, b.editedAt || 0) + AUTO_DAYS * DAY;
}
const isDue = (b, now) => { const t = dueAt(b); return !!t && t <= now; };
const isOpen = (b) => !!b && (b.status === 'open' || b.status === 'draft');
const canWithdraw = (b, email, full) => isOpen(b) && (full || (b.by && String(b.by.email || '').toLowerCase() === String(email || '').toLowerCase()));

// Pure: every commit on a branch, oldest first → [{ page, kind, partId, note, by, at, i }] (i: its place on its page).
function commitsOf(props){
  const out = [];
  Object.keys(props || {}).forEach((page) => {
    const q = props[page];
    if (!q) return;
    const list = isWhole(page) ? (q.commits || [{ kind: q.kind, after: q.after, note: q.note, by: q.by, at: q.at }]) : q.kind === 'batch' ? (q.changes || []) : [q];
    list.forEach((c, i) => out.push({ page, kind: c.kind, partId: c.partId || '', note: c.note || '', by: c.by || q.by || null, at: c.at || q.at || 0, i }));
  });
  return out.sort((a, b) => a.at - b.at || (a.page < b.page ? -1 : a.page > b.page ? 1 : a.i - b.i));
}

// Pure: a page's part of a branch rebased on main (its commits replayed on the page as it is now, by whoever has
// committed to it: pages/guide.js): the same commits, in order, each checked again, keeping who made it and when.
function rebased(prop, page, changes, at){
  if (!prop || (prop.status !== 'open' && prop.status !== 'draft')) throw new BranchError('failed-precondition', 'It has been decided.');
  if (isWhole(page) || prop.kind !== 'batch') throw bad('Only the BOLDiquette’s and the guides’ changes are rebased.');
  const had = prop.changes || [];
  if (!Array.isArray(changes) || changes.length !== had.length) throw bad('The rebase doesn’t match its commits: look again.');
  const out = changes.map((c, i) => {
    if (!c || c.kind !== had[i].kind || String(c.partId || '') !== String(had[i].partId || '')) throw bad('The rebase doesn’t match its commits: look again.');
    const v = validChange(page, Object.assign({}, c, { note: had[i].note || 'Change' }));
    return Object.assign(v, { note: had[i].note || '', by: had[i].by || prop.by, at: had[i].at || prop.at });
  });
  return Object.assign({}, prop, { changes: out, editedAt: at });
}

module.exports = { DECIDERS, touchesBoldiquette, AUTO_DAYS, dueAt, isDue, rebased, isOpen, MAX_COMMITS, MAX_PAGES, MAX_TITLE, MAX_DESCRIPTION, ID, BranchError, pageKey, areaOf, isWhole, isNew, addOf, validChange, withCommit, cannotDecide, canWithdraw, commitsOf, text };
