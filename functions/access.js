'use strict';

// Who can see what (BOLDiquette › People › Who can see what): for each page, the lowest
// group of Who is BOLD that can view it and that can edit it. Whether an edit takes effect
// at once or is a proposal someone reviews is the page's (REVIEWED), not the table's. The table
// is a part of the BOLDiquette (ACCESS_PART); accepting a change to it (decideProposal)
// parses it here and saves the result in settings/access, which the rules
// (firebase/firestore.rules need()), the functions (requireAccess) and the pages
// (bold.js BOLD.can) read. Only PIs and admins propose changes to it.

const ACCESS_PART = 'access';

// The pages, as the table names them. A page missing from the table is BOLD-internal (INHERITS: those that take another page's row).
const PAGES = [
  ['boldiquette', 'BOLDiquette'],
  ['projects', 'Projects'],
  // Its own row since 2026-11-27 (it was Projects' before): problems.html, problem.html, problem-new.html.
  ['problem-bank', 'Problem Bank'],
  ['profile', 'Your profile'],
  ['calendar', 'Calendar'],
  ['ml-cycle', 'ML Conference Cycle'],
  ['people', 'People'],
  ['requests', 'Requests'],
  ['events', 'Events'],
  ['agents', 'Agents'],
  ['tools', 'Tools'],
  ['skills', 'Skills'],
  ['guides', 'How to'],
  ['service-desk', 'Service desk'],
  ['get-started', 'Get started'],
  ['search', 'Search'],
  ['changelog', 'Changes'],
  ['experimental', 'Experimental'],
  ['conversations', 'Conversations'],
  ['gpu-servers', 'GPU servers'],
  ['partnerships', 'Partnerships'],
  ['text-library', 'Text library'],
];
// A list of BOLD.OS with no row above (functions/collections.js: its `area`) is a page of its own.
const lists = require('./collections');
lists.all.forEach((d) => { if (!PAGES.some((p) => p[0] === d.area)) PAGES.push([d.area, d.title]); });
const WHAT = ['view', 'edit'];
// Pages where every change is a proposal (and commenting is part of it): editing them is proposing.
const REVIEWED = ['boldiquette', 'guides', 'skills', 'tools', 'get-started'].concat(lists.all.filter((d) => d.own).map((d) => d.area));
// A guide whose page is in another area than How to's (firestore.rules guideArea, bold.js BOLD.GUIDE_AREAS).
const GUIDE_AREAS = { 'get-started-at-bold': 'get-started' };
const guideArea = (slug) => GUIDE_AREAS[slug] || 'guides';
// propose (callers, older tables) → edit.
const whatOf = (what) => what === 'view' ? 'view' : 'edit';

// Each group can do everything the groups below it can. `everyone` is everyone signed in,
// the same as PAN-BOLD (signing in takes the BOLD Slack); nobody who isn't signed in sees
// anything. `none` is nobody.
const LEVELS = ['everyone', 'pan', 'associate', 'internal', 'staff', 'exec', 'none'];
const LEVEL_NAMES = { out: 'Not signed in', everyone: 'Everyone', pan: 'PAN-BOLD', associate: 'BOLD-associate', internal: 'BOLD-internal', staff: 'BOLD-staff', exec: 'BOLD-exec', none: '—' };
const DEFAULT_LEVEL = 'internal';
const RANKS = { out: 0, everyone: 1, pan: 1, associate: 2, internal: 3, staff: 4, exec: 5, none: 6 };
function rank(level){ return level in RANKS ? RANKS[level] : RANKS[DEFAULT_LEVEL]; }
// A page split off another keeps that page's row until the table has a row of its own, so nobody's
// access changes in code: the BOLDiquette's table stays what decides it. The Problem Bank was
// Projects' until 2026-11-27; the clusters were the GPU servers until 2026-12-12. The rules (firestore.rules level()) and the pages (bold.js INHERITS)
// hold the same (tests/problem-bank-access.test.cjs).
const INHERITS = { 'problem-bank': 'projects', clusters: 'gpu-servers' };
// A page's level for w (view | edit) when `pages` has no row for it.
const unlisted = (pages, page, w) => (INHERITS[page] && ((pages || {})[INHERITS[page]] || {})[w]) || DEFAULT_LEVEL;

// The starting table (BOLDiquette text and settings/access agree on it).
const DEFAULT_PAGES = {
  boldiquette: { view: 'everyone', edit: 'internal' },
  projects: { view: 'associate', edit: 'associate' },
  profile: { view: 'everyone', edit: 'everyone' },
  // Get started at BOLD: for everyone who joins, PAN-BOLD included; changed by proposals, as the Service desk.
  'get-started': { view: 'everyone', edit: 'associate' },
};
PAGES.forEach(([key]) => { if (!DEFAULT_PAGES[key]) DEFAULT_PAGES[key] = { view: unlisted(DEFAULT_PAGES, key, 'view'), edit: unlisted(DEFAULT_PAGES, key, 'edit') }; });

const norm = (s) => String(s || '').replace(/[*_`]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().toLowerCase();

// Pure: the table's Markdown → { <page>: { view, edit } }, or throws an Error saying
// which row is wrong. Read: the table headed | Page | …; other text, and other tables (the
// part also shows the groups' ranks), are ignored. Headed | Page | Edit | (2026-11-04: everyone
// signed in sees everything; groups differ in what they can do), every page's View is
// Everyone, and a page left out is Edit BOLD-internal (INHERITS: or another page's). Headed | Page | View | Edit |, as
// written. A row as the table first was (| Page | View | Edit | Propose |) reads as View,
// and Edit from Propose on a REVIEWED page and from Edit elsewhere.
function parseAccessTable(body){
  if (accessColumns(body) === 1) return parseEditTable(body);
  const byName = {}; PAGES.forEach(([key, name]) => { byName[norm(name)] = key; });
  const byLevel = {}; LEVELS.forEach((l) => { byLevel[norm(LEVEL_NAMES[l])] = l; });
  byLevel['-'] = byLevel['–'] = byLevel[''] = 'none';
  const out = {};
  let inTable = false;   // inside the table headed Page
  String(body || '').split('\n').forEach((line) => {
    if (!/^\s*\|/.test(line)) { inTable = false; return; }
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) return;   // the |---| line
    if (norm(cells[0]) === 'page') { inTable = true; return; }   // its header
    if (!inTable) return;
    const key = byName[norm(cells[0])];
    if (!key) throw new Error('“' + cells[0] + '” isn’t a page (the pages: ' + PAGES.map((p) => p[1]).join(', ') + ').');
    if (out[key]) throw new Error(cells[0] + ' is in the table twice.');
    if (cells.length < 3) throw new Error(cells[0] + ' needs View and Edit.');
    const levels = cells.slice(1, cells.length >= 4 ? 4 : 3).map((c) => {
      const level = byLevel[norm(c)];
      if (!level) throw new Error(cells[0] + ': “' + c + '” isn’t a group (' + LEVELS.map((l) => LEVEL_NAMES[l]).join(', ') + ').');
      return level;
    });
    out[key] = { view: levels[0], edit: levels.length === 3 ? levels[REVIEWED.indexOf(key) >= 0 ? 2 : 1] : levels[1] };
  });
  if (!Object.keys(out).length) throw new Error('The table has no pages.');
  if (out.profile && rank(out.profile.view) > rank('pan')) throw new Error('Your profile must stay open to PAN-BOLD: it’s where people ask for another group.');
  if (out.boldiquette && rank(out.boldiquette.view) > rank('pan')) throw new Error('The BOLDiquette must stay open to PAN-BOLD.');
  // A page left out keeps the default (BOLD-internal, or INHERITS' page's), as the rules have it.
  return out;
}

// Pure: how many level columns the table headed Page has: 1 (| Page | Edit |), 2 or more
// (| Page | View | Edit |…), or 0 without one.
function accessColumns(body){
  const head = String(body || '').split('\n').map((l) => l.trim()).filter((l) => /^\|/.test(l))
    .map((l) => l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
    .filter((cells) => norm(cells[0]) === 'page')[0];
  return head ? head.length - 1 : 0;
}
// Pure: everyone sees everything (2026-11-04): | Page | Edit | → { <page>: { view: 'everyone', edit } },
// every page of PAGES in it (a page left out: Edit BOLD-internal).
function parseEditTable(body){
  const byName = {}; PAGES.forEach(([key, name]) => { byName[norm(name)] = key; });
  const byLevel = {}; LEVELS.forEach((l) => { byLevel[norm(LEVEL_NAMES[l])] = l; });
  byLevel['-'] = byLevel['–'] = byLevel[''] = 'none';
  const out = {}, seen = {};
  let inTable = false;
  String(body || '').split('\n').forEach((line) => {
    if (!/^\s*\|/.test(line)) { inTable = false; return; }
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) return;
    if (norm(cells[0]) === 'page') { inTable = true; return; }
    if (!inTable) return;
    const key = byName[norm(cells[0])];
    if (!key) throw new Error('“' + cells[0] + '” isn’t a page (the pages: ' + PAGES.map((p) => p[1]).join(', ') + ').');
    if (seen[key]) throw new Error(cells[0] + ' is in the table twice.');
    seen[key] = true;
    if (cells.length < 2) throw new Error(cells[0] + ' needs who can edit it.');
    const level = byLevel[norm(cells[1])];
    if (!level) throw new Error(cells[0] + ': “' + cells[1] + '” isn’t a group (' + LEVELS.map((l) => LEVEL_NAMES[l]).join(', ') + ').');
    out[key] = { view: 'everyone', edit: level };
  });
  if (!Object.keys(seen).length) throw new Error('The table has no pages.');
  PAGES.forEach(([key]) => { if (!out[key]) out[key] = { view: 'everyone', edit: unlisted(out, key, 'edit') }; });
  // Their profile is where people ask for another group, so everyone edits it.
  if (rank(out.profile.edit) > rank('pan')) throw new Error('Your profile must stay editable by Everyone: it’s where people ask for another group.');
  return out;
}

// A proposal from a page's eye chip (bold.js) changes one row: { kind: 'access', area,
// before: { view, edit }, after: { view, edit } }, applied when it's accepted to the table as
// it is then (setAccessRow), so it never undoes another change to the part. Without the part
// yet, accepting it adds the part (accessPartBody), from the table in force.
const ACCESS_INTRO = 'Who can view each page of BOLD.OS, and who can edit it (on the BOLDiquette, How to, Skills and Tools, by proposing). Everyone means everyone signed in; each group can do everything the groups below it can; — is nobody. Whoever can propose changes to the BOLDiquette proposes changes to this table; only PIs and admins change who is in which group.';
const pageName = (key) => (PAGES.filter((p) => p[0] === key)[0] || [key, key])[1];
const levelCell = (l) => l === 'none' ? '—' : LEVEL_NAMES[l];
const accessRowMarkdown = (area, lv, editOnly) => '| ' + pageName(area) + ' | ' + (editOnly ? ['edit'] : WHAT).map((w) => levelCell(lv[w])).join(' | ') + ' |';
// Pure: the part's body with one page's row set: replaced in the table headed Page, or added
// at its end (or a table added); everything else as it is.
function setAccessRow(body, area, lv){
  const editOnly = accessColumns(body) === 1;
  let inTable = false, last = -1, done = false;
  const lines = String(body || '').split('\n').map((line, i) => {
    if (!/^\s*\|/.test(line)) { inTable = false; return line; }
    const first = line.trim().replace(/^\||\|$/g, '').split('|')[0];
    if (norm(first) === 'page') { inTable = true; last = i; return line; }
    if (!inTable) return line;
    last = i;
    if (norm(first) === norm(pageName(area))) { done = true; return accessRowMarkdown(area, lv, editOnly); }
    return line;
  });
  if (!done) {
    if (last === -1) lines.push('', '| Page | View | Edit |', '|---|---|---|', accessRowMarkdown(area, lv));
    else lines.splice(last + 1, 0, accessRowMarkdown(area, lv, editOnly));
  }
  return lines.join('\n');
}
// Pure: the whole part's body: the introduction and the table, with one row set.
function accessPartBody(pages, area, lv){
  const p = Object.assign({}, DEFAULT_PAGES, pages || {});
  if (area) p[area] = lv;
  return ACCESS_INTRO + '\n\n' + accessTableMarkdown(p);
}
// Pure: what an `access` proposal changes, in words: "who can see Calendar (View and Edit:
// BOLD-internal → BOLD-associate)".
function accessChangeText(area, before, after){
  before = before || {}; after = after || {};
  const name = (l) => l === 'none' ? 'nobody' : LEVEL_NAMES[l] || l;
  const changed = WHAT.filter((w) => before[w] !== after[w]);
  const label = (ws) => ws.map((w) => w === 'view' ? 'View' : 'Edit').join(' and ');
  let what;
  if (!changed.length) what = 'no change';
  else if (changed.length === 2 && before.view === before.edit && after.view === after.edit) what = label(changed) + ': ' + name(before.view) + ' → ' + name(after.view);
  else what = changed.map((w) => label([w]) + ': ' + name(before[w]) + ' → ' + name(after[w])).join('; ');
  return 'who can see ' + pageName(area) + ' (' + what + ')';
}
// Pure: the pages whose rows differ between two bodies of the part (unreadable: null).
function accessRowsChanged(beforeBody, afterBody){
  try {
    const a = beforeBody ? parseAccessTable(beforeBody) : {}, b = parseAccessTable(afterBody);
    return PAGES.map((p) => p[0]).filter((k) => JSON.stringify(a[k] || null) !== JSON.stringify(b[k] || null)).map(pageName);
  } catch (e) { return null; }
}

// Pure: the table as Markdown, for the BOLDiquette (the starting text).
function accessTableMarkdown(pages){
  pages = pages || DEFAULT_PAGES;
  return '| Page | View | Edit |\n|---|---|---|\n' +
    PAGES.map(([key, name]) => '| ' + name + ' | ' + WHAT.map((w) => LEVEL_NAMES[(pages[key] || {})[w] || unlisted(pages, key, w)]).join(' | ') + ' |').join('\n');
}

module.exports = function access({ db, groupOf, isFullWrite, viewingAs, viewingTable, HttpsError }){
  let cache = null, cachedAt = 0;
  async function table(){
    // A PI or admin on a branch that changes it (functions/index.js onCall): the table it would make.
    const proposed = viewingTable && viewingTable();
    if (proposed) return proposed;
    if (cache && Date.now() - cachedAt < 60000) return cache;
    const snap = await db.collection('settings').doc('access').get();
    cache = (snap.exists && snap.data().pages) || DEFAULT_PAGES; cachedAt = Date.now();
    return cache;
  }
  // email → their group ('pan' without a members doc; PIs and admins count as BOLD-exec,
  // as in the rules).
  async function groupFor(email){
    if (!email) return 'out';   // not signed in: below every level
    const as = viewingAs && viewingAs(email);   // a PI or admin viewing the site as a group (View as)
    if (as) return as;
    if (await isFullWrite(email)) return 'exec';
    const snap = await db.collection('members').doc(String(email).toLowerCase()).get();
    return groupOf(snap.exists ? snap.data() : null);
  }
  // Whether `email` (null: not signed in) may `what` on `page`.
  // A table's level for `what` (view | edit; propose is edit).
  async function levelOf(page, what){
    const t = await table(), w = whatOf(what);
    return (t[page] || {})[w] || unlisted(t, page, w);
  }
  async function can(email, page, what){
    // list: View or Edit (Projects: whoever has Edit without View sees the titles and joins).
    if (what === 'list') return (await can(email, page, 'view')) || can(email, page, 'edit');
    const level = await levelOf(page, what);
    if (level === 'none') return false;
    return rank(await groupFor(email)) >= rank(level);
  }
  async function lowerOf(page){
    const v = await levelOf(page, 'view'), e = await levelOf(page, 'edit');
    return rank(v) <= rank(e) ? v : e;
  }
  // Throws permission-denied unless they may.
  async function requireAccess(email, page, what){
    if (await can(email, page, what)) return;
    const level = what === 'list' ? await lowerOf(page) : await levelOf(page, what);
    const name = (PAGES.filter((p) => p[0] === page)[0] || [page, page])[1];
    throw new HttpsError('permission-denied', level === 'none' ? 'Nobody can do this on ' + name + '.'
      : name + ' is for ' + LEVEL_NAMES[level] + ' and above (BOLDiquette › Who can do what).');
  }
  // For decideProposal: a BOLDiquette proposal changing the table. `before` and `after`
  // are the BOLDiquette's parts; → the new table to save, or null if it didn't change.
  async function checkTableChange(before, after, proposerEmail){
    const part = (parts) => (parts || []).filter((p) => p && p.id === ACCESS_PART)[0] || null;
    const a = part(before), b = part(after);
    if (JSON.stringify(a) === JSON.stringify(b)) return null;
    // Proposed by whoever can propose on the BOLDiquette (2026-11-05: BOLD-internal and above; PIs and admins only before).
    if (!(await can(proposerEmail, 'boldiquette', 'edit'))) throw new HttpsError('permission-denied', 'Only whoever can propose changes to the BOLDiquette can change who can do what.');
    if (!b) throw new HttpsError('failed-precondition', 'Who can see what can’t be removed: the site uses it.');
    try { return parseAccessTable(b.body); }
    catch (err) { throw new HttpsError('failed-precondition', 'Who can see what can’t be read: ' + err.message); }
  }
  // Whether `email` (null: signed out) sees event or series x (its visibleTo).
  // Events open to Everyone (the table headed Page | Edit): everyone signed in sees every event.
  async function eventGroup(email){
    if (email && (await levelOf('events', 'view')) === 'everyone') return 'exec';
    return groupFor(email);
  }
  async function seesIt(email, x){ return seesEvent(await eventGroup(email), x); }
  return { table, groupFor, can, levelOf, requireAccess, checkTableChange, seesIt, eventGroup, forget(){ cache = null; } };
};
// Who sees an event series or an event (eventSeries' and events' `visibleTo`, 2026-11-02): that
// group and those above; 'public' is anyone, even signed out. Without one, BOLD-internal (what every
// event was before). An edition carries its series'. The rules hold to the same (firestore.rules
// eventVisible), and every page asks only for the levels its viewer has (BOLD.visibleLevels).
const VISIBILITY = ['public', 'everyone', 'associate', 'internal', 'staff', 'exec'];
const VIS_RANK = { out: 0, public: 0, everyone: 1, pan: 1, associate: 2, internal: 3, staff: 4, exec: 5 };
const visibilityOf = (x) => (x && VISIBILITY.indexOf(x.visibleTo) >= 0 ? x.visibleTo : 'internal');
const seesEvent = (group, x) => (VIS_RANK[group] || 0) >= VIS_RANK[visibilityOf(x)];
const visibleLevels = (group) => VISIBILITY.filter((l) => VIS_RANK[l] <= (VIS_RANK[group] || 0));
const VISIBILITY_NAMES = { public: 'Anyone, even signed out', everyone: 'Everyone signed in', associate: 'BOLD-associate and above',
  internal: 'BOLD-internal and above', staff: 'BOLD-staff and above', exec: 'BOLD-exec' };

Object.assign(module.exports, { accessColumns, parseEditTable, VISIBILITY, VIS_RANK, visibilityOf, seesEvent, visibleLevels, VISIBILITY_NAMES, ACCESS_PART, ACCESS_INTRO, setAccessRow, accessPartBody, accessChangeText, accessRowsChanged, PAGES, LEVELS, LEVEL_NAMES, DEFAULT_PAGES, INHERITS, REVIEWED, GUIDE_AREAS, guideArea, parseAccessTable, accessTableMarkdown, rank });
