'use strict';
// Scalable inverted search index + compact autocomplete catalog + callables (2026-12-20).
//
// Two complementary structures kept in sync:
//   1. `searchIndex/{id}` (server-only via firestore.rules' catch-all):
//      Compact inverted index across every searchable entity (handbook/guide parts, skills,
//      events/sessions/talks, group meetings, projects, Problem Bank + evaluator releases,
//      GPU servers, people, partnerships, review board cards, conversations + replies,
//      comments, and dynamic collections.js lists).
//      - `prefixes`: capped edge-ngrams (2..10 chars) of title + subtitle + aliases + synonyms
//      - `terms`:    capped stemmed keywords across title + subtitle + body + synonyms
//      - `boost`:    entity priority (95 handbook .. 35 comments) for O(K) boost-ordered reads
//      - Writes use dynamic index-entry budgeting (<= 25 docs and <= 8,000 est. index writes
//        per batch, committed concurrently) so large rebuilds never hit Firestore's 20,000
//        index-mutations-per-commit limit.
//   2. `meta/searchCatalog` (server-only):
//      Compact tuple catalog of up to 2,500 highest-priority non-private, non-hidden titles
//      (excluding noisy comments), served via `searchSuggest({ action: 'catalog', etag })`
//      after per-user server-side permission filtering and cached in browser localStorage for
//      sub-5ms instant autocomplete. When the corpus exceeds the catalog cap, or for deep
//      body/comment/private-conversation queries, `searchSuggest({ q, scope, limit })` queries
//      the O(K) `searchIndex` inverted index directly.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const collections = require('./collections');
const accessLib = require('./access');
const partnershipsModel = require('./partnerships-model');
const { isPastPaper } = require('./past-paper');

const INDEX_VERSION = 2;
const MAX_PREFIXES = 60;
const MAX_TERMS = 120;
const MAX_SNIPPET = 280;
const MAX_CATALOG_ITEMS = 2500;
const MAX_CATALOG_BYTES = 650 * 1024;
const BATCH_MAX_OPS = 25;
const BATCH_MAX_INDEX_ENTRIES = 8000;
const BATCH_CONCURRENCY = 5;

const OWN_LISTS = collections.all.filter((d) => d.own);
const OWN_STORE_MAP = {};
OWN_LISTS.forEach((d) => { OWN_STORE_MAP[d.stores[0].store] = d; });

const GUIDE_PAGES = { 'get-started-at-bold': 'get-started.html', 'bold-llm': 'bold-llm.html' };
const guideHref = (slug) => GUIDE_PAGES[slug] || 'guide.html?guide=' + encodeURIComponent(slug);
const projectHref = (id, board) => 'project.html#id=' + encodeURIComponent(id) + (board ? '&board=' + encodeURIComponent(board) : '');
const cardHref = (board, id) => 'audit-board.html#board=' + encodeURIComponent(board) + '&card=' + encodeURIComponent(id);

// Shared ranking & tokenization engine (src/assets/js/search-rank.js, copied here on deploy).
const rank = (function(){
  const here = path.join(__dirname, 'search-rank.js');
  const src = path.join(__dirname, '..', 'src', 'assets', 'js', 'search-rank.js');
  const ctx = { module: { exports: {} } };
  vm.runInNewContext(fs.readFileSync(fs.existsSync(here) ? here : src, 'utf8'), ctx);
  return ctx.module.exports;
})();

// Entity priority tiers (0..100) for composite-index boost ordering.
const BOOST = {
  boldiquette: 95,
  guides: 90,
  projectsActive: 88,
  projects: 82,
  people: 85,
  skills: 82,
  problems: 80,
  events: 78,
  'gpu-servers': 78,
  list: 76,
  partnerships: 74,
  benchmarks: 72,
  session: 70,
  talk: 70,
  board: 68,
  rota: 64,
  conversations: 60,
  comments: 35,
};

const TOP_INDEXED = new Set([
  'handbook', 'guides', 'skills', 'events', 'collabWeekSessions', 'collabWeekTalks',
  'projects', 'boards', 'problemBank', 'benchmarks', 'gpuServers', 'members', 'people',
  'partnerships', 'conversations', 'groupRotaSlots', 'groupRotaMeetings', 'groupMeetingSeasons',
  'eventSeries', ...Object.keys(OWN_STORE_MAP),
]);

function plain(t){
  return String(t || '')
    .replace(/@\[([^\]]+)\]\((?:U[A-Z0-9]+|agent:[a-z]+)\)/g, '@$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '')
    .replace(/[`*_>#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sha(s){ return crypto.createHash('sha1').update(String(s)).digest('hex'); }

function safeDocId(raw){
  const clean = String(raw || '').replace(/[^a-zA-Z0-9_~.-]/g, '_');
  if (clean.length <= 120) return clean;
  return clean.slice(0, 96) + '~' + sha(raw).slice(0, 20);
}

function makeSnippet(text){
  const p = plain(text);
  return p.length > MAX_SNIPPET ? p.slice(0, MAX_SNIPPET - 1).trimEnd() + '…' : p;
}

// Conservative upper bound on Firestore index mutations per write op (single-field + 4 composite indexes).
function estimateIndexEntries(op){
  if (op.type === 'del') return 600;
  const d = op.data || {};
  const p = Array.isArray(d.prefixes) ? d.prefixes.length : 0;
  const t = Array.isArray(d.terms) ? d.terms.length : 0;
  return (p + t) * 3 + 20;
}

// Group write ops into batches that stay strictly under Firestore's 500-op and 20,000-index-entry commit limits.
function chunkOpsByIndexBudget(ops){
  const batches = [];
  let cur = [], entries = 0;
  for (const op of ops) {
    const cost = estimateIndexEntries(op);
    if (cur.length && (cur.length >= BATCH_MAX_OPS || entries + cost > BATCH_MAX_INDEX_ENTRIES)) {
      batches.push(cur);
      cur = [];
      entries = 0;
    }
    cur.push(op);
    entries += cost;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

// Build a normalized searchIndex document from raw item fields. Pure.
function buildEntry(spec){
  const title = plain(spec.title) || 'Untitled';
  const where = plain(spec.where || '');
  const aliases = plain(spec.aliases || '').slice(0, 120);
  const body = plain(spec.text || '');
  const snippet = makeSnippet(spec.snippet != null ? spec.snippet : body);
  // Autocomplete prefixes cover title + subtitle/where + explicit aliases/keywords.
  const prefixSource = [title, where, aliases].filter(Boolean).join(' ');
  const prefixes = rank.edgePrefixes(prefixSource, MAX_PREFIXES);
  const terms = rank.indexTerms([title, where, aliases, body].filter(Boolean).join(' '), MAX_TERMS);
  const doc = {
    id: safeDocId(spec.id),
    parent: String(spec.parent || ''),
    scope: String(spec.scope),
    area: String(spec.area || spec.scope),
    title: title.slice(0, 220),
    where: where.slice(0, 180),
    aliases,
    snippet,
    href: String(spec.href || ''),
    vis: String(spec.vis || 'open'),
    visibleTo: String(spec.visibleTo || ''),
    hidden: !!spec.hidden,
    readers: Array.isArray(spec.readers) ? spec.readers.map(String).slice(0, 200) : [],
    boost: typeof spec.boost === 'number' ? spec.boost : 50,
    prefixes,
    terms,
  };
  doc.hash = sha(JSON.stringify({
    v: INDEX_VERSION, parent: doc.parent, scope: doc.scope, area: doc.area,
    title: doc.title, where: doc.where, aliases: doc.aliases, snippet: doc.snippet,
    href: doc.href, vis: doc.vis, visibleTo: doc.visibleTo, hidden: doc.hidden,
    readers: doc.readers, boost: doc.boost, prefixes: doc.prefixes, terms: doc.terms,
  }));
  return doc;
}

// Build compact catalog snapshot stored in `meta/searchCatalog` (strictly capped by count and bytes).
// Excludes private conversations, unreleased events, and noisy comments. Pure.
function buildCatalogSnapshot(entries, now){
  const eligible = entries.filter((e) => e && e.scope !== 'comments' && e.vis !== 'private' && !e.hidden);
  eligible.sort((a, b) => (b.boost - a.boost) || a.title.localeCompare(b.title));
  const seenHref = new Set();
  const rows = [];
  let bytes = 256;
  let truncated = false;
  for (const e of eligible) {
    if (seenHref.has(e.href)) continue;
    seenHref.add(e.href);
    if (rows.length >= MAX_CATALOG_ITEMS) { truncated = true; break; }
    // Tuple: [scope, area, vis, visibleTo, title, where, href, boost, aliases]
    const row = [e.scope, e.area, e.vis, e.visibleTo || '', e.title, e.where, e.href, e.boost, e.aliases || ''];
    const size = JSON.stringify(row).length + 2;
    if (bytes + size > MAX_CATALOG_BYTES) { truncated = true; break; }
    bytes += size;
    rows.push(row);
  }
  const etag = sha(INDEX_VERSION + ':' + rows.length + ':' + JSON.stringify(rows)).slice(0, 16);
  return { version: INDEX_VERSION, etag, truncated, count: rows.length, updatedAt: now || Date.now(), rows };
}

// Pure builders for each document family.
function entriesForHandbook(id, x){
  if (!x) return [];
  const url = id === 'boldiquette' ? 'boldiquette.html' : 'index.html';
  const name = x.title || id;
  const parent = 'handbook/' + id;
  const out = [buildEntry({
    id: 'handbook~' + id + '~_main', parent, scope: 'boldiquette', area: 'boldiquette',
    title: name, where: 'BOLDiquette', text: x.description || '', href: url, boost: BOOST.boldiquette,
  })];
  (x.parts || []).forEach((p) => {
    if (!p || !p.id) return;
    out.push(buildEntry({
      id: 'handbook~' + id + '~' + p.id, parent, scope: 'boldiquette', area: 'boldiquette',
      title: p.title || p.id, where: name + (p.section ? ' › ' + p.section : ''),
      text: p.body || '', href: url + '#' + p.id, boost: BOOST.boldiquette - 1,
    }));
  });
  return out;
}

function entriesForGuide(id, x){
  if (!x) return [];
  const url = guideHref(id);
  const name = x.title || id;
  const area = accessLib.guideArea(id);
  const whereRoot = area === 'guides' ? 'How to' : 'Service desk';
  const parent = 'guides/' + id;
  const out = [buildEntry({
    id: 'guides~' + id + '~_main', parent, scope: 'guides', area,
    title: name, where: whereRoot, text: x.description || '', href: url, boost: BOOST.guides,
  })];
  (x.parts || []).forEach((p) => {
    if (!p || !p.id) return;
    out.push(buildEntry({
      id: 'guides~' + id + '~' + p.id, parent, scope: 'guides', area,
      title: p.title || p.id,
      where: (whereRoot === 'How to' ? name : whereRoot + ' › ' + name) + (p.section ? ' › ' + p.section : ''),
      text: p.body || '', href: url + '#p-' + p.id, boost: BOOST.guides - 1,
    }));
  });
  return out;
}

function entriesForSkill(id, x){
  if (!x) return [];
  return [buildEntry({
    id: 'skills~' + id, parent: 'skills/' + id, scope: 'skills', area: 'skills',
    title: x.title || x.name || id, where: 'Skill', aliases: x.name || '',
    text: [x.name, x.description, x.body].filter(Boolean).join(' '),
    href: 'skill.html?skill=' + encodeURIComponent(id), boost: BOOST.skills,
  })];
}

function entriesForEvent(id, x){
  if (!x || x.page === 'group-meetings.html') return [];
  const href = x.page && /^[a-z0-9-]+\.html$/.test(x.page) ? x.page : 'event.html?event=' + encodeURIComponent(id);
  return [buildEntry({
    id: 'events~event~' + id, parent: 'events/' + id, scope: 'events', area: 'events',
    title: x.title || id, where: 'Event' + (x.place ? ' · ' + x.place : ''),
    text: [x.description, x.place].filter(Boolean).join(' '), href,
    vis: 'event', visibleTo: x.visibleTo || 'internal', hidden: !!x.hidden, boost: BOOST.events,
  })];
}

function entriesForSession(id, x){
  if (!x) return [];
  return [buildEntry({
    id: 'events~session~' + id, parent: 'collabWeekSessions/' + id, scope: 'events', area: 'events',
    title: x.title || id, where: 'Session',
    text: [x.abstract, x.speaker, x.affiliation, x.description, x.summary].filter(Boolean).join(' '),
    href: 'session.html?session=' + encodeURIComponent(id), boost: BOOST.session,
  })];
}

function entriesForTalk(id, x){
  if (!x) return [];
  return [buildEntry({
    id: 'events~talk~' + id, parent: 'collabWeekTalks/' + id, scope: 'events', area: 'events',
    title: x.title || id, where: 'Talk' + (x.speaker ? ' · ' + x.speaker : ''),
    aliases: x.speaker || '',
    text: [x.abstract, x.speaker, x.affiliation, x.description, x.summary].filter(Boolean).join(' '),
    href: 'talk.html?talk=' + encodeURIComponent(id), boost: BOOST.talk,
  })];
}

function entriesForGpuServer(id, x){
  if (!x) return [];
  const where = ['GPU server', x.gpuModel ? x.gpuModel + ' × ' + (x.expectedGpus || '?') : '', x.location].filter(Boolean).join(' · ');
  return [buildEntry({
    id: 'gpu-servers~' + id, parent: 'gpuServers/' + id, scope: 'gpu-servers', area: 'gpu-servers',
    title: x.name || id, where, aliases: [id, x.hostname, x.gpuModel].filter(Boolean).join(' '),
    text: [id, x.hostname, x.location, x.gpuModel, x.notes].filter(Boolean).join(' '),
    href: 'gpu-server.html?id=' + encodeURIComponent(id), boost: BOOST['gpu-servers'],
  })];
}

function entriesForMember(emailKey, x, slackId){
  if (!x) return [];
  // Never store email in searchIndex doc id or payload.
  const name = plain(x.name) || 'A member';
  const where = [x.role, x.institution].filter(Boolean).join(' · ') || 'Member';
  return [buildEntry({
    id: 'people~' + sha(String(emailKey).toLowerCase()).slice(0, 20),
    parent: 'members/' + sha(String(emailKey).toLowerCase()).slice(0, 20),
    scope: 'people', area: 'people',
    title: name, where, aliases: [x.basedIn, x.role, x.institution].filter(Boolean).join(' '),
    text: [x.interests, x.basedIn, x.pronouns].filter(Boolean).join(' '),
    href: slackId ? 'person.html?id=' + encodeURIComponent(slackId) : 'people.html',
    boost: BOOST.people,
  })];
}

function entriesForPartnership(id, x){
  if (!x) return [];
  const where = ['Partnership', partnershipsModel.statusInfo(x.status).label, partnershipsModel.contributionTypeLabel(x.contributionType)].filter(Boolean).join(' · ');
  return [buildEntry({
    id: 'partnerships~' + id, parent: 'partnerships/' + id, scope: 'partnerships', area: 'partnerships',
    title: x.name || id, where, aliases: x.owner || '',
    text: [x.contribution, x.owner, x.contact, x.notes].filter(Boolean).join(' '),
    href: 'partnerships.html#' + encodeURIComponent(id), boost: BOOST.partnerships,
  })];
}

function entriesForOwnList(def, id, x){
  if (!x) return [];
  const body = def.search.filter((k) => k !== 'title').map((k) => x[k]).filter(Boolean).join(' ');
  return [buildEntry({
    id: 'list~' + def.key + '~' + id, parent: def.stores[0].store + '/' + id,
    scope: def.key, area: def.area,
    title: x.title || id, where: def.title, text: body,
    href: def.stores[0].open + encodeURIComponent(id), boost: BOOST.list,
  })];
}

function entriesForProblem(id, x){
  if (!x || x.archived) return [];
  return [buildEntry({
    id: 'problems~' + id, parent: 'problemBank/' + id, scope: 'problems', area: 'problem-bank',
    title: x.title || id, where: 'Problem Bank', aliases: x.task_kind || '',
    text: [x.objective, x.significance, x.existing_solutions, x.difficulties, (x.details || {}).owner, (x.details || {}).collaborators, x.task_kind, x.notes].filter(Boolean).join(' '),
    href: 'problem.html?problem=' + encodeURIComponent(id), boost: BOOST.problems,
  })];
}

function entriesForBenchmark(id, x, liveProblems){
  if (!x || (liveProblems && !liveProblems.has(x.problem_id))) return [];
  return [buildEntry({
    id: 'benchmarks~' + id, parent: 'benchmarks/' + id, scope: 'benchmarks', area: 'problem-bank',
    title: x.title || id, where: 'Evaluator version ' + ((x.evaluator && x.evaluator.version) || ''),
    aliases: x.task_kind || '',
    text: [x.task_kind, x.evaluator && x.evaluator.commit, (x.research || {}).expected_basis].filter(Boolean).join(' '),
    href: 'problem.html?problem=' + encodeURIComponent(x.problem_id || id), boost: BOOST.benchmarks,
  })];
}

function entriesForProject(p, active){
  if (!p) return [];
  const pid = p.projectId || p.cardId;
  if (!pid) return [];
  const authors = (p.authors || []).map((a) => a && a.name).filter((n) => n && n !== p.owner).join(' ');
  const kws = (p.keywords || []).join(' ');
  return [buildEntry({
    id: 'projects~' + pid, parent: p.boardId ? 'boards/' + p.boardId + '/cards/' + p.cardId : 'projects/' + pid,
    scope: 'projects', area: 'projects', vis: 'project',
    title: p.title || pid, where: 'Project' + (p.owner ? ' · ' + p.owner : ''),
    aliases: [p.owner || '', kws].filter(Boolean).join(' '),
    text: [p.abstract, kws, p.owner, authors].filter(Boolean).join(' '),
    href: projectHref(pid, p.boardId),
    boost: active ? BOOST.projectsActive : BOOST.projects,
  })];
}

function entriesForBoardCard(boardId, boardLabel, cardId, x){
  if (!x || !boardLabel) return [];
  const parent = 'boards/' + boardId + '/cards/' + cardId;
  const out = [buildEntry({
    id: 'board~' + boardId + '~' + cardId, parent, scope: 'board', area: 'ml-cycle',
    title: x.title || cardId, where: boardLabel,
    text: x.abstractText || x.abstract || '', href: cardHref(boardId, cardId), boost: BOOST.board,
  })];
  const threads = [].concat.apply(x.discussion || [], (x.checklist || []).map((it) => (it && it.comments) || []));
  const msgs = [].concat.apply([], threads.map((m) => (m ? [m].concat(m.replies || []) : []))).filter((m) => m && m.id);
  msgs.forEach((m) => {
    out.push(buildEntry({
      id: 'comments~card~' + boardId + '~' + cardId + '~' + m.id, parent,
      scope: 'comments', area: 'ml-cycle',
      title: x.title || cardId, where: 'Comment by ' + (m.author || 'someone') + ' · ' + boardLabel,
      text: m.body || '', href: cardHref(boardId, cardId) + '&msg=' + encodeURIComponent(m.id),
      boost: BOOST.comments,
    }));
  });
  return out;
}

function entriesForConversation(id, x, replyBodies){
  if (!x) return [];
  const where = [x.name, x.projectTitle, x.private ? 'private' : ''].filter(Boolean).join(' · ') || 'Conversations';
  return [buildEntry({
    id: 'conversations~' + id, parent: 'conversations/' + id,
    scope: 'conversations', area: 'conversations',
    title: x.title || id, where, aliases: x.projectTitle || '',
    text: [x.body].concat(replyBodies || []).filter(Boolean).join(' '),
    href: 'conversations.html#post=' + encodeURIComponent(id),
    vis: x.private ? 'private' : 'open',
    readers: x.private && Array.isArray(x.readers) ? x.readers : [],
    boost: BOOST.conversations,
  })];
}

function entriesForDocComment(col, slug, cid, c, pageTitle){
  if (!c || (col !== 'guides' && col !== 'handbook')) return [];
  const area = col === 'guides' ? accessLib.guideArea(slug) : 'boldiquette';
  const url = col === 'guides' ? guideHref(slug) : (slug === 'boldiquette' ? 'boldiquette.html' : 'index.html');
  const by = (c.by && c.by.name) || 'someone';
  return [buildEntry({
    id: 'comments~' + col + '~' + slug + '~' + cid, parent: col + '/' + slug + '/comments/' + cid,
    scope: 'comments', area,
    title: pageTitle || slug,
    where: 'Comment by ' + by + (c.byAgent ? ' (AI)' : '') + (c.resolved ? ' · resolved' : ''),
    text: [c.text, c.quote].filter(Boolean).join(' '),
    href: url + '#c=' + encodeURIComponent(cid), boost: BOOST.comments,
  })];
}

function isMissingIndexError(err){
  if (!err) return false;
  const code = err.code;
  const msg = String(err.message || '');
  return code === 9 || code === 'failed-precondition' || /requires an index/i.test(msg);
}

module.exports = function(deps){
  const { db, logger, onCall, onSchedule, onDocumentWritten, HttpsError, signedInEmail, isFullWrite, access,
    allProjectsFromCards, workspaceStarted } = deps;

  const col = () => db.collection('searchIndex');
  const metaRef = () => db.doc('meta/searchIndex');
  const catalogRef = () => db.doc('meta/searchCatalog');

  let readyUntil = 0;
  let bootstrapPromise = null;
  let catalogMem = null;           // { data, expiresAt }
  const missingComposite = {};     // key -> retryAfterMs (avoid double Firestore roundtrip while index builds)

  async function commitOps(ops){
    if (!ops.length) return;
    const batches = chunkOpsByIndexBudget(ops);
    for (let i = 0; i < batches.length; i += BATCH_CONCURRENCY){
      await Promise.all(batches.slice(i, i + BATCH_CONCURRENCY).map((chunk) => {
        const b = db.batch();
        chunk.forEach((o) => { if (o.type === 'del') b.delete(o.ref); else b.set(o.ref, o.data); });
        return b.commit();
      }));
    }
  }

  // Replace all searchIndex entries belonging to a single parent document path.
  async function replaceParent(parent, entries){
    const existing = await col().where('parent', '==', parent).get();
    const keep = {};
    entries.forEach((e) => { keep[e.id] = e; });
    const ops = [];
    existing.docs.forEach((d) => {
      const next = keep[d.id];
      if (!next) ops.push({ type: 'del', ref: d.ref });
      else if (d.data().hash === next.hash) delete keep[d.id];
    });
    const now = Date.now();
    Object.keys(keep).forEach((id) => ops.push({ type: 'set', ref: col().doc(id), data: Object.assign({ updatedAt: now }, keep[id]) }));
    await commitOps(ops);
    if (ops.length) catalogMem = null;
    return ops.length;
  }

  // Collect every indexable entry across the entire site (1 collectionGroup('messages') instead of N+1).
  async function collectAll(){
    const [
      handbookSnap, guidesSnap, skillsSnap, eventsSnap, sessionsSnap, talksSnap,
      boardsSnap, cardsSnap, projectsSnap, wsSnap, problemsSnap, benchmarksSnap,
      gpuSnap, membersSnap, peopleSnap, partnersSnap, convSnap, messagesSnap, commentsSnap,
      seriesSnap, seasonsSnap, meetingsSnap, slotsSnap,
    ] = await Promise.all([
      db.collection('handbook').get(),
      db.collection('guides').get(),
      db.collection('skills').get(),
      db.collection('events').get(),
      db.collection('collabWeekSessions').get(),
      db.collection('collabWeekTalks').get(),
      db.collection('boards').get(),
      db.collectionGroup('cards').get(),
      db.collection('projects').get(),
      db.collection('projectWorkspaces').get(),
      db.collection('problemBank').get(),
      db.collection('benchmarks').get(),
      db.collection('gpuServers').get(),
      db.collection('members').get(),
      db.collection('people').get(),
      db.collection('partnerships').get(),
      db.collection('conversations').get(),
      db.collectionGroup('messages').get().catch(() => ({ docs: [] })),
      db.collectionGroup('comments').get(),
      db.collection('eventSeries').get(),
      db.collection('groupMeetingSeasons').get(),
      db.collection('groupRotaMeetings').get(),
      db.collection('groupRotaSlots').get(),
    ]);

    const entries = [];
    const docTitles = {};
    handbookSnap.docs.forEach((d) => {
      docTitles['handbook/' + d.id] = d.data().title || d.id;
      entries.push.apply(entries, entriesForHandbook(d.id, d.data()));
    });
    guidesSnap.docs.forEach((d) => {
      docTitles['guides/' + d.id] = d.data().title || d.id;
      entries.push.apply(entries, entriesForGuide(d.id, d.data()));
    });
    skillsSnap.docs.forEach((d) => entries.push.apply(entries, entriesForSkill(d.id, d.data())));
    eventsSnap.docs.forEach((d) => entries.push.apply(entries, entriesForEvent(d.id, d.data())));
    sessionsSnap.docs.forEach((d) => entries.push.apply(entries, entriesForSession(d.id, d.data())));
    talksSnap.docs.forEach((d) => entries.push.apply(entries, entriesForTalk(d.id, d.data())));

    // Projects + Internal Review Board cards (and card discussion comments).
    const boards = {};
    boardsSnap.docs.forEach((d) => {
      const b = d.data();
      if ((b.status || 'approved') === 'approved') boards[d.id] = b.label || d.id;
    });
    const allCardObjs = cardsSnap.docs.map((d) => ({ boardId: d.ref.parent.parent.id, id: d.id, data: d.data() }));
    allCardObjs.forEach((c) => {
      if (boards[c.boardId]) entries.push.apply(entries, entriesForBoardCard(c.boardId, boards[c.boardId], c.id, c.data));
    });
    if (allProjectsFromCards) {
      const groups = allProjectsFromCards(
        boardsSnap.docs.map((d) => ({ id: d.id, label: d.data().label, status: d.data().status || 'approved' })),
        allCardObjs,
        projectsSnap.docs.map((d) => ({ id: d.id, data: d.data() })),
        wsSnap.docs.filter((d) => d.data().completedAt > 0).map((d) => d.id),
        wsSnap.docs.filter((d) => workspaceStarted && workspaceStarted(d.data())).map((d) => d.id)
      );
      [].concat(groups.ongoing || [], groups.submission || []).forEach((p) => entries.push.apply(entries, entriesForProject(p, true)));
      [].concat(groups.planned || [], groups.completed || [], groups.proposed || []).forEach((p) => entries.push.apply(entries, entriesForProject(p, false)));
    } else {
      projectsSnap.docs.forEach((d) => {
        const x = d.data();
        if (!isPastPaper(x)) entries.push.apply(entries, entriesForProject(Object.assign({ projectId: d.id }, x), true));
      });
    }

    // Problem Bank & Evaluator releases.
    const liveProblems = new Set(problemsSnap.docs.filter((d) => !d.data().archived).map((d) => d.id));
    problemsSnap.docs.forEach((d) => entries.push.apply(entries, entriesForProblem(d.id, d.data())));
    benchmarksSnap.docs.forEach((d) => entries.push.apply(entries, entriesForBenchmark(d.id, d.data(), liveProblems)));

    // GPU servers & Partnerships.
    gpuSnap.docs.forEach((d) => entries.push.apply(entries, entriesForGpuServer(d.id, d.data())));
    partnersSnap.docs.forEach((d) => entries.push.apply(entries, entriesForPartnership(d.id, d.data())));

    // People (members joined to Slack IDs from people).
    const slackByEmail = {};
    const nameBySlack = {};
    peopleSnap.docs.forEach((d) => {
      const p = d.data();
      const e = String(p.email || '').toLowerCase();
      if (e) slackByEmail[e] = d.id;
      nameBySlack[d.id] = p.name || '';
    });
    membersSnap.docs.forEach((d) => {
      const x = d.data();
      const emailKey = String(x.email || d.id).toLowerCase();
      entries.push.apply(entries, entriesForMember(emailKey, x, slackByEmail[emailKey] || ''));
    });

    // Group meetings rota.
    const gmSeries = seriesSnap.docs.map((d) => Object.assign({ _id: d.id }, d.data())).find((s) => s.page === 'group-meetings.html');
    if (gmSeries) {
      const published = new Set(seasonsSnap.docs.filter((d) => d.data().publicationState === 'published').map((d) => d.id));
      const dates = new Set(meetingsSnap.docs.filter((d) => published.has(d.data().seasonId)).map((d) => d.data().date));
      if (dates.size) {
        entries.push(buildEntry({
          id: 'rota~_main', parent: 'eventSeries/' + gmSeries._id, scope: 'rota', area: 'events',
          title: gmSeries.title || 'Group meetings', where: 'Rota',
          text: seasonsSnap.docs.filter((d) => published.has(d.id)).map((d) => d.data().label || '').join(' '),
          href: 'group-meetings.html', vis: 'event', visibleTo: gmSeries.visibleTo || 'internal', hidden: !!gmSeries.hidden,
          boost: BOOST.rota + 4,
        }));
        slotsSnap.docs.forEach((d) => {
          const s = d.data();
          if (!dates.has(s.meetingId)) return;
          const person = nameBySlack[s.presenterSlackId] || s.legacyName || 'Open slot';
          entries.push(buildEntry({
            id: 'rota~slot~' + d.id, parent: 'groupRotaSlots/' + d.id, scope: 'rota', area: 'events',
            title: s.topic || person, where: 'Group meeting · ' + (s.date || s.meetingId) + ' · Slot ' + s.slotNumber,
            aliases: person, text: [person, s.topic, s.format].filter(Boolean).join(' '),
            href: 'group-meetings.html?date=' + encodeURIComponent(s.date || s.meetingId) + '&slot=' + encodeURIComponent(s.slotNumber),
            vis: 'event', visibleTo: gmSeries.visibleTo || 'internal', hidden: !!gmSeries.hidden,
            boost: BOOST.rota,
          }));
        });
      }
    }

    // Conversations (post + replies grouped from single collectionGroup('messages') query).
    const repliesByConv = {};
    messagesSnap.docs.forEach((m) => {
      const parentDoc = m.ref && m.ref.parent && m.ref.parent.parent;
      const rootCol = parentDoc && parentDoc.parent && parentDoc.parent.id;
      if (rootCol !== 'conversations') return;
      const body = m.data().body;
      if (!body) return;
      (repliesByConv[parentDoc.id] = repliesByConv[parentDoc.id] || []).push(body);
    });
    convSnap.docs.forEach((d) => {
      entries.push.apply(entries, entriesForConversation(d.id, d.data(), repliesByConv[d.id] || []));
    });

    // Guide & handbook comments.
    commentsSnap.docs.forEach((d) => {
      const page = d.ref.parent && d.ref.parent.parent;
      const cName = page && page.parent && page.parent.id;
      if (cName !== 'guides' && cName !== 'handbook') return;
      entries.push.apply(entries, entriesForDocComment(cName, page.id, d.id, d.data(), docTitles[cName + '/' + page.id]));
    });

    // Dynamic collections.js own lists (e.g. list_clusters and any future lists).
    await Promise.all(OWN_LISTS.map(async (def) => {
      const snap = await db.collection(def.stores[0].store).get();
      snap.docs.forEach((d) => entries.push.apply(entries, entriesForOwnList(def, d.id, d.data())));
    }));

    return entries;
  }

  // Full hash-diffed reconciliation: writes only changed docs in safe index-budgeted batches,
  // and saves the compact `meta/searchCatalog` snapshot for sub-5ms client autocomplete.
  async function rebuildAll(){
    const [entries, existingSnap] = await Promise.all([collectAll(), col().select('hash').get()]);
    const wanted = {};
    entries.forEach((e) => { wanted[e.id] = e; });
    const ops = [];
    existingSnap.docs.forEach((d) => {
      const next = wanted[d.id];
      if (!next) ops.push({ type: 'del', ref: d.ref });
      else if (d.data().hash === next.hash) delete wanted[d.id];
    });
    const now = Date.now();
    Object.keys(wanted).forEach((id) => ops.push({ type: 'set', ref: col().doc(id), data: Object.assign({ updatedAt: now }, wanted[id]) }));
    await commitOps(ops);
    const catalog = buildCatalogSnapshot(entries, now);
    const summary = { version: INDEX_VERSION, count: entries.length, written: ops.length, catalogCount: catalog.count, builtAt: now, updatedAt: now };
    await Promise.all([
      catalogRef().set(catalog),
      metaRef().set(summary, { merge: true }),
    ]);
    catalogMem = { data: catalog, expiresAt: now + 60 * 1000 };
    readyUntil = now + 5 * 60 * 1000;
    return summary;
  }

  // Ensure searchIndex + meta/searchCatalog are initialized (coalesced cold-start bootstrap).
  async function ensureIndex(){
    if (Date.now() < readyUntil) return;
    if (bootstrapPromise) return bootstrapPromise;
    bootstrapPromise = (async () => {
      const m = await metaRef().get();
      const d = m.exists ? m.data() : null;
      if (d && d.version >= INDEX_VERSION && d.builtAt) {
        readyUntil = Date.now() + 5 * 60 * 1000;
        return;
      }
      await rebuildAll();
    })().finally(() => { bootstrapPromise = null; });
    return bootstrapPromise;
  }

  // Run one bounded inverted-index query with boost ordering + memoized single-field fallback.
  async function fetchSlice(field, token, scope, lim){
    const compKey = field + '|' + (scope ? 'scoped' : 'all');
    const skipComp = missingComposite[compKey] && Date.now() < missingComposite[compKey];
    if (!skipComp) {
      let q = col();
      if (scope) q = q.where('scope', '==', scope);
      q = q.where(field, 'array-contains', token);
      try {
        const s = await q.orderBy('boost', 'desc').limit(lim).get();
        return { docs: s.docs.map((d) => d.data()), truncated: s.docs.length >= lim };
      } catch (err) {
        if (!isMissingIndexError(err)) throw err;
        missingComposite[compKey] = Date.now() + 5 * 60 * 1000;
        logger.warn('searchIndex composite index missing; memoizing single-field fallback', { field, scope });
      }
    }
    const s = await col().where(field, 'array-contains', token).limit(lim * 2).get();
    let rows = s.docs.map((d) => d.data());
    if (scope) rows = rows.filter((r) => r.scope === scope);
    return { docs: rows, truncated: s.docs.length >= lim * 2 };
  }

  // Per-request permission checker:
  // Uses promise-memoization (never fires parallel duplicate reads for the same area!) and,
  // when `access.table` & `access.groupFor` are available, evaluates every area synchronously in O(1).
  async function makeVisibilityChecker(email, slackId){
    const areaPromises = {};
    let eventGrpPromise = null;
    let fastTable = null, fastRank = null, fastEventGroup = null;

    if (typeof access.table === 'function' && typeof access.groupFor === 'function') {
      const [tbl, grp, evGrp] = await Promise.all([
        access.table(),
        access.groupFor(email),
        typeof access.eventGroup === 'function' ? access.eventGroup(email) : access.groupFor(email),
      ]);
      fastTable = tbl || {};
      fastRank = accessLib.rank(grp);
      fastEventGroup = evGrp;
    }

    function canArea(area){
      if (fastTable !== null) {
        const row = fastTable[area];
        const lv = (row && row.view) || (accessLib.INHERITS[area] && (fastTable[accessLib.INHERITS[area]] || {}).view) || 'internal';
        return Promise.resolve(lv !== 'none' && fastRank >= accessLib.rank(lv));
      }
      if (!areaPromises[area]) areaPromises[area] = Promise.resolve(access.can(email, area, 'view'));
      return areaPromises[area];
    }
    function eventGroup(){
      if (fastEventGroup !== null) return Promise.resolve(fastEventGroup);
      if (!eventGrpPromise) eventGrpPromise = Promise.resolve(access.eventGroup ? access.eventGroup(email) : access.groupFor(email));
      return eventGrpPromise;
    }

    return async function check(entry){
      if (!entry) return null;
      if (entry.vis === 'project') {
        const canProj = await canArea('projects');
        if (!canProj) return Object.assign({}, entry, { snippet: '', _titleOnly: true });
        return entry;
      }
      if (!(await canArea(entry.area))) return null;
      if (entry.vis === 'event') {
        if (entry.hidden) return null;   // search never surfaces unreleased events
        const grp = await eventGroup();
        if (!accessLib.seesEvent(grp, { visibleTo: entry.visibleTo || 'internal' })) return null;
      }
      if (entry.vis === 'private') {
        if (!slackId || !Array.isArray(entry.readers) || entry.readers.indexOf(slackId) === -1) return null;
      }
      return entry;
    };
  }

  function publicRow(entry, extra){
    return Object.assign({
      id: entry.id,
      scope: entry.scope,
      title: entry.title,
      where: entry.where,
      snippet: entry.snippet || '',
      href: entry.href,
      boost: entry.boost || 50,
    }, extra || {});
  }

  // Fast permission-filtered autocomplete catalog (`searchSuggest({ action: 'catalog', etag })`).
  // Cached in Cloud Function RAM for 60s; returns `{ unchanged: true }` if caller's etag matches.
  async function getCatalog(who, clientEtag){
    const [, ] = await Promise.all([
      access.requireAccess(who.email, 'search', 'view'),
      ensureIndex(),
    ]);
    let snap = catalogMem && Date.now() < catalogMem.expiresAt ? catalogMem.data : null;
    if (!snap) {
      const doc = await catalogRef().get();
      if (doc.exists && doc.data().version >= INDEX_VERSION && Array.isArray(doc.data().rows)) {
        snap = doc.data();
      } else {
        await rebuildAll();
        snap = catalogMem && catalogMem.data;
      }
      if (snap) catalogMem = { data: snap, expiresAt: Date.now() + 60 * 1000 };
    }
    if (!snap) return { etag: '', truncated: true, items: [] };

    const check = await makeVisibilityChecker(who.email, who.slackId);
    const areaAllowed = {};
    const rows = snap.rows || [];
    const items = [];
    // Filter compact tuples: [scope, area, vis, visibleTo, title, where, href, boost, aliases]
    for (let i = 0; i < rows.length; i++){
      const r = rows[i];
      const scope = r[0], area = r[1], vis = r[2], visibleTo = r[3];
      if (vis === 'private') continue;
      if (vis !== 'project') {
        if (!(area in areaAllowed)) {
          areaAllowed[area] = !!(await check({ area, vis: 'open' }));
        }
        if (!areaAllowed[area]) continue;
        if (vis === 'event') {
          const okEv = await check({ area, vis: 'event', visibleTo, hidden: false });
          if (!okEv) continue;
        }
      }
      items.push({ scope, title: r[4], where: r[5], href: r[6], boost: r[7], text: r[8] || '' });
    }
    // Scope etag by caller's visible item count + catalog etag so permission changes invalidate cleanly.
    const userEtag = snap.etag + ':' + items.length;
    if (clientEtag && clientEtag === userEtag) {
      return { unchanged: true, etag: userEtag, truncated: !!snap.truncated };
    }
    return { etag: userEtag, truncated: !!snap.truncated, items };
  }

  // Scalable O(K) query against searchIndex for both autocomplete (`suggest`) and full search (`search`).
  async function queryIndex(who, opts){
    const mode = opts.mode === 'search' ? 'search' : 'suggest';
    const rawQ = String(opts.q || '').trim().slice(0, 200);
    const scope = typeof opts.scope === 'string' && /^[a-z0-9-]{1,40}$/.test(opts.scope) ? opts.scope : '';
    const limit = Math.min(Math.max(Number(opts.limit) || (mode === 'suggest' ? 6 : 30), 1), mode === 'suggest' ? 12 : 100);
    const offset = Math.max(Number(opts.offset) || 0, 0);

    const anchors = rank.queryAnchors(rawQ);
    if (!anchors.prefixAnchors.length) {
      await access.requireAccess(who.email, 'search', 'view');
      return mode === 'suggest'
        ? { suggestions: [], complete: true }
        : { results: [], total: 0, hasMore: false, counts: {}, partial: false };
    }

    // Parallelize auth gate, index readiness, and caller permission snapshot in ONE roundtrip.
    const [, , check] = await Promise.all([
      access.requireAccess(who.email, 'search', 'view'),
      ensureIndex(),
      makeVisibilityChecker(who.email, who.slackId),
    ]);

    const byId = {};
    let anyTruncated = false;

    function absorb(slice){
      if (slice.truncated) anyTruncated = true;
      slice.docs.forEach((d) => { if (d && d.id && !byId[d.id]) byId[d.id] = d; });
    }

    if (mode === 'suggest') {
      const fetchLim = 40;
      const jobs = anchors.prefixAnchors.map((tok) => fetchSlice('prefixes', tok, scope, fetchLim));
      if (anchors.termAnchors[0]) jobs.push(fetchSlice('terms', anchors.termAnchors[0], scope, 25));
      (await Promise.all(jobs)).forEach(absorb);
      if (Object.keys(byId).length < 4 && anchors.prefixAnchors[0].length >= 4) {
        const shortPref = anchors.prefixAnchors[0].slice(0, 3);
        if (shortPref !== anchors.prefixAnchors[0]) absorb(await fetchSlice('prefixes', shortPref, scope, 40));
      }
    } else {
      const fetchLim = 120;
      const jobs = [];
      anchors.prefixAnchors.forEach((tok) => jobs.push(fetchSlice('prefixes', tok, '', fetchLim)));
      anchors.termAnchors.forEach((tok) => jobs.push(fetchSlice('terms', tok, '', fetchLim)));
      if (scope) {
        jobs.push(fetchSlice('prefixes', anchors.prefixAnchors[0], scope, fetchLim));
        if (anchors.termAnchors[0]) jobs.push(fetchSlice('terms', anchors.termAnchors[0], scope, fetchLim));
      }
      (await Promise.all(jobs)).forEach(absorb);
      if (Object.keys(byId).length < 4 && anchors.prefixAnchors[0].length >= 4) {
        absorb(await fetchSlice('prefixes', anchors.prefixAnchors[0].slice(0, 3), scope, 60));
      }
    }

    // Apply server-side permissions (O(1) synchronous in prod; promise-deduped in tests).
    const visible = (await Promise.all(Object.values(byId).map(check))).filter(Boolean);
    const prepared = rank.prepare(rawQ);
    const rankItems = visible.map((e) => ({
      title: e.title,
      where: e.where,
      text: e._titleOnly ? '' : (e.snippet + ' ' + (e.terms || []).join(' ')),
      boost: e.boost,
      _entry: e,
    }));

    const rankOpts = mode === 'suggest'
      ? { prefixLast: true, minPrefix: 2, fuzzy: true, useBoost: true }
      : { prefixLast: false, fuzzy: true, useBoost: false };

    let scored = rank.rank(rankItems, prepared, rankOpts);
    if (scored.some((h) => !h.partial)) scored = scored.filter((h) => !h.partial);

    if (mode === 'suggest') {
      const seenHref = {};
      const deduped = scored.filter((h) => {
        const href = h.item._entry.href;
        if (seenHref[href]) return false;
        seenHref[href] = true;
        return true;
      });
      const suggestions = deduped.slice(0, limit).map((h) => publicRow(h.item._entry, { partial: !!h.partial }));
      const complete = !anyTruncated && deduped.length <= limit;
      return { suggestions, complete };
    }

    const counts = {};
    scored.forEach((h) => {
      if (!h.partial) {
        const sc = h.item._entry.scope;
        counts[sc] = (counts[sc] || 0) + 1;
      }
    });
    const scoped = scope ? scored.filter((h) => h.item._entry.scope === scope) : scored;
    const partial = !!(scoped[0] && scoped[0].partial);
    const page = scoped.slice(offset, offset + limit).map((h) => publicRow(h.item._entry, { partial: !!h.partial }));
    return {
      results: page,
      total: scoped.length,
      hasMore: offset + page.length < scoped.length,
      counts,
      partial,
    };
  }

  // Incremental real-time sync for a single changed document (top-level or 1 collection down).
  async function handleTopWrite(colName, docId, after){
    if (!TOP_INDEXED.has(colName)) return 0;
    const parent = colName + '/' + docId;
    if (colName === 'handbook') return replaceParent(parent, entriesForHandbook(docId, after));
    if (colName === 'guides') return replaceParent(parent, entriesForGuide(docId, after));
    if (colName === 'skills') return replaceParent(parent, entriesForSkill(docId, after));
    if (colName === 'events') return replaceParent(parent, entriesForEvent(docId, after));
    if (colName === 'collabWeekSessions') return replaceParent(parent, entriesForSession(docId, after));
    if (colName === 'collabWeekTalks') return replaceParent(parent, entriesForTalk(docId, after));
    if (colName === 'gpuServers') return replaceParent(parent, entriesForGpuServer(docId, after));
    if (colName === 'partnerships') return replaceParent(parent, entriesForPartnership(docId, after));
    if (colName === 'problemBank') {
      let n = await replaceParent(parent, entriesForProblem(docId, after));
      const bms = await db.collection('benchmarks').where('problem_id', '==', docId).get();
      const live = after && !after.archived ? new Set([docId]) : new Set();
      for (const b of bms.docs) n += await replaceParent('benchmarks/' + b.id, entriesForBenchmark(b.id, b.data(), live));
      return n;
    }
    if (colName === 'benchmarks') {
      if (!after) return replaceParent(parent, []);
      const prob = after.problem_id ? await db.collection('problemBank').doc(after.problem_id).get() : null;
      const live = prob && prob.exists && !prob.data().archived ? new Set([after.problem_id]) : new Set();
      return replaceParent(parent, entriesForBenchmark(docId, after, live));
    }
    if (colName === 'projects') {
      if (!after || isPastPaper(after)) return replaceParent(parent, []);
      const ws = await db.collection('projectWorkspaces').doc(docId).get();
      const active = !!(ws.exists && !(ws.data().completedAt > 0) && (!workspaceStarted || workspaceStarted(ws.data())));
      return replaceParent(parent, entriesForProject(Object.assign({ projectId: docId }, after), active));
    }
    if (colName === 'members') {
      const emailKey = String((after && after.email) || docId).toLowerCase();
      const pKey = 'members/' + sha(emailKey).slice(0, 20);
      if (!after) return replaceParent(pKey, []);
      const peopleSnap = await db.collection('people').where('email', '==', emailKey).limit(1).get();
      const slackId = peopleSnap.docs[0] ? peopleSnap.docs[0].id : '';
      return replaceParent(pKey, entriesForMember(emailKey, after, slackId));
    }
    if (colName === 'people') {
      const emailKey = String((after && after.email) || '').toLowerCase();
      if (!emailKey) return 0;
      const mSnap = await db.collection('members').doc(emailKey).get();
      const pKey = 'members/' + sha(emailKey).slice(0, 20);
      return replaceParent(pKey, mSnap.exists ? entriesForMember(emailKey, mSnap.data(), docId) : []);
    }
    if (colName === 'conversations') {
      if (!after) return replaceParent(parent, []);
      const replies = await db.collection('conversations').doc(docId).collection('messages').get()
        .then((m) => m.docs.map((y) => y.data().body), () => []);
      return replaceParent(parent, entriesForConversation(docId, after, replies));
    }
    if (OWN_STORE_MAP[colName]) {
      return replaceParent(parent, entriesForOwnList(OWN_STORE_MAP[colName], docId, after));
    }
    return 0;
  }

  async function handleNestedWrite(c1, d1, c2, d2, after){
    if (c1 === 'boards' && c2 === 'cards') {
      const parent = 'boards/' + d1 + '/cards/' + d2;
      if (!after) return replaceParent(parent, []);
      const boardSnap = await db.collection('boards').doc(d1).get();
      const b = boardSnap.exists ? boardSnap.data() : null;
      if (!b || (b.status || 'approved') !== 'approved') return replaceParent(parent, []);
      const entries = entriesForBoardCard(d1, b.label || d1, d2, after);
      if (!isPastPaper(after)) {
        entries.push.apply(entries, entriesForProject(Object.assign({ cardId: d2, boardId: d1 }, after), true));
      }
      return replaceParent(parent, entries);
    }
    if (c1 === 'conversations' && c2 === 'messages') {
      const convSnap = await db.collection('conversations').doc(d1).get();
      if (!convSnap.exists) return replaceParent('conversations/' + d1, []);
      const replies = await db.collection('conversations').doc(d1).collection('messages').get()
        .then((m) => m.docs.map((y) => y.data().body), () => []);
      return replaceParent('conversations/' + d1, entriesForConversation(d1, convSnap.data(), replies));
    }
    if ((c1 === 'guides' || c1 === 'handbook') && c2 === 'comments') {
      const parent = c1 + '/' + d1 + '/comments/' + d2;
      if (!after) return replaceParent(parent, []);
      const pageSnap = await db.collection(c1).doc(d1).get();
      const title = pageSnap.exists ? (pageSnap.data().title || d1) : d1;
      return replaceParent(parent, entriesForDocComment(c1, d1, d2, after, title));
    }
    return 0;
  }

  function callerInfo(request){
    const email = signedInEmail(request).toLowerCase();
    const ids = request.auth && request.auth.token && request.auth.token.firebase
      && request.auth.token.firebase.identities && request.auth.token.firebase.identities['oidc.slack'];
    const slackId = Array.isArray(ids) && ids[0] ? String(ids[0]) : '';
    return { email, slackId };
  }

  // minInstances: 1 keeps autocomplete warm on production (same rationale as getAllProjects).
  const searchSuggest = onCall({ timeoutSeconds: 120, memory: '512MiB', minInstances: 1 }, async (request) => {
    const who = callerInfo(request);
    const d = request.data || {};
    if (d.action === 'catalog') return getCatalog(who, typeof d.etag === 'string' ? d.etag : '');
    return queryIndex(who, { mode: 'suggest', q: d.q, scope: d.scope, limit: d.limit });
  });

  const siteSearch = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (request) => {
    const who = callerInfo(request);
    const d = request.data || {};
    return queryIndex(who, { mode: 'search', q: d.q, scope: d.scope, limit: d.limit, offset: d.offset });
  });

  const rebuildSearchIndex = onCall({ timeoutSeconds: 300, memory: '512MiB' }, async (request) => {
    const email = signedInEmail(request);
    if (!(await isFullWrite(email))) throw new HttpsError('permission-denied', 'Only PIs and admins can rebuild the search index.');
    return rebuildAll();
  });

  const syncSearchIndex = onSchedule({ schedule: '0 */6 * * *', timeZone: 'Europe/London', timeoutSeconds: 300, memory: '512MiB' }, async () => {
    await rebuildAll();
  });

  const onSearchIndexWrite = onDocumentWritten('{c1}/{d1}', async (event) => {
    const c1 = event.params && event.params.c1;
    if (!TOP_INDEXED.has(c1)) return;
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    await handleTopWrite(c1, event.params.d1, after);
  });

  const onSearchIndexNestedWrite = onDocumentWritten('{c1}/{d1}/{c2}/{d2}', async (event) => {
    const p = event.params || {};
    const ok = (p.c1 === 'boards' && p.c2 === 'cards')
      || (p.c1 === 'conversations' && p.c2 === 'messages')
      || ((p.c1 === 'guides' || p.c1 === 'handbook') && p.c2 === 'comments');
    if (!ok) return;
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    await handleNestedWrite(p.c1, p.d1, p.c2, p.d2, after);
  });

  return {
    searchSuggest, siteSearch, rebuildSearchIndex, syncSearchIndex,
    onSearchIndexWrite, onSearchIndexNestedWrite,
    // Exposed for tests and programmatic callers:
    queryIndex, getCatalog, rebuildAll, handleTopWrite, handleNestedWrite,
  };
};

Object.assign(module.exports, {
  INDEX_VERSION, BOOST, BATCH_MAX_OPS, BATCH_MAX_INDEX_ENTRIES,
  plain, safeDocId, buildEntry, buildCatalogSnapshot, estimateIndexEntries, chunkOpsByIndexBudget,
  entriesForHandbook, entriesForGuide, entriesForSkill, entriesForEvent,
  entriesForSession, entriesForTalk, entriesForGpuServer, entriesForMember,
  entriesForPartnership, entriesForOwnList, entriesForProblem, entriesForBenchmark,
  entriesForProject, entriesForBoardCard, entriesForConversation, entriesForDocComment,
});
