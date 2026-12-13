'use strict';
// What each person produced on BOLD.OS and what they consumed (Network › Produced and consumed).
//
// Produced: what they wrote or added, from each thing's own document (madeOf). Consumed: the different things of
// others they viewed or used, from the monitor (functions/monitor.js). Both since SINCE, the first whole day the
// monitor ran: what was viewed before isn't known, so what was produced before isn't counted either.
// Left out, on both sides: what's private (letters, introductions asked for, requests, private conversations, hidden
// events), what Sofya writes by itself, and, of what's consumed, pages that only list things and what's never said of
// whom (monitor-things.js countOnly). A person's own agent counts as them.
const T = require('./monitor-things');
const lists = require('./collections').all;
const { makersOf, isOpen } = require('./monitor')._internal;

const SINCE = Date.UTC(2026, 11, 11);
const KEEP_MS = 5 * 60 * 1000;

// The ways to produce, in the order they're listed. [key, what it says].
const MADE = [
  ['project', 'Projects and papers registered'], ['presentation', 'Presentations added to projects'], ['card', 'Cards added to boards'],
  ['problem', 'Problems and verifiers added'], ['skill', 'Agent skills and tools added'], ['guide', 'Guides added'],
  ['change', 'Changes to the BOLDiquette, guides, skills and tools'], ['event', 'Events, series, sessions and talks added'],
  ['listed', 'Clusters, servers and experiments added'], ['offer', 'Introductions offered'],
  ['conversation', 'Conversations started'], ['reply', 'Replies in conversations'], ['comment', 'Comments written'],
];
// The ways to consume: the monitor's types, a few together.
const USED = [
  ['project', 'Projects and papers', ['project', 'paper']], ['problem', 'Problems and verifiers', ['problem', 'benchmark']],
  ['skill', 'Agent skills and tools', ['skill', 'tool']], ['guide', 'The BOLDiquette and guides', ['handbook', 'guide']],
  ['change', 'Proposed changes', ['change']], ['event', 'Events, series, sessions and talks', ['event', 'series', 'session', 'talk']],
  ['listed', 'Clusters, servers and experiments', ['gpu', 'experiment'].concat(lists.filter((l) => l.own).map((l) => l.key))],
  ['desk', 'Service desk cards', ['desk-card']], ['conversation', 'Conversations and topics', ['conversation', 'topic']],
  ['reply', 'Replies in conversations', []], ['comment', 'Comments', []],
];
const USED_OF = {};
USED.forEach((u) => u[2].forEach((t) => { USED_OF[t] = u[0]; }));

const lower = (v) => String((v && typeof v === 'object' ? v.email : v) || '').trim().toLowerCase();
const ms = (t) => typeof t === 'number' ? t : t && t.toMillis ? t.toMillis() : 0;
const OWN_LISTS = {};
lists.filter((l) => l.own).forEach((l) => { OWN_LISTS[l.stores[0].store] = l; });
const PAGE_AREA = { handbook: 'boldiquette', guides: 'guides', skills: 'skills', agentTools: 'tools' };

// Pure: what the document at `path` says someone produced → [{ kind, who, at, area, thing }]. thing: as the monitor
// calls it, so it isn't counted as consumed by whoever made it. `parent`: a message's conversation, a session's event.
function madeOf(path, d, parent){
  const s = path.split('/'), top = s[0], n = s.length, out = [];
  if (!d) return out;
  const add = (kind, who, at, area, thing) => { who = lower(who); if (who.indexOf('@') > 0) out.push({ kind, who, at: ms(at), area, thing: thing || '' }); };
  const one = { projects: ['project', 'projects', 'project'], problemBank: ['problem', 'problem-bank', 'problem'], benchmarks: ['problem', 'problem-bank', 'benchmark'],
    skills: ['skill', 'skills', 'skill'], agentTools: ['skill', 'tools', 'tool'], guides: ['guide', 'guides', 'guide'], gpuServers: ['listed', 'gpu-servers', 'gpu'],
    experiments: ['listed', 'experimental', 'experiment'], eventSeries: ['event', 'events', 'series'], events: ['event', 'events', 'event'],
    collabWeekSessions: ['event', 'events', 'session'], collabWeekTalks: ['event', 'events', 'talk'], introOffers: ['offer', 'service-desk', 'offer'] }[top];
  if (n === 2 && OWN_LISTS[top]) { if (isOpen(d)) add('listed', d.createdBy, d.createdAt, OWN_LISTS[top].area, OWN_LISTS[top].key + ':' + s[1]); }
  else if (n === 2 && top === 'conversations') {
    // One copied from comments, a card, a proposal or Slack was written there, and Sofya's are between the two.
    if (d.private === false && d.source === 'site') add('conversation', d.createdBy, d.at, 'conversations', 'conversation:' + s[1]);
  } else if (n === 2 && one) {
    // An occurrence of a series isn't somebody's work each time.
    if (!isOpen(d) || (top === 'events' && d.series)) return out;
    if (['collabWeekSessions', 'collabWeekTalks'].indexOf(top) >= 0 && parent && !isOpen(parent)) return out;
    add(one[0], top === 'projects' ? d.submittedBy : d.createdBy || d.by, d.createdAt || d.at, one[1], one[2] + ':' + (top === 'projects' && d.projectId || s[1]));
  } else if (n === 4 && top === 'boards' && s[2] === 'cards') {
    const paper = 'paper:' + s[1] + '/' + s[3];
    add('project', d.submittedBy, d.createdAt, 'ml-cycle', 'project:' + (d.projectId || s[3]));
    [].concat(d.discussion || [], ...(d.checklist || []).map((i) => (i && i.comments) || [])).forEach((m) => [m].concat((m && m.replies) || []).forEach((c) => {
      if (c && c.body) add('comment', c.authorEmail, c.timestamp || c.at, 'ml-cycle', paper + '#c=' + c.id);
    }));
  } else if (n === 4 && top === 'projectWorkspaces' && s[2] === 'presentations') add('presentation', d.by, d.at, 'projects');
  else if (n === 4 && top === 'projectWorkspaces' && s[2] === 'work') add('card', d.by, d.at, 'projects');
  else if (n === 6 && top === 'projectWorkspaces' && s[2] === 'work' && s[4] === 'comments') add('comment', d.by, d.at, 'projects');
  else if (n === 4 && top === 'conversations' && s[2] === 'messages') {
    if (parent && parent.private === false && (d.source === 'site' || d.said)) add('reply', d.createdBy, d.at, 'conversations', 'conversation:' + s[1] + '#msg=' + s[3]);
  } else if (n === 4 && PAGE_AREA[top] && s[2] === 'comments') {
    const type = { handbook: 'handbook', guides: 'guide', skills: 'skill', agentTools: 'tool' }[top];
    if (!d.agent) add('comment', d.by || d.email, d.at, PAGE_AREA[top], type + ':' + s[1] + '#c=' + s[3]);
  } else if (n === 4 && PAGE_AREA[top] && s[2] === 'proposals') {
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

// Pure: a monitor's record → { kind, who, at, area, thing }, or null if it isn't someone consuming something somebody made.
// A section of a page is the page; a reply or a comment is its own.
function usedOf(r){
  const p = r && r.who ? T.parse(r.thing) : null;
  if (!p || !USED_OF[p.type] || T.TYPES[p.type].countOnly) return null;
  const own = /^(c|msg)=/.test(p.part);
  return { kind: own ? (/^msg=/.test(p.part) ? 'reply' : 'comment') : USED_OF[p.type], who: lower(r.who), at: ms(r.last) || ms(r.at), area: T.TYPES[p.type].area,
    thing: p.type + ':' + p.id + (own ? '#' + p.part : '') };
}

// Pure: { made, used } (records as above), makers ({ thing: [emails] }) → { email: { made: { kind: n }, used: { kind: n } } },
// of the areas `sees` says yes to, since `since`. A thing registered twice (a project and its paper) is made once;
// one consumed many times is consumed once; one's own never.
function balanceOf(recs, makers, sees, since){
  const out = {}, seen = new Set(), mine = new Set();
  Object.keys(makers || {}).forEach((t) => makers[t].forEach((e) => mine.add(e + ' ' + t)));
  recs.made.forEach((r) => { if (r.thing) mine.add(r.who + ' ' + r.thing); });
  const count = (side, r) => { const p = out[r.who] = out[r.who] || { made: {}, used: {} }; p[side][r.kind] = (p[side][r.kind] || 0) + 1; };
  recs.made.forEach((r) => {
    if (r.at < since || !sees(r.area)) return;
    if (r.kind === 'project') { const k = 'made ' + r.thing; if (seen.has(k)) return; seen.add(k); }
    count('made', r);
  });
  recs.used.forEach((r) => {
    const k = r.who + ' ' + r.thing;
    if (r.at < since || !sees(r.area) || mine.has(k) || seen.has(k)) return;
    seen.add(k); count('used', r);
  });
  return out;
}

module.exports = function({ db, onCall, HttpsError, signedInEmail, access }){
  // Only what's read of each document: a guide's or a problem's whole text isn't.
  const FIELDS = ['createdBy', 'by', 'submittedBy', 'addedBy', 'email', 'presenterEmail', 'authorEmails', 'members', 'people', 'leads', 'speakers', 'contributors',
    'createdAt', 'at', 'hidden', 'private', 'visibleTo', 'status', 'series', 'eventSlug', 'sessionSlug', 'projectId', 'source', 'said'];
  const THING = { projects: 'project', problemBank: 'problem', benchmarks: 'benchmark', skills: 'skill', agentTools: 'tool', guides: 'guide', gpuServers: 'gpu', experiments: 'experiment',
    eventSeries: 'series', events: 'event', collabWeekSessions: 'session', collabWeekTalks: 'talk', conversations: 'conversation', branches: 'change', projectWorkspaces: 'project' };

  let kept = null, keptAt = 0;
  async function load(){
    const top = Object.keys(THING).concat(['introOffers'], Object.keys(OWN_LISTS));
    const [tops, changes, cards, inside, proposals, uses] = await Promise.all([
      Promise.all(top.map((c) => db.collection(c).select(...FIELDS).get())),
      db.collection('changelog').where('at', '>=', SINCE).get(),
      db.collectionGroup('cards').select('submittedBy', 'authorEmails', 'createdAt', 'projectId', 'discussion', 'checklist').get(),
      Promise.all(['presentations', 'work', 'comments', 'messages'].map((c) => db.collectionGroup(c).select('by', 'email', 'at', 'agent', 'createdBy', 'source', 'said').get())),
      db.collectionGroup('proposals').select('by', 'at', 'status', 'kind', 'branch', 'changes', 'commits').get(),
      db.collection('consumption').get(),
    ]);
    const at = {}, makers = {}, recs = { made: [], used: [] };
    const makes = (thing, d) => { makers[thing] = (makers[thing] || []).concat(makersOf(d)); };
    tops.forEach((q) => q.docs.forEach((s) => {
      const c = s.ref.parent.id, type = THING[c] || (OWN_LISTS[c] && OWN_LISTS[c].key);
      at[s.ref.path] = s.data();
      if (type) makes(type + ':' + s.id, s.data());
    }));
    const eventOf = (d) => at['events/' + (d.eventSlug || (at['collabWeekSessions/' + d.sessionSlug] || {}).eventSlug)];
    const take = (path, d) => recs.made.push(...madeOf(path, d, /^conversations\/.+\/messages\//.test(path) ? at[path.split('/').slice(0, 2).join('/')] : /^collabWeek/.test(path) ? eventOf(d) : null));
    Object.keys(at).forEach((p) => take(p, at[p]));
    cards.docs.forEach((s) => {
      const q = s.ref.path.split('/'), d = s.data();
      if (q[0] === 'boards') { makes('paper:' + q[1] + '/' + q[3], d); makes('project:' + (d.projectId || q[3]), d); }
      take(s.ref.path, d);
    });
    [changes, proposals].concat(inside).forEach((q) => q.docs.forEach((s) => take(s.ref.path, s.data())));
    uses.docs.forEach((s) => { const u = usedOf(s.data()); if (u) recs.used.push(u); });
    return { recs, makers };
  }

  // contentBalance() → { since, made: [[kind, label]], used: [[kind, label]], people: { email: { made, used } } }: for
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
    return { since: SINCE, made: MADE, used: USED.map((u) => [u[0], u[1]]), people: balanceOf(recs, makers, (a) => ok[a], SINCE) };
  });
  return { contentBalance };
};
module.exports._internal = { madeOf, usedOf, balanceOf, MADE, USED, USED_OF, SINCE };
