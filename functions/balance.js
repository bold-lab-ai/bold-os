'use strict';
// What each person contributed to BOLD.OS and how much they used it (Network › Contributed and used).
//
// Contributed: what they made or did, from each thing's own document (madeOf), in points by effort (MADE). Used: the
// different things of others they viewed or used, from the monitor (functions/monitor.js), in points too (USE). Reach:
// how many others viewed or used what they made. All since SINCE, the first whole day the monitor ran: what was viewed
// before isn't known, so what was made before isn't counted either (but it reaches people now).
// Left out: what's private (letters, introductions asked for, requests, private conversations, hidden events), what
// Sofya writes by itself, pages that only list things, and what the monitor never says whose it is (countOnly).
// A person's own agent counts as them.
const T = require('./monitor-things');
const lists = require('./collections').all;
const { makersOf, isOpen } = require('./monitor')._internal;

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

// Pure: what the document at `path` says people contributed → [{ kind, who, at, area, thing }]. thing: what it made, as
// the monitor calls it, so others' views of it are its maker's reach. `parent`: a message's conversation, a session's event.
// emailOf(name): the email of somebody in BOLD by that name, or ''.
function madeOf(path, d, parent, emailOf){
  const s = path.split('/'), top = s[0], n = s.length, out = [];
  if (!d) return out;
  const add = (kind, who, at, area, thing) => [].concat(who || []).map(lower).filter((e, i, all) => e.indexOf('@') > 0 && all.indexOf(e) === i)
    .forEach((e) => out.push({ kind, who: e, at: ms(at), area, thing: thing || '' }));
  const some = (list, or) => (Array.isArray(list) && list.map(lower).filter(Boolean).length ? list : or);
  const one = { problemBank: ['problem', 'problem-bank', 'problem'], benchmarks: ['problem', 'problem-bank', 'benchmark'],
    skills: ['skill', 'skills', 'skill'], agentTools: ['skill', 'tools', 'tool'], guides: ['guide', 'guides', 'guide'], gpuServers: ['listed', 'gpu-servers', 'gpu'],
    experiments: ['listed', 'experimental', 'experiment'], eventSeries: ['event', 'events', 'series'], events: ['event', 'events', 'event'], introOffers: ['offer', 'service-desk', 'offer'] }[top];
  if (n === 2 && OWN_LISTS[top]) { if (isOpen(d)) add('listed', d.createdBy, d.createdAt, OWN_LISTS[top].area, OWN_LISTS[top].key + ':' + s[1]); }
  else if (n === 2 && top === 'projects') {
    if (!isOpen(d)) return out;
    const q = d.proposal || {};
    add('project', [d.submittedBy].concat(d.authorEmails || []), d.createdAt, 'projects', 'project:' + (d.projectId || s[1]));
    if (['approved', 'declined'].indexOf(q.status) >= 0) add('review', q.decidedBy, q.decidedAt, 'projects');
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
    if (['accepted', 'declined'].indexOf(d.status) >= 0) add('review', d.decidedBy, d.decidedAt, 'guides');
  } else if (n === 4 && top === 'boards' && s[2] === 'cards') {
    add('project', [d.submittedBy].concat(d.authorEmails || []), d.createdAt, 'ml-cycle', 'project:' + (d.projectId || s[3]));
    // A review that's finished; when isn't kept, so when the paper last changed.
    [['junior', d.jrReviewState], ['senior', d.srReviewState]].forEach((r) => { if (r[1] === 'approved') add('review', (d.reviewers || {})[r[0]], d.updatedAt || d.createdAt, 'ml-cycle'); });
    [].concat(d.discussion || [], ...(d.checklist || []).map((i) => (i && i.comments) || [])).forEach((m) => [m].concat((m && m.replies) || []).forEach((c) => {
      if (c && c.body) add('comment', c.authorEmail, c.timestamp || c.at, 'ml-cycle');
    }));
  } else if (n === 4 && top === 'projectWorkspaces' && s[2] === 'presentations') {
    // Whoever gave it, by name, else whoever added it. One that's a talk or session of an event is the same talk.
    const o = d.occasion || {}, gave = emailOf ? String(d.presenter || '').split(/,|;|&| and /).map((x) => emailOf(x.trim())) : [];
    add('talk', some(gave, d.by), d.at, 'projects', o.talkSlug ? 'talk:' + o.talkSlug : o.sessionSlug ? 'session:' + o.sessionSlug : '');
  } else if (n === 4 && top === 'projectWorkspaces' && s[2] === 'work') {
    if (d.column === 'done') add('card', d.assigneeEmails, d.movedAt || d.updatedAt, 'projects');
  } else if (n === 6 && top === 'projectWorkspaces' && s[2] === 'work' && s[4] === 'comments') add('comment', d.by, d.at, 'projects');
  else if (n === 4 && top === 'conversations' && s[2] === 'messages') {
    if (parent && parent.private === false && (d.source === 'site' || d.said)) add('reply', d.createdBy, d.at, 'conversations');
  } else if (n === 4 && PAGE_AREA[top] && s[2] === 'comments') {
    if (!d.agent) add('comment', d.by || d.email, d.at, PAGE_AREA[top]);
  } else if (n === 4 && PAGE_AREA[top] && s[2] === 'proposals') {
    // Whoever decided on one from before branches (a branch says who itself, once for all its pages).
    if (!d.branch && ['accepted', 'declined'].indexOf(d.status) >= 0) add('review', d.decidedBy, d.decidedAt, PAGE_AREA[top]);
    // Each change to a page, as its commits; not one that's a draft, or that was declined or withdrawn.
    if (['open', 'accepted'].indexOf(d.status) < 0) return out;
    const each = d.commits || (d.kind === 'batch' ? d.changes || [] : [d]);
    each.forEach((c) => add('change', (c && c.by) || d.by, (c && c.at) || d.at, PAGE_AREA[top], d.branch ? 'change:' + d.branch : ''));
  } else if (n === 2 && top === 'changelog') {
    // A page edited without a proposal (an accepted one is the proposer's, above).
    if (d.kind === 'edited' && PAGE_AREA[d.collection] && !d.proposedBy) add('change', d.by, d.at, PAGE_AREA[d.collection]);
  }
  return out;
}

// Pure: a monitor's record → { kind, how: viewed | used, who, at, area, thing }, or null if it isn't someone using something
// somebody made. A part of a page, a reply or a comment is its page or conversation.
function usedOf(r){
  const p = r && r.who ? T.parse(r.thing) : null;
  if (!p || !USED_OF[p.type] || T.TYPES[p.type].countOnly || CONTRIBUTES.indexOf(r.did) >= 0) return null;
  return { kind: USED_OF[p.type], how: r.how === 'used' && ONLY_READ.indexOf(r.did) < 0 ? 'used' : 'viewed', who: lower(r.who), at: ms(r.last) || ms(r.at), area: T.TYPES[p.type].area, thing: p.type + ':' + p.id };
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

module.exports = function({ db, onCall, HttpsError, signedInEmail, access }){
  // Only what's read of each document: a guide's or a problem's whole text isn't.
  const FIELDS = ['createdBy', 'by', 'submittedBy', 'addedBy', 'email', 'presenterEmail', 'authorEmails', 'members', 'people', 'leads', 'speakers', 'contributors',
    'createdAt', 'at', 'hidden', 'private', 'visibleTo', 'status', 'series', 'eventSlug', 'sessionSlug', 'projectId', 'source', 'said', 'presenterEmails', 'decidedBy', 'decidedAt', 'proposal.status', 'proposal.decidedBy', 'proposal.decidedAt'];
  const THING = { projects: 'project', problemBank: 'problem', benchmarks: 'benchmark', skills: 'skill', agentTools: 'tool', guides: 'guide', gpuServers: 'gpu', experiments: 'experiment',
    eventSeries: 'series', events: 'event', collabWeekSessions: 'session', collabWeekTalks: 'talk', conversations: 'conversation', branches: 'change', projectWorkspaces: 'project' };

  let kept = null, keptAt = 0;
  async function load(){
    const top = Object.keys(THING).concat(['introOffers'], Object.keys(OWN_LISTS));
    const [tops, changes, cards, inside, proposals, people, uses] = await Promise.all([
      Promise.all(top.map((c) => db.collection(c).select(...FIELDS).get())),
      db.collection('changelog').where('at', '>=', SINCE).get(),
      db.collectionGroup('cards').select('submittedBy', 'authorEmails', 'createdAt', 'updatedAt', 'projectId', 'discussion', 'checklist', 'reviewers', 'jrReviewState', 'srReviewState').get(),
      Promise.all(['presentations', 'work', 'comments', 'messages'].map((c) => db.collectionGroup(c).select('by', 'email', 'at', 'agent', 'createdBy', 'source', 'said', 'presenter', 'occasion', 'column', 'assigneeEmails', 'movedAt', 'updatedAt').get())),
      db.collectionGroup('proposals').select('by', 'at', 'status', 'kind', 'branch', 'changes', 'commits', 'decidedBy', 'decidedAt').get(),
      db.collection('people').select('name', 'email').get(),
      db.collection('consumption').get(),
    ]);
    const names = {}, paper = {};
    people.docs.forEach((s) => { const n = String(s.data().name || '').trim().toLowerCase(); if (n) names[n] = n in names ? '' : lower(s.data().email); });   // two of the same name: neither
    const emailOf = (n) => names[String(n).toLowerCase()] || '';
    const at = {}, makers = {}, recs = { made: [], used: [] };
    const makes = (thing, d) => { makers[thing] = (makers[thing] || []).concat(makersOf(d)); };
    tops.forEach((q) => q.docs.forEach((s) => {
      const c = s.ref.parent.id, type = THING[c] || (OWN_LISTS[c] && OWN_LISTS[c].key);
      at[s.ref.path] = s.data();
      if (type) makes(type + ':' + s.id, s.data());
    }));
    const eventOf = (d) => at['events/' + (d.eventSlug || (at['collabWeekSessions/' + d.sessionSlug] || {}).eventSlug)];
    const take = (path, d) => recs.made.push(...madeOf(path, d, /^conversations\/.+\/messages\//.test(path) ? at[path.split('/').slice(0, 2).join('/')] : /^collabWeek/.test(path) ? eventOf(d) : null, emailOf));
    Object.keys(at).forEach((p) => take(p, at[p]));
    cards.docs.forEach((s) => {
      const q = s.ref.path.split('/'), d = s.data();
      if (q[0] === 'boards') { paper['paper:' + q[1] + '/' + q[3]] = 'project:' + (d.projectId || q[3]); makes('project:' + (d.projectId || q[3]), d); }
      take(s.ref.path, d);
    });
    [changes, proposals].concat(inside).forEach((q) => q.docs.forEach((s) => take(s.ref.path, s.data())));
    uses.docs.forEach((s) => { const u = usedOf(s.data()); if (u) recs.used.push(Object.assign(u, { thing: paper[u.thing] || u.thing })); });   // a paper is its project
    return { recs, makers };
  }

  // contentBalance() → { since, made: [[kind, label, points]], used: [[kind, label]], use: { viewed, used } (points), people: { email: { made, used, reach } } }: for
  // whoever sees People, of the pages they see.
  const contentBalance = onCall({ memory: '512MiB', timeoutSeconds: 120 }, async (request) => {
    const email = signedInEmail(request);
    await access.requireAccess(email, 'people', 'view');
    if (!kept || Date.now() - keptAt > KEEP_MS) {
      keptAt = Date.now();
      kept = load();
      kept.catch(() => { kept = null; });
    }
    const { recs, makers } = await kept;
    const areas = Array.from(new Set(recs.made.concat(recs.used).map((r) => r.area))), ok = {};
    await Promise.all(areas.map(async (a) => { ok[a] = a === 'site' || await access.can(email, a, 'view'); }));
    return { since: SINCE, made: MADE, used: USED.map((u) => [u[0], u[1]]), use: USE, people: balanceOf(recs, makers, (a) => ok[a], SINCE) };
  });
  return { contentBalance };
};
module.exports._internal = { madeOf, usedOf, balanceOf, MADE, USED, USE, USED_OF, SINCE };
