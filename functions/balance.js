'use strict';
// What each person contributed to BOLD.OS and how much they used it: in numbers (contentBalance: Network › Contributed
// and used) and one by one, as who's joined to what (contentGraph: Network › Graph), both from the same records.
//
// Contributed: what they made or did, from each thing's own document (madeOf), in points by effort (MADE). Used: the
// different things of others they viewed or used, from the monitor (functions/monitor.js), in points too (USE). Reach:
// how many others viewed or used what they made. All since SINCE, the first whole day the monitor ran: what was viewed
// before isn't known, so what was made before isn't counted either (but it reaches people now).
// Left out: what's private (letters, introductions asked for, requests, private conversations, hidden events), pages that only list things, and what the monitor never says whose it is (countOnly).
// A person's own agent counts as them; BOLD's AI agents (agent-list.js) as themselves.
const T = require('./monitor-things');
const lists = require('./collections').all;
const { makersOf, isOpen } = require('./monitor')._internal;
const embeddings = require('./embeddings');
const { peopleAt } = require('./places');
const Agents = require('./agent-list');

const SINCE = Date.UTC(2026, 11, 11);
const KEEP_MS = 5 * 60 * 1000;

// The ways to contribute, in the order they're listed. [key, what it says, points].
const MADE = [
  ['project', 'Projects and papers, as an author', 5], ['problem', 'Problems and verifiers added', 5], ['skill', 'Agent skills and tools added', 5],
  ['guide', 'Guides added', 5], ['event', 'Events and series added', 5],
  ['change', 'Changes to the BOLDiquette, guides, skills and tools', 2], ['review', 'Reviews of papers, projects and changes', 2],
  ['talk', 'Talks given and sessions led', 2], ['card', 'Cards finished', 2], ['listed', 'Clusters, servers and experiments added', 2],
  ['conversation', 'Conversations started', 1], ['reply', 'Replies in conversations', 1], ['comment', 'Comments', 1], ['offer', 'Introductions offered', 1],
];
// The ways to use: the monitor's types, a few together. Each thing once: viewed, or used.
const USE = { viewed: 1, used: 3 };
const USED = [
  ['project', 'Projects and papers', ['project', 'paper']], ['problem', 'Problems and verifiers', ['problem', 'benchmark']],
  ['skill', 'Agent skills and tools', ['skill', 'tool']], ['guide', 'The BOLDiquette and guides', ['handbook', 'guide']],
  ['change', 'Proposed changes', ['change']], ['event', 'Events, series, sessions and talks', ['event', 'series', 'session', 'talk']],
  ['listed', 'Clusters, servers and experiments', ['gpu', 'experiment'].concat(lists.filter((l) => l.own).map((l) => l.key))],
  ['desk', 'Service desk cards', ['desk-card']], ['conversation', 'Conversations and topics', ['conversation', 'topic']],
];
// What the monitor calls a use and is a contribution here, or only says it was read.
const CONTRIBUTES = ['commented', 'replied', 'reviewed', 'decided'], ONLY_READ = ['read'];
const USED_OF = {};
USED.forEach((u) => u[2].forEach((t) => { USED_OF[t] = u[0]; }));

const lower = (v) => String((v && typeof v === 'object' ? v.email : v) || '').trim().toLowerCase();
const ms = (t) => typeof t === 'number' ? t : t && t.toMillis ? t.toMillis() : 0;
const OWN_LISTS = {};
lists.filter((l) => l.own).forEach((l) => { OWN_LISTS[l.stores[0].store] = l; });
const PAGE_AREA = { handbook: 'boldiquette', guides: 'guides', skills: 'skills', agentTools: 'tools' };
const PAGE_TYPE = { handbook: 'handbook', guides: 'guide', skills: 'skill', agentTools: 'tool' };

// Pure: what the document at `path` says people contributed → [{ kind, who, at, area, thing }]. thing: what it made, as
// the monitor calls it, so others' views of it are its maker's reach. `parent`: a message's conversation, a session's event.
// on: what it was done on (a reply's conversation, a finished card's project), for the graph.
// emailOf(name): the email of somebody in BOLD by that name, or ''.
function madeOf(path, d, parent, emailOf){
  const s = path.split('/'), top = s[0], n = s.length, out = [];
  if (!d) return out;
  const add = (kind, who, at, area, thing, on) => [].concat(who || []).map(lower).filter((e, i, all) => e.indexOf('@') > 0 && all.indexOf(e) === i)
    .forEach((e) => out.push({ kind, who: e, at: ms(at), area, thing: thing || '', on: on || thing || '' }));
  const some = (list, or) => (Array.isArray(list) && list.map(lower).filter(Boolean).length ? list : or);
  const one = { problemBank: ['problem', 'problem-bank', 'problem'], benchmarks: ['problem', 'problem-bank', 'benchmark'],
    skills: ['skill', 'skills', 'skill'], agentTools: ['skill', 'tools', 'tool'], guides: ['guide', 'guides', 'guide'], gpuServers: ['listed', 'gpu-servers', 'gpu'],
    experiments: ['listed', 'experimental', 'experiment'], eventSeries: ['event', 'events', 'series'], events: ['event', 'events', 'event'], introOffers: ['offer', 'service-desk', 'offer'] }[top];
  if (n === 2 && OWN_LISTS[top]) { if (isOpen(d)) add('listed', d.createdBy, d.createdAt, OWN_LISTS[top].area, OWN_LISTS[top].key + ':' + s[1]); }
  else if (n === 2 && top === 'projects') {
    if (!isOpen(d)) return out;
    const q = d.proposal || {};
    add('project', [d.submittedBy].concat(d.authorEmails || []), d.createdAt, 'projects', 'project:' + (d.projectId || s[1]));
    if (['approved', 'declined'].indexOf(q.status) >= 0) add('review', q.decidedBy, q.decidedAt, 'projects', '', 'project:' + (d.projectId || s[1]));
  } else if (n === 2 && top === 'conversations') {
    // One copied from comments, a card, a proposal or Slack was written there, and Sofya's are between the two.
    if (d.private === false && d.source === 'site') add('conversation', d.createdBy, d.at, 'conversations', 'conversation:' + s[1]);
  } else if (n === 2 && (top === 'collabWeekTalks' || top === 'collabWeekSessions')) {
    // Whoever gives the talk or leads the session, not who typed it in.
    if (!isOpen(d) || (parent && !isOpen(parent))) return out;
    add('talk', some(top === 'collabWeekTalks' ? d.presenterEmails : (d.leads || []).filter((l) => l && l.email), d.createdBy), d.createdAt, 'events', (top === 'collabWeekTalks' ? 'talk:' : 'session:') + s[1]);
  } else if (n === 2 && one) {
    // An occurrence of a series isn't somebody's work each time.
    if (!isOpen(d) || (top === 'events' && d.series)) return out;
    add(one[0], d.createdBy || d.by, d.createdAt || d.at, one[1], one[2] + ':' + s[1]);
  } else if (n === 2 && top === 'branches') {
    if (['accepted', 'declined'].indexOf(d.status) >= 0) add('review', d.decidedBy, d.decidedAt, 'guides', '', 'change:' + s[1]);
  } else if (n === 4 && top === 'boards' && s[2] === 'cards') {
    add('project', [d.submittedBy].concat(d.authorEmails || []), d.createdAt, 'ml-cycle', 'project:' + (d.projectId || s[3]));
    // A review that's finished; when isn't kept, so when the paper last changed.
    [['junior', d.jrReviewState], ['senior', d.srReviewState]].forEach((r) => { if (r[1] === 'approved') add('review', (d.reviewers || {})[r[0]], d.updatedAt || d.createdAt, 'ml-cycle', '', 'project:' + (d.projectId || s[3])); });
    [].concat(d.discussion || [], ...(d.checklist || []).map((i) => (i && i.comments) || [])).forEach((m) => [m].concat((m && m.replies) || []).forEach((c) => {
      if (c && c.body) add('comment', c.authorEmail, c.timestamp || c.at, 'ml-cycle', '', 'project:' + (d.projectId || s[3]));
    }));
  } else if (n === 4 && top === 'projectWorkspaces' && s[2] === 'presentations') {
    // Whoever gave it, by name, else whoever added it. One that's a talk or session of an event is the same talk.
    const o = d.occasion || {}, gave = emailOf ? String(d.presenter || '').split(/,|;|&| and /).map((x) => emailOf(x.trim())) : [];
    add('talk', some(gave, d.by), d.at, 'projects', o.talkSlug ? 'talk:' + o.talkSlug : o.sessionSlug ? 'session:' + o.sessionSlug : '', 'project:' + s[1]);
  } else if (n === 4 && top === 'projectWorkspaces' && s[2] === 'work') {
    if (d.column === 'done') add('card', d.assigneeEmails, d.movedAt || d.updatedAt, 'projects', '', 'project:' + s[1]);
  } else if (n === 6 && top === 'projectWorkspaces' && s[2] === 'work' && s[4] === 'comments') add('comment', d.by, d.at, 'projects', '', 'project:' + s[1]);
  else if (n === 4 && top === 'conversations' && s[2] === 'messages') {
    const ai = Agents.emailOf(Agents.writerOf(d));
    if (parent && parent.private === false && (ai || d.source === 'site' || d.said)) add('reply', ai || d.createdBy, d.at, 'conversations', '', 'conversation:' + s[1]);
  } else if (n === 4 && PAGE_AREA[top] && s[2] === 'comments') {
    add('comment', Agents.emailOf(Agents.writerOf({ agent: d.agent })) || d.by || d.email, d.at, PAGE_AREA[top], '', PAGE_TYPE[top] + ':' + s[1]);
  } else if (n === 4 && PAGE_AREA[top] && s[2] === 'proposals') {
    // Whoever decided on one from before branches (a branch says who itself, once for all its pages).
    if (!d.branch && ['accepted', 'declined'].indexOf(d.status) >= 0) add('review', d.decidedBy, d.decidedAt, PAGE_AREA[top], '', PAGE_TYPE[top] + ':' + s[1]);
    // Each change to a page, as its commits; not one that's a draft, or that was declined or withdrawn.
    if (['open', 'accepted'].indexOf(d.status) < 0) return out;
    const each = d.commits || (d.kind === 'batch' ? d.changes || [] : [d]);
    each.forEach((c) => add('change', (c && c.by) || d.by, (c && c.at) || d.at, PAGE_AREA[top], d.branch ? 'change:' + d.branch : '', d.branch ? '' : PAGE_TYPE[top] + ':' + s[1]));
  } else if (n === 2 && top === 'changelog') {
    // A page edited without a proposal (an accepted one is the proposer's, above).
    if (d.kind === 'edited' && PAGE_AREA[d.collection] && !d.proposedBy) add('change', d.by, d.at, PAGE_AREA[d.collection], '', d.docId ? PAGE_TYPE[d.collection] + ':' + d.docId : '');
  }
  return out;
}

// Pure: a monitor's record → { kind, how: viewed | used, who, at, area, thing }, or null if it isn't someone using something
// somebody made. A part of a page, a reply or a comment is its page or conversation.
function usedOf(r){
  const p = r && r.who ? T.parse(r.thing) : null;
  if (!p || !USED_OF[p.type] || T.TYPES[p.type].countOnly || CONTRIBUTES.indexOf(r.did) >= 0) return null;
  return { kind: USED_OF[p.type], how: r.how === 'used' && ONLY_READ.indexOf(r.did) < 0 ? 'used' : 'viewed', did: r.did || '', who: lower(r.who), at: ms(r.last) || ms(r.at), area: T.TYPES[p.type].area, thing: p.type + ':' + p.id };
}

// Pure: { made, used } (records as above), makers ({ thing: [emails] }: who's on it, so doesn't use it) → { email: { made:
// { kind: n }, used: { kind: { viewed, used } }, reach } }, of the areas `sees` says yes to, since `since`. What's
// registered twice (a project and its paper) is made once; what's used many times counts once, for the most they did.
function balanceOf(recs, makers, sees, since){
  const out = {}, mine = {}, seen = new Set(), best = {}, reached = {};
  const own = (e, t) => { (mine[t] = mine[t] || new Set()).add(e); }, of = (e) => out[e] = out[e] || { made: {}, used: {}, reach: 0 };
  Object.keys(makers || {}).forEach((t) => makers[t].forEach((e) => own(e, t)));
  recs.made.forEach((r) => { if (r.thing) own(r.who, r.thing); });
  const credited = {};
  recs.made.forEach((r) => {
    if (!sees(r.area)) return;
    if (r.thing) (credited[r.thing] = credited[r.thing] || new Set()).add(r.who);
    if (r.at < since) return;
    if (r.thing && r.kind !== 'change') { const k = r.who + ' ' + r.thing; if (seen.has(k)) return; seen.add(k); }
    const m = of(r.who).made; m[r.kind] = (m[r.kind] || 0) + 1;
  });
  recs.used.forEach((r) => {
    if (r.at < since || !sees(r.area) || (mine[r.thing] && mine[r.thing].has(r.who))) return;
    const k = r.who + ' ' + r.thing;
    if (!best[k] || r.how === 'used') best[k] = r;
  });
  Object.keys(best).forEach((k) => {
    const r = best[k], u = of(r.who).used, n = u[r.kind] = u[r.kind] || { viewed: 0, used: 0 };
    n[r.how]++;
    (credited[r.thing] || []).forEach((e) => (reached[e] = reached[e] || new Set()).add(r.who));
  });
  Object.keys(reached).forEach((e) => { of(e).reach = reached[e].size; });
  return out;
}

// Pure: what a document at `path` says its thing is joined to → [[thing, thing, how]]: a conversation to what it's about, a
// session to its event. (A project's problems, parents and talks are in the monitor's records: load.)
function linksOf(path, d){
  const s = path.split('/'), out = [], add = (a, b, how) => { if (a && b && a !== b) out.push([a, b, how]); };
  if (!d || s.length !== 2) return out;
  const me = (type) => type + ':' + s[1];
  if (s[0] === 'conversations') {
    const on = String((d.from && d.from.on) || '').split('/');
    const about = on[0] === 'card' ? 'project:' + on[1] : on[0] === 'branch' ? 'change:' + on[1] : on[0] === 'change' ? PAGE_TYPE[on[1]] + ':' + on[2] : PAGE_TYPE[on[0]] ? PAGE_TYPE[on[0]] + ':' + on[1] : '';
    if (about) add(me('conversation'), about, 'about');
    if (d.project && about !== 'project:' + d.project) add(me('conversation'), 'project:' + d.project, 'about');
    if (d.topicId) add(me('conversation'), 'topic:' + d.topicId, 'topic');
  } else if (s[0] === 'branches') (d.pages || []).forEach((p) => { const q = String(p).split('/'); if (PAGE_TYPE[q[0]]) add(me('change'), PAGE_TYPE[q[0]] + ':' + q[1], 'changes'); });
  else if (s[0] === 'benchmarks') add(me('benchmark'), d.problem_id ? 'problem:' + d.problem_id : '', 'verifies');
  else if (s[0] === 'events') add(me('event'), d.series ? 'series:' + (d.series.id || d.series) : '', 'part-of');
  else if (s[0] === 'collabWeekSessions') add(me('session'), d.eventSlug ? 'event:' + d.eventSlug : '', 'part-of');
  else if (s[0] === 'collabWeekTalks') add(me('talk'), d.sessionSlug ? 'session:' + d.sessionSlug : d.eventSlug ? 'event:' + d.eventSlug : '', 'part-of');
  return out;
}

// Pure: who's joined to what, and what to what, of the areas `sees` says yes to. things: { thing: { title, href, areas } }, only
// those that are open; links: linksOf's; members: [[email, thing]] → { things: { thing: [title, href] }, people: [[email, thing,
// rel, how, at, n]], links: [[thing, thing, how]] }. rel: made (it's theirs), did (something on it: replied, reviewed), used,
// viewed; how: which of those ways (MADE's kinds, 'member', the monitor's `did`); at: the latest, n: how many times.
function graphOf(recs, things, links, members, sees){
  const open = (t) => !!things[t] && Array.from(things[t].areas).some(sees), all = {}, makes = new Set(), out = { things: {}, people: [], links: [] };
  const show = (t) => { out.things[t] = [things[t].title, things[t].href]; };
  const join = (who, thing, rel, how, at) => {
    if (!open(thing)) return;
    const k = [who, thing, rel, how].join(' '), x = all[k] = all[k] || [who, thing, rel, how, 0, 0];
    x[4] = Math.max(x[4], at || 0); x[5]++;
    if (rel === 'made') makes.add(who + ' ' + thing);
  };
  recs.made.forEach((r) => { if (r.on && sees(r.area)) join(r.who, r.on, r.thing === r.on ? 'made' : 'did', r.kind, r.at); });
  // On a project's team, when they aren't an author already.
  members.forEach((m) => { if (!makes.has(m[0] + ' ' + m[1])) join(m[0], m[1], 'made', 'member', m[2]); });
  recs.used.forEach((r) => { if (sees(r.area) && !makes.has(r.who + ' ' + r.thing)) join(r.who, r.thing, r.how, r.how === 'used' ? r.did : '', r.at); });
  // Viewed adds nothing about someone who used it.
  const used = new Set(Object.keys(all).filter((k) => all[k][2] === 'used').map((k) => all[k][0] + ' ' + all[k][1]));
  Object.keys(all).forEach((k) => { const x = all[k]; if (x[2] === 'viewed' && used.has(x[0] + ' ' + x[1])) return; out.people.push(x); show(x[1]); });
  const once = new Set();
  links.forEach((l) => { const k = l.join(' '); if (once.has(k) || !open(l[0]) || !open(l[1])) return; once.add(k); out.links.push(l); show(l[0]); show(l[1]); });
  return out;
}

// What's kept where, as the monitor calls it.
const THING = { projects: 'project', problemBank: 'problem', benchmarks: 'benchmark', skills: 'skill', agentTools: 'tool', guides: 'guide', gpuServers: 'gpu', experiments: 'experiment',
  eventSeries: 'series', events: 'event', collabWeekSessions: 'session', collabWeekTalks: 'talk', conversations: 'conversation', branches: 'change', projectWorkspaces: 'project', conversationTopics: 'topic', serviceDesk: 'desk-card', handbook: 'handbook' };
const typeOf = (c) => THING[c] || (OWN_LISTS[c] && OWN_LISTS[c].key) || '';

module.exports = function({ db, onCall, HttpsError, signedInEmail, access }){
  // Only what's read of each document: a guide's or a problem's whole text isn't.
  const FIELDS = ['createdBy', 'by', 'submittedBy', 'addedBy', 'email', 'presenterEmail', 'authorEmails', 'members', 'people', 'leads', 'speakers', 'contributors',
    'createdAt', 'at', 'hidden', 'private', 'visibleTo', 'status', 'series', 'eventSlug', 'sessionSlug', 'projectId', 'source', 'said', 'presenterEmails', 'decidedBy', 'decidedAt', 'proposal.status', 'proposal.decidedBy', 'proposal.decidedAt',
    'title', 'label', 'name', 'org', 'cardId', 'boardId', 'page', 'problem_id', 'from.on', 'project', 'topicId', 'pages', 'archived'];


  let kept = null, keptAt = 0;
  async function load(){
    const top = Object.keys(THING).concat(['introOffers'], Object.keys(OWN_LISTS));
    const [tops, changes, cards, inside, proposals, people, uses, boards, vectors, similar, map] = await Promise.all([
      Promise.all(top.map((c) => db.collection(c).select(...FIELDS).get())),
      db.collection('changelog').select('kind', 'collection', 'docId', 'by', 'at', 'proposedBy').get(),
      db.collectionGroup('cards').select('submittedBy', 'authorEmails', 'createdAt', 'updatedAt', 'projectId', 'discussion', 'checklist', 'reviewers', 'jrReviewState', 'srReviewState', 'title').get(),
      Promise.all(['presentations', 'work', 'comments', 'messages'].map((c) => db.collectionGroup(c).select('by', 'email', 'at', 'agent', 'model', 'createdBy', 'source', 'said', 'presenter', 'occasion', 'column', 'assigneeEmails', 'movedAt', 'updatedAt').get())),
      db.collectionGroup('proposals').select('by', 'at', 'status', 'kind', 'branch', 'changes', 'commits', 'decidedBy', 'decidedAt').get(),
      db.collection('people').select('name', 'email').get(),
      db.collection('consumption').get(),
      db.collection('boards').select('status').get(),
      db.collection('embeddings').get(),
      db.doc('meta/embeddings').get(),
      db.doc('meta/embeddingPlaces').get(),
    ]);
    const names = {}, paper = {};
    people.docs.forEach((s) => { const n = String(s.data().name || '').trim().toLowerCase(); if (n) names[n] = n in names ? '' : lower(s.data().email); });   // two of the same name: neither
    const emailOf = (n) => names[String(n).toLowerCase()] || '';
    const at = {}, makers = {}, recs = { made: [], used: [] }, things = {}, links = [], members = [], shut = new Set();
    const pending = new Set(boards.docs.filter((s) => s.data().status === 'pending').map((s) => s.id));
    const makes = (thing, d) => { makers[thing] = (makers[thing] || []).concat(makersOf(d)); };
    tops.forEach((q) => q.docs.forEach((s) => {
      const c = s.ref.parent.id, type = typeOf(c);
      at[s.ref.path] = s.data();
      if (type) makes(type + ':' + s.id, s.data());
    }));
    const eventOf = (d) => at['events/' + (d.eventSlug || (at['collabWeekSessions/' + d.sessionSlug] || {}).eventSlug)];
    // What the graph shows: each thing's name and page, unless it isn't open (a project: anywhere it's kept).
    const thing = (t, d, area) => {
      const p = T.parse(t), type = p && T.TYPES[p.type];
      if (!type) return;
      const x = things[t] = things[t] || { title: '', href: '', areas: new Set() }, title = String(d.title || d.label || d.name || d.org || '').slice(0, 200);
      x.areas.add(area || type.area);
      if (!x.title && title) { x.title = title; x.href = type.href(p.id, d); }
    };
    Object.keys(at).forEach((p) => {
      const s = p.split('/'), d = at[p], type = typeOf(s[0]), ev = /^collabWeek/.test(p) ? eventOf(d) : null;
      if (!type) return;
      const t = type + ':' + (s[0] === 'projects' && d.projectId ? d.projectId : s[1]);
      if (!isOpen(d) || (s[0] === 'conversations' && d.private !== false) || (s[0] === 'problemBank' && d.archived) || (ev && !isOpen(ev))) { shut.add(t); return; }
      thing(t, d);
      links.push(...linksOf(p, d));
      if (s[0] === 'projectWorkspaces') (d.members || []).map(lower).filter((e) => e.indexOf('@') > 0).forEach((e) => members.push([e, t, ms(d.createdAt)]));
    });
    const take = (path, d) => recs.made.push(...madeOf(path, d, /^conversations\/.+\/messages\//.test(path) ? at[path.split('/').slice(0, 2).join('/')] : /^collabWeek/.test(path) ? eventOf(d) : null, emailOf));
    Object.keys(at).forEach((p) => take(p, at[p]));
    cards.docs.forEach((s) => {
      const q = s.ref.path.split('/'), d = s.data();
      if (q[0] === 'boards') { paper['paper:' + q[1] + '/' + q[3]] = 'project:' + (d.projectId || q[3]); makes('project:' + (d.projectId || q[3]), d); if (!pending.has(q[1])) thing('project:' + (d.projectId || q[3]), Object.assign({ cardId: q[3], boardId: q[1] }, d), 'ml-cycle'); }
      take(s.ref.path, d);
    });
    [changes, proposals].concat(inside).forEach((q) => q.docs.forEach((s) => take(s.ref.path, s.data())));
    uses.docs.forEach((s) => {
      const d = s.data(), u = usedOf(d);
      if (u) recs.used.push(Object.assign(u, { thing: paper[u.thing] || u.thing }));   // a paper is its project
      if (d.project && ['explores', 'part-of', 'presented'].indexOf(d.did) >= 0) links.push(['project:' + d.project, d.thing, d.did]);
    });
    shut.forEach((t) => { delete things[t]; });
    Object.keys(things).forEach((t) => { if (!things[t].title) delete things[t]; });
    // What each is about (functions/embeddings.js), by the one model they were last given.
    const stands = similar.data() || {}, vecs = {};
    vectors.docs.forEach((s) => { const d = s.data(); if (things[d.thing] && d.model === stands.model) vecs[d.thing] = embeddings.unpack(d.vec); });
    return { recs, makers, things, links, members, vecs, similar: stands, places: JSON.parse((map.data() || {}).json || '{}'), maps: JSON.parse((map.data() || {}).maps || '{}'), at: {} };
  }

  // Everything, worked out at most every KEEP_MS, or again once what everything is about has been (embeddings.js); and, of these areas, the ones somebody sees.
  async function latest(){
    const s = kept && await db.doc('meta/embeddings').get().catch(() => null), done = (s && (s.data() || {}).doneAt) || 0;
    if (!kept || Date.now() - keptAt > KEEP_MS || done > keptAt) {
      keptAt = Date.now();
      kept = load();
      kept.catch(() => { kept = null; });
    }
    return kept;
  }
  async function seenBy(email, areas){
    const ok = {};
    await Promise.all(Array.from(new Set(areas)).map(async (a) => { ok[a] = a === 'site' || await access.can(email, a, 'view'); }));
    return (a) => !!ok[a];
  }
  const OPTIONS = { memory: '512MiB', timeoutSeconds: 120 };

  // contentBalance() → { since, made: [[kind, label, points]], used: [[kind, label]], use: { viewed, used } (points), people: { email: { made, used, reach } } }: for
  // whoever sees People, of the pages they see.
  const contentBalance = onCall(OPTIONS, async (request) => {
    const email = signedInEmail(request);
    await access.requireAccess(email, 'people', 'view');
    const { recs, makers } = await latest();
    return { since: SINCE, made: MADE, used: USED.map((u) => [u[0], u[1]]), use: USE, people: balanceOf(recs, makers, await seenBy(email, recs.made.concat(recs.used).map((r) => r.area)), SINCE) };
  });
  // Where what this graph shows goes (places.js), people by what of theirs is on it; worked out once for those who see the same.
  function placesIn(from, g, k){
    if (from.at[k]) return from.at[k];
    const names = Object.keys(from.maps), all = [from.places].concat(names.map((p) => from.maps[p])), vecs = {};
    const shown = Object.keys(g.things).filter((t) => from.vecs[t] && all.every((m) => m[t]));
    shown.forEach((t) => { vecs[t] = from.vecs[t]; });
    const people = peopleAt(vecs, all, g.people), on = all.map((m, i) => Object.assign(Object.fromEntries(shown.map((t) => [t, m[t]])), people[i]));
    return from.at[k] = { at: on[0], maps: Object.fromEntries(names.map((p, i) => [p, on[i + 1]])) };
  }
  // contentGraph() → graphOf's, with at: { thing or email: [x, y] }, where each goes by what it's about, maps: the same in 3D, at each perplexity, and similar: how that stands (embeddings.js), for whoever sees People, of the pages they see.
  const contentGraph = onCall(OPTIONS, async (request) => {
    const email = signedInEmail(request);
    await access.requireAccess(email, 'people', 'view');
    const from = await latest(), { recs, things, links, members, similar } = from, areas = recs.made.concat(recs.used).map((r) => r.area);
    Object.keys(things).forEach((t) => areas.push(...things[t].areas));
    const sees = await seenBy(email, areas), g = graphOf(recs, things, links, members, sees);
    return Object.assign(g, placesIn(from, g, Array.from(new Set(areas)).filter(sees).sort().join(' ')), { similar: { on: !!similar.on, state: similar.state || '', things: Object.keys(from.vecs).length, at: similar.at || 0 } });
  });

  // { thing: its words (embeddings.contextOf) } of everything that's open, read in full.
  async function contents(){
    const { things } = await load(), docs = {}, replies = {};
    const put = (t, d) => { if (things[t]) (docs[t] = docs[t] || []).push(d); };
    const [tops, cards, messages] = await Promise.all([
      Promise.all(Object.keys(THING).concat(Object.keys(OWN_LISTS)).map((c) => db.collection(c).get())),
      db.collectionGroup('cards').select('title', 'abstractText', 'abstract', 'keywords', 'projectId').get(),
      db.collectionGroup('messages').select('body', 'at').get()]);
    tops.forEach((q) => q.docs.forEach((s) => { const d = s.data(), c = s.ref.parent.id; put(typeOf(c) + ':' + (c === 'projects' && d.projectId ? d.projectId : s.id), d); }));
    cards.docs.forEach((s) => { const q = s.ref.path.split('/'), d = s.data(); if (q[0] === 'boards') put('project:' + (d.projectId || q[3]), d); });
    messages.docs.forEach((s) => { const q = s.ref.path.split('/'); if (q[0] === 'conversations') (replies[q[1]] = replies[q[1]] || []).push(s.data()); });
    const out = {};
    Object.keys(docs).forEach((t) => {
      const m = t.indexOf('conversation:') ? [] : (replies[t.slice(13)] || []).sort((a, b) => ms(a.at) - ms(b.at)).map((x) => x.body);
      const words = embeddings.contextOf(t.split(':')[0], docs[t], m);
      if (words) out[t] = words;
    });
    return out;
  }
  return { contentBalance, contentGraph, contents };
};
module.exports._internal = { madeOf, usedOf, balanceOf, linksOf, graphOf, MADE, USED, USE, USED_OF, SINCE };
