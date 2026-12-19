// ---------- BOLD.OS for agents: personal tokens, a read-only API and MCP ----------
// Anyone in the BOLD Slack makes personal tokens on their profile (its Agents tab;
// apiTokens below). A token acts as its owner and reads what they can read on
// the site: everything lab-wide, plus their own letters and introductions. A token made
// with "Can also act" (`write`) may also act: join and leave projects, ask for and answer
// introductions, ask to join a supervision meeting, ask for a letter, each through the
// page's own callable (act), so the same checks and Slack messages apply.
//
// boldApi (one HTTPS function) answers two ways, from the same tools (TOOLS):
//   POST /mcp            MCP (Streamable HTTP, stateless, JSON responses): for agents
//                        (Claude Code: claude mcp add --scope user --transport http bold-os <url>/mcp
//                        --header "Authorization: Bearer <token>").
//   GET  /v1/<tool>?…    the same tools as JSON, arguments as query parameters.
// Both need `Authorization: Bearer <token>`.
//
// Tokens: apiTokens/{sha-256 of the token} { email, label, prefix (its first 12
// characters, to recognise it), createdAt, lastUsedAt, minute, count }; server only
// (firestore.rules' deny-all). The token itself is shown once, when made, and never
// stored. It works while its owner is in the BOLD Slack (the `people` roster), at most
// RATE_PER_MINUTE requests a minute. Every call is logged in apiLog { email, token
// (prefix), tool, args, at, expireAt } (expireAt: for a Firestore TTL policy, 90 days).
const crypto = require('crypto');
const keycloak = require('./keycloak');
// The lists with the shared pages (functions/collections.js).
const OWN_LISTS = require('./collections').all.filter((d) => d.own);
const verifierHandoff = require('./verifier-handoff');
const pitchModel = require('./project-pitch');
const { isPastPaper } = require('./past-paper');
const { seesEvent, rank: groupRank } = require('./access');
// Search ranking, shared with the site: copied here at deploy (firebase.json's predeploy),
// else the site's copy (run as a script: the repo's root package is an ES module).
const rank = (function(){
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const here = path.join(__dirname, 'search-rank.js'), src = path.join(__dirname, '..', 'src', 'assets', 'js', 'search-rank.js');
  const ctx = { module: { exports: {} } };
  vm.runInNewContext(fs.readFileSync(fs.existsSync(here) ? here : src, 'utf8'), ctx);
  return ctx.module.exports;
})();

// Pure: the agents people have, from their tokens (apiTokens) and the roster (people): whose each is, what it's called,
// whether it acts or only reads, and when it last did. No email, and nothing of the token. One whose owner has left isn't listed.
function agentRows(tokens, people){
  const by = {};
  people.forEach((p) => { if (p.email) by[String(p.email).toLowerCase()] = p; });
  return tokens.filter((t) => !t.revoked && (!t.email || by[String(t.email).toLowerCase()])).map((t) => {
    const p = t.email ? by[String(t.email).toLowerCase()] : null;
    return { name: String(t.label || 'An agent'), id: String(t.id || ''), owner: p ? String(p.name || '') : '', ownerId: p ? String(p.slackId || p._id || '') : '', acts: !!t.write, lastUsedAt: t.lastUsedAt || 0 };
  }).sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name));
}
const agentVia = require('./agent-via');
module.exports = function(deps){
  const { db, admin, onRequest, onCall, HttpsError, logger, callerEmail, isFullWrite,
    allProjectsFromCards, projectGroupForCards, workspaceStarted, groupOf, SITE_URL, SIGN_IN_PROVIDER, secrets, callables,
    monitor, SLACK_BOT_TOKEN, tellStaff, tellPerson, slackText, linkedTitle, joinPageUrl, skillMd, onSchedule, access } = deps;

  const TOKENS_PER_PERSON = 5, RATE_PER_MINUTE = 60, LOG_DAYS = 90;
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
  const GROUP_LABEL = { exec: 'BOLD-exec', staff: 'BOLD-staff', internal: 'BOLD-internal', associate: 'BOLD-associate', pan: 'PAN-BOLD' };

  // ---------- tokens (the profile's Agents row) ----------
  // A token reads; it acts too only once a PI or admin approves (actRequest on the
  // token: { status: open | approved | declined | stopped, note, at, decidedBy,
  // decidedByName, decidedAt }), from the Requests page's Agents tab.
  // data: { action: 'list' } → { tokens: [{ id, label, prefix, write, act, createdAt, lastUsedAt }] }
  //       { action: 'create', label, askAct, note } → { token, id, … }: the token, once;
  //                                       `askAct`: also asks for it to act
  //       { action: 'revoke', id }        its owner, or a PI or admin
  //       { action: 'askAct', id, note }  its owner, for a token that only reads
  //       { action: 'stopAct', id }       its owner, or a PI or admin: back to reading only
  //       { action: 'actRequests' }       PIs and admins → { requests }
  //       { action: 'decideAct', id, accept }   PIs and admins
  //       { action: 'activity', all }     → { tokens, log }: yours (all: everyone's, at Agents' View level)
  //       { action: 'agent', id }         → { agent, log }: one agent's page (agent.html), its token and what it did;
  //                                       its owner, or whoever can view Agents
  const apiTokens = onCall({ secrets: [SLACK_BOT_TOKEN] }, async (request) => {
    const email = callerEmail(request);
    const d = request.data || {};
    const mine = async () => (await db.collection('apiTokens').where('email', '==', email).get()).docs;
    const view = (doc) => { const x = doc.data(); return { id: doc.id, label: (x.label || '') + (x.revoked ? ' (turned off)' : ''), prefix: x.prefix, write: !!x.write, act: x.revoked ? '' : (x.actRequest && x.actRequest.status) || '', createdAt: x.createdAt || 0, lastUsedAt: x.lastUsedAt || 0, kind: x.kind || '', off: !!x.revoked }; };
    const myName = async () => ((await personByEmail(email)) || {}).name || email;
    const askAct = async (ref, label, note) => {
      const n = String(note || '').trim().slice(0, 1000);
      await ref.update({ actRequest: { status: 'open', note: n, at: Date.now() } });
      await Promise.resolve(tellStaff('🤖 ' + slackText(await myName()) + ' asks to let their agent act for them (token “' + slackText(label) + '”)' +
        (n ? ': “' + slackText(n.slice(0, 300)) + '”' : '') + '. ' + linkedTitle('Approve or decline', joinPageUrl() + '#agents') + '.', email, 'agent-requests')).catch((err) => logger.warn('Telling the PIs failed', { error: String(err.message) }));
    };
    const tokenRef = (id) => {
      if (!/^[0-9a-f]{64}$/.test(String(id || ''))) throw new HttpsError('invalid-argument', 'No such token.');
      return db.collection('apiTokens').doc(String(id));
    };
    if (d.action === 'list') return { tokens: (await mine()).map(view).sort((a, b) => b.createdAt - a.createdAt) };
    if (d.action === 'create') {
      const label = String(d.label || '').trim().slice(0, 60);
      if (!label) throw new HttpsError('invalid-argument', 'Name it, e.g. after the agent that will use it.');
      if ((await mine()).length >= TOKENS_PER_PERSON) throw new HttpsError('resource-exhausted', 'You have ' + TOKENS_PER_PERSON + ' tokens: revoke one first.');
      const person = await personByEmail(email);
      const token = 'bold_' + crypto.randomBytes(32).toString('base64url');
      const now = Date.now(), id = sha(token);
      // Never acting from the start: asking to is a request (askAct).
      await db.collection('apiTokens').doc(id).set({ email, name: (person && person.name) || '', label, write: false, prefix: token.slice(0, 12), createdAt: now, lastUsedAt: 0, minute: 0, count: 0 });
      if (d.askAct === true) await askAct(db.collection('apiTokens').doc(id), label, d.note);
      return { token, id, label, write: false, act: d.askAct === true ? 'open' : '', prefix: token.slice(0, 12), createdAt: now, lastUsedAt: 0 };
    }
    if (d.action === 'askAct') {
      const ref = tokenRef(d.id), x = (await ref.get()).data();
      if (!x || x.email !== email) throw new HttpsError('not-found', 'No such token.');
      if (x.revoked) throw new HttpsError('failed-precondition', 'It’s turned off.');
      if (x.write) throw new HttpsError('failed-precondition', 'It acts already.');
      if (x.actRequest && x.actRequest.status === 'open') throw new HttpsError('already-exists', 'You’ve asked already: a PI or admin will decide.');
      await askAct(ref, x.label, d.note);
      return { ok: true };
    }
    if (d.action === 'stopAct') {
      const ref = tokenRef(d.id), x = (await ref.get()).data();
      if (!x) throw new HttpsError('not-found', 'No such token.');
      if (x.email !== email && !(await isFullWrite(email))) throw new HttpsError('permission-denied', 'That’s not your token.');
      await ref.update({ write: false, actRequest: Object.assign({}, x.actRequest, { status: 'stopped', decidedBy: email, decidedByName: await myName(), decidedAt: Date.now() }) });
      return { ok: true };
    }
    if (d.action === 'actRequests' || d.action === 'decideAct') {
      if (!(await isFullWrite(email))) throw new HttpsError('permission-denied', 'Only PIs and admins decide.');
      if (d.action === 'actRequests') {
        const snap = await db.collection('apiTokens').get(), name = await nameOf();
        return { requests: snap.docs.filter((t) => t.data().actRequest).map((t) => {
          const x = t.data(), r = x.actRequest;
          return { id: t.id, owner: name(x.email), email: x.email, label: x.label, prefix: x.prefix, note: r.note || '', status: r.status, at: r.at || 0,
            decidedByName: r.decidedByName || '', decidedAt: r.decidedAt || 0, lastUsedAt: x.lastUsedAt || 0 };
        }).sort((a, b) => (b.status === 'open') - (a.status === 'open') || b.at - a.at) };
      }
      const ref = tokenRef(d.id), accept = d.accept === true, decider = await myName();
      const x = await db.runTransaction(async (tx) => {
        const x = (await tx.get(ref)).data();
        if (!x || !x.actRequest) throw new HttpsError('not-found', 'That request isn’t there: the token may have been revoked.');
        if (x.actRequest.status !== 'open') throw new HttpsError('failed-precondition', 'It’s already been decided.');
        if (x.email === email) throw new HttpsError('permission-denied', 'Another PI or admin decides your own.');
        tx.update(ref, { write: accept, actRequest: Object.assign({}, x.actRequest, { status: accept ? 'approved' : 'declined', decidedBy: email, decidedByName: decider, decidedAt: Date.now() }) });
        return x;
      });
      await Promise.resolve(tellPerson(x.email, accept
        ? '🤖 Your agent can now act for you (token “' + slackText(x.label) + '”), in your name. ' + linkedTitle('See what it does', SITE_URL + 'agent.html?id=' + ref.id) + '.'
        : '🤖 Your request to let your agent act for you (token “' + slackText(x.label) + '”) was declined. It still reads. Ask a PI if you’d like to know more.', 'agent-requests', 'ask-answered')).catch((err) => logger.warn('Telling them failed', { error: String(err.message) }));
      return { ok: true };
    }
    if (d.action === 'revoke') {
      const id = String(d.id || '');
      if (!/^[0-9a-f]{64}$/.test(id)) throw new HttpsError('invalid-argument', 'No such token.');
      const ref = db.collection('apiTokens').doc(id), snap = await ref.get();
      if (!snap.exists) return { ok: true };
      if (snap.data().email !== email && !(await isFullWrite(email))) throw new HttpsError('permission-denied', 'That’s not your token.');
      // Jude's access (sofyaAccess): kept, off, so using the chat doesn't make it again.
      if (snap.data().kind === 'sofya') await ref.update({ revoked: true, write: false, revokedAt: Date.now(), revokedBy: email });
      else await ref.delete();
      return { ok: true };
    }
    // People › Personal agents: every agent on BOLD.OS, one for each token, with whose it is. One nobody owns goes by its own name.
    if (d.action === 'agents') {
      await access.requireAccess(email, 'people', 'view');
      const [tokens, people] = await Promise.all([db.collection('apiTokens').get(), lab.people()]);
      return { agents: agentRows(tokens.docs.map((t) => Object.assign({ id: t.id }, t.data())), people) };
    }
    if (d.action === 'agent') {
      const t = await tokenRef(d.id).get();
      const mineToo = t.exists && t.data().email === email;
      if (!mineToo && !(await access.can(email, 'agents', 'view'))) throw new HttpsError('permission-denied', 'Only its owner, and whoever can see Agents, see an agent.');
      if (!t.exists) throw new HttpsError('not-found', 'No such agent: it may have been revoked.');
      const x = t.data();
      const [logs, people, name, full] = await Promise.all([db.collection('apiLog').where('email', '==', x.email).get(), lab.people(), nameOf(), isFullWrite(email)]);
      const owner = people.filter((p) => String(p.email || '').toLowerCase() === String(x.email || '').toLowerCase())[0];
      return {
        agent: Object.assign(view(t), { owner: name(x.email), ownerId: owner ? String(owner.slackId || owner._id || '') : '', mine: mineToo, manage: mineToo || full }),
        log: logs.docs.map((l) => l.data()).filter((l) => l.token === x.prefix).sort((a, b) => b.at - a.at).slice(0, LOG_SHOWN)
          .map((l) => ({ at: l.at, tool: l.tool, args: l.args === '{}' ? '' : l.args })),
      };
    }
    if (d.action === 'activity') {
      // agents.html (Agents › Activity): what your agents did; with `all`, every agent's (whoever can view Agents:
      // everyone signed in once the table is Page | Edit, 2026-11-05). Each call names its token, `id` opening its page (agent.html).
      // Keyed by owner and prefix: every Jude token's prefix is 'sofya'.
      const all = d.all === true;
      if (all) await access.requireAccess(email, 'agents', 'view');
      const [tokenDocs, logDocs] = await Promise.all([
        all ? db.collection('apiTokens').get().then((x) => x.docs) : mine(),
        (all ? db.collection('apiLog').orderBy('at', 'desc').limit(LOG_SHOWN) : db.collection('apiLog').where('email', '==', email)).get().then((x) => x.docs),
      ]);
      const name = await nameOf();
      const tokenOf = {};
      tokenDocs.forEach((t) => { tokenOf[String(t.data().email).toLowerCase() + '|' + t.data().prefix] = { id: t.id, label: t.data().label }; });
      return {
        all,
        tokens: tokenDocs.map((t) => Object.assign(view(t), { owner: name(t.data().email), mine: t.data().email === email })).sort((a, b) => (b.lastUsedAt || b.createdAt) - (a.lastUsedAt || a.createdAt)),
        log: logDocs.map((x) => x.data()).sort((a, b) => b.at - a.at).slice(0, LOG_SHOWN)
          .map((x) => { const t = tokenOf[String(x.email).toLowerCase() + '|' + x.token];
            return { at: x.at, who: name(x.email), mine: x.email === email, token: t ? t.label : x.token + '… (revoked)', id: t ? t.id : '', tool: x.tool, args: x.args === '{}' ? '' : x.args }; }),
      };
    }
    throw new HttpsError('invalid-argument', 'Unknown action.');
  });
  const LOG_SHOWN = 300;

  async function personByEmail(email){
    const snap = await db.collection('people').where('email', '==', email).limit(1).get();
    if (snap.empty) {
      // The roster keeps Slack's capitalisation.
      const all = await lab.people();
      return all.find((p) => String(p.email || '').toLowerCase() === email) || null;
    }
    return snap.docs[0].data();
  }

  // The token in the request → its owner's email, or an error with an HTTP status. A BOLD.OS token (bold_…), or the
  // Keycloak sign-in of whoever is using Jude's chat (chat.bold-lab.ai: functions/keycloak.js; sofyaAccess).
  async function authorize(req){
    const jwt = /^Bearer\s+(\S+)\s*$/.exec(req.get('authorization') || '');
    if (jwt && keycloak.looksLikeJwt(jwt[1])) return sofyaAccess(jwt[1]);
    const m = /^Bearer\s+(bold_[A-Za-z0-9_-]{20,})\s*$/.exec(req.get('authorization') || '');
    if (!m) throw httpError(401, 'Send your BOLD.OS token: Authorization: Bearer bold_…  Make one on your BOLD.OS profile, in its Agents tab.');
    const ref = db.collection('apiTokens').doc(sha(m[1]));
    const currentLiteService = ref.id === verifierHandoff.serviceHash();
    const minute = Math.floor(Date.now() / 60000);
    const t = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const x = snap.data(), count = x.minute === minute ? (x.count || 0) + 1 : 1;
      // The Lite service token carries every member's handoffs: it has ten times the limit, and each member
      // has their own (verifier-handoff.js, countFor).
      if (count > (currentLiteService ? RATE_PER_MINUTE * 10 : RATE_PER_MINUTE)) return Object.assign({ limited: true }, x);
      // A rotated service credential must never fall back to the owner's general tools.
      tx.update(ref, { minute, count, lastUsedAt: Date.now(), ...(currentLiteService ? {liteVerifierOnly:true} : {}) });
      return x;
    });
    if (!t || t.revoked) throw httpError(401, 'That token isn’t valid: it may have been revoked.');
    if (t.limited) throw httpError(429, 'At most ' + (currentLiteService ? RATE_PER_MINUTE * 10 : RATE_PER_MINUTE) + ' requests a minute: wait a moment.');
    // The Lite service token acts only on members' handoffs, each checked as that member: it doesn't
    // depend on whoever made it still being in the BOLD Slack.
    if (!currentLiteService && !(await personByEmail(t.email))) throw httpError(403, 'Only people in the BOLD Slack can use BOLD.OS.');
    return { liteService: currentLiteService || t.liteVerifierOnly === true, currentLiteService, email: t.email, prefix: t.prefix, name: t.name || '', label: t.label || '', write: !!t.write };
  }
  // Someone using BOLD.OS through Jude's chat: their access is an entry among their tokens (apiTokens/<sha of
  // 'sofya:' + email>, kind 'sofya', made the first time), so their profile's Agents tab shows it and its activity, and
  // acting is asked for and approved as for any token. Revoked, it stays, off (revoked: true), so it isn't made again.
  async function sofyaAccess(token){
    let p;
    try { p = await keycloak.verify(token); }
    catch (err){ throw httpError(401, 'Jude’s sign-in couldn’t be checked: ' + String((err && err.message) || err).slice(0, 120)); }
    const person = await personByEmail(p.email);
    if (!person) throw httpError(403, 'Only people in the BOLD Slack can use BOLD.OS (no BOLD.OS member has ' + p.email + ').');
    const ref = db.collection('apiTokens').doc(sha('sofya:' + p.email)), minute = Math.floor(Date.now() / 60000);
    const t = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        const x = { email: p.email, name: person.name || p.name || '', label: 'Jude (chat.bold-lab.ai)', kind: 'sofya', write: false, prefix: 'sofya', createdAt: Date.now(), lastUsedAt: Date.now(), minute, count: 1 };
        tx.set(ref, x);
        return x;
      }
      const x = snap.data();
      if (x.revoked) return x;
      const count = x.minute === minute ? (x.count || 0) + 1 : 1;
      // The Lite service token carries every member's handoffs: it has ten times the limit, and each member
      // has their own (verifier-handoff.js, countFor).
      if (count > (currentLiteService ? RATE_PER_MINUTE * 10 : RATE_PER_MINUTE)) return Object.assign({ limited: true }, x);
      tx.update(ref, { minute, count, lastUsedAt: Date.now() });
      return x;
    });
    if (t.revoked) throw httpError(403, 'You turned off Jude’s access to BOLD.OS (your profile, Agents tab).');
    if (t.limited) throw httpError(429, 'At most ' + RATE_PER_MINUTE + ' requests a minute: wait a moment.');
    return { email: t.email, prefix: 'sofya', name: t.name || '', label: t.label || 'Jude', write: !!t.write };
  }
  function httpError(status, message){ const e = new Error(message); e.status = status; return e; }

  // The monitor (functions/monitor.js): whoever's agent it is used a skill, a page, a project, or a tool the lab added.
  function used(who, tool, args){
    if (!monitor) return;
    if (tool.added) monitor.toolUsed(who.email, tool.name); else monitor.agentUsed(who.email, tool.name, args);
  }
  function log(who, tool, args){
    const now = Date.now();
    return db.collection('apiLog').add({
      email: who.email, token: who.prefix, tool, args: JSON.stringify(args || {}).slice(0, 300), at: now,
      // A Date is stored as a Timestamp; the Functions emulator's firebase-admin has no admin.firestore.Timestamp.
      expireAt: new Date(now + LOG_DAYS * 86400000),
    }).catch((err) => logger.warn('apiLog failed', { error: String(err.message) }));
  }

  // ---------- lab-wide data, kept a minute per instance ----------
  const cache = {};
  function cached(key, load){
    const hit = cache[key];
    if (hit && Date.now() - hit.at < 60000) return hit.value;
    const value = load().catch((err) => { delete cache[key]; throw err; });
    cache[key] = { at: Date.now(), value };
    return value;
  }
  const docs = (snap) => snap.docs.map((d) => Object.assign({ _id: d.id, _path: d.ref.path }, d.data()));
  const lab = {
    people: () => cached('people', async () => docs(await db.collection('people').get())),
    members: () => cached('members', async () => docs(await db.collection('members').get())),
    boards: () => cached('boards', async () => docs(await db.collection('boards').get())),
    cards: () => cached('cards', async () => (await db.collectionGroup('cards').get()).docs.map((d) => ({ boardId: d.ref.parent.parent.id, id: d.id, data: d.data() }))),
    unassigned: () => cached('projects', async () => (await db.collection('projects').get()).docs.map((d) => ({ id: d.id, data: d.data() }))),
    workspaces: () => cached('workspaces', async () => docs(await db.collection('projectWorkspaces').get())),
    events: () => cached('events', async () => docs(await db.collection('events').get())),
    sessions: () => cached('sessions', async () => docs(await db.collection('collabWeekSessions').get())),
    talks: () => cached('talks', async () => docs(await db.collection('collabWeekTalks').get())),
    rotaSeasons: () => cached('rotaSeasons', async () => docs(await db.collection('groupMeetingSeasons').get())),
    rotaMeetings: () => cached('rotaMeetings', async () => {
      const series = await db.collection('eventSeries').where('page', '==', 'group-meetings.html').limit(1).get();
      return series.empty ? [] : docs(await db.collection('groupRotaMeetings').where('series', '==', series.docs[0].id).get());
    }),
    rotaSlots: () => cached('rotaSlots', async () => docs(await db.collection('groupRotaSlots').get())),
    studies: () => cached('studies', async () => docs(await db.collection('studies').get())),
    series: () => cached('series', async () => docs(await db.collection('eventSeries').get())),
    // Only the events and series `email` sees (their visibleTo; access.seesEvent), for everything that lists them.
    eventsFor: async (email) => { const g = await access.eventGroup(email); return (await lab.events()).filter((x) => seesEvent(g, x)); },
    seriesFor: async (email) => { const g = await access.eventGroup(email); return (await lab.series()).filter((x) => seesEvent(g, x)); },
    skills: () => cached('skills', async () => docs(await db.collection('skills').get())),
    guides: () => cached('guides', async () => docs(await db.collection('guides').get())),
    handbook: () => cached('handbook', async () => docs(await db.collection('handbook').get())),
    comments: () => cached('comments', async () => docs(await db.collectionGroup('comments').get())),
  };

  const url = (href) => SITE_URL + href;
  const plain = (t) => String(t || '').replace(require('./agent-list').ANY_TAG, '@$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_>#]+/g, ' ').replace(/\s+/g, ' ').trim();
  const fold = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const words = (q) => fold(q).split(/\s+/).filter(Boolean);
  const matches = (hay, ws) => { const h = fold(hay); return ws.every((w) => h.indexOf(w) !== -1); };
  const projectHref = (id, board) => 'project.html#id=' + encodeURIComponent(id) + (board ? '&board=' + encodeURIComponent(board) : '');
  const guideHref = (slug) => 'guide.html?guide=' + encodeURIComponent(slug);
  const DAYS = { MO: 'Monday', TU: 'Tuesday', WE: 'Wednesday', TH: 'Thursday', FR: 'Friday', SA: 'Saturday', SU: 'Sunday' };
  function meetingText(m){
    if (!m || !m.day || !m.time) return '';
    const [h, mi] = m.time.split(':').map(Number), end = h * 60 + mi + (m.minutes || 60);
    const pad = (n) => String(n).padStart(2, '0');
    return DAYS[m.day] + 's, ' + m.time + '–' + pad(Math.floor(end / 60) % 24) + ':' + pad(end % 60) + ' London time' +
      (m.every > 1 ? ', every ' + m.every + ' weeks' : '') + (m.until ? ', until ' + m.until : '') + (m.link ? ', on its own link' : '');
  }
  // Email → name: the roster, members' own names, else how a project lists them (an
  // author, or whoever registered it), for people not on Slack.
  async function nameOf(){
    const [people, members, cards, unassigned] = await Promise.all([lab.people(), lab.members(), lab.cards(), lab.unassigned()]);
    const by = {};
    cards.concat(unassigned).forEach((c) => [c.data.submittedBy].concat(c.data.authors || []).forEach((a) => {
      if (a && a.email && a.name) by[String(a.email).toLowerCase()] = { name: a.name };
    }));
    people.forEach((p) => { if (p.email) by[String(p.email).toLowerCase()] = { name: p.name, slackId: p.slackId || p._id }; });
    members.forEach((m) => { const e = String(m.email || m._id).toLowerCase(); by[e] = Object.assign({}, by[e], { name: m.name || (by[e] && by[e].name) }); });
    return (email) => { const x = by[String(email || '').toLowerCase()]; return (x && x.name) || 'someone not on BOLD.OS'; };
  }
  async function profileUrlOf(){
    const people = await lab.people(), by = {};
    people.forEach((p) => { if (p.email) by[String(p.email).toLowerCase()] = p.slackId || p._id; });
    return (email) => { const id = by[String(email || '').toLowerCase()]; return id ? url('person.html?id=' + encodeURIComponent(id)) : ''; };
  }
  async function allProjects(){
    const [boards, cards, unassigned, workspaces] = await Promise.all([lab.boards(), lab.cards(), lab.unassigned(), lab.workspaces()]);
    return allProjectsFromCards(
      boards.map((b) => ({ id: b._id, label: b.label, status: b.status || 'approved' })), cards, unassigned,
      workspaces.filter((w) => w.completedAt > 0).map((w) => w._id), workspaces.filter(workspaceStarted).map((w) => w._id));
  }
  function isHidden(ev, full){ return ev.hidden !== false && !full; }

  // ---------- subscribing to the Calendar (calendar.html's Subscribe) ----------
  // One private link a person: GET /calendar/<token>.ics on boldApi, for Google Calendar,
  // Apple Calendar or Outlook, which can't sign in. It holds what its owner can see on the
  // Calendar, as they can see it whenever it's fetched (events, if they can view Events;
  // project and supervision meetings, if they can view Projects), without the meetings
  // they're in: those are already in their calendar, as invitations; and the released lab
  // meetings (eventSeries) they aren't invited to, if they can view Events. It stops working
  // when they leave the BOLD Slack or make a new link.
  // calendarFeeds/{email} { token, createdAt, lastUsedAt }; server only (firestore.rules' deny-all).
  // data: { action: 'get' } → { url }: theirs, made the first time
  //       { action: 'reset' } → { url }: a new one; the old one stops working
  const feedUrl = (token) => 'https://europe-west2-bold-d7ff2.cloudfunctions.net/boldApi/calendar/' + token + '.ics';
  const calendarFeed = onCall(async (request) => {
    const email = callerEmail(request);
    await access.requireAccess(email, 'calendar', 'view');
    const action = (request.data || {}).action;
    if (action !== 'get' && action !== 'reset') throw new HttpsError('invalid-argument', 'Unknown action.');
    const ref = db.collection('calendarFeeds').doc(email), snap = await ref.get();
    if (action === 'get' && snap.exists && snap.data().token) return { url: feedUrl(snap.data().token) };
    const token = 'cal_' + crypto.randomBytes(24).toString('base64url');
    await ref.set({ token, createdAt: Date.now(), lastUsedAt: 0 });
    return { url: feedUrl(token) };
  });

  async function calendarIcs(token){
    if (!/^cal_[A-Za-z0-9_-]{32}$/.test(token)) throw httpError(404, 'No such calendar.');
    const snap = await db.collection('calendarFeeds').where('token', '==', token).limit(1).get();
    if (snap.empty) throw httpError(404, 'No such calendar: the link may have been replaced by a new one.');
    const doc = snap.docs[0], email = doc.id;
    if (!(await personByEmail(email))) throw httpError(403, 'Only people in the BOLD Slack can use BOLD.OS.');
    if (!(await access.can(email, 'calendar', 'view'))) throw httpError(403, 'The Calendar isn’t open to your group.');
    if (Date.now() - (doc.data().lastUsedAt || 0) > 3600000) { doc.ref.update({ lastUsedAt: Date.now() }).catch(() => {}); if (monitor) monitor.consumed(email, 'page:calendar.html', 'subscribed'); }
    const [seeEvents, seeMeetings, full] = await Promise.all([access.can(email, 'events', 'view'), access.can(email, 'projects', 'view'), isFullWrite(email)]);
    const mine = (list) => (list || []).some((e) => String(e || '').toLowerCase() === email);
    let events = [], meetings = [];
    if (seeEvents) {
      // A skipped group meeting is left out, as on the Calendar page.
      events = (await lab.eventsFor(email)).filter((e) => !isHidden(e, full) && e.status !== 'skipped').map((e) => ({
        id: e._id, title: e.title, start: e.startDate, end: e.endDate, time: e.startTime || '', minutes: e.durationMinutes || 0, place: e.place || '', description: plain(e.description),
        url: url(e.page || 'event.html?event=' + encodeURIComponent(e._id)) }));
      // Lab meetings (eventSeries): the released ones they aren't invited to.
      // One with an invite of its own (`ownInvite`): in the feed of whoever its group doesn't take in, as they don't have that invite.
      const myRank = groupRank(await access.groupFor(email));
      (await lab.seriesFor(email)).filter((x) => x.hidden === false && x.meeting && (x.eventId || x.pausedAt || x.ownInvite) && (x.guests || []).indexOf(email) < 0 &&
        !(x.ownInvite && x.invite && x.invite.mode === 'group' && myRank >= groupRank(x.invite.group))).forEach((x) => {
        meetings.push({ id: 'series-' + x._id, title: x.title, meeting: x.meeting, moved: x.meetingMoved, start: x.eventStart, pausedAt: x.pausedAt,
          description: plain(x.description), url: url('series.html?series=' + encodeURIComponent(x._id)) });
      });
    }
    if (seeMeetings) {
      const [workspaces, studies, name] = await Promise.all([lab.workspaces(), lab.studies(), nameOf()]);
      // Ids without anyone's address in them.
      const hid = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 20);
      workspaces.filter((w) => w.meeting && (w.eventId || w.pausedAt) && w.group !== 'completed' && !w.completedAt && !mine(w.members)).forEach((w) => {
        meetings.push({ id: 'project-' + w._id, title: (w.title || 'Untitled') + ' · project meeting', meeting: w.meeting, moved: w.meetingMoved, start: w.eventStart, pausedAt: w.pausedAt,
          description: Array.from(new Set((w.members || []).map(name))).join(', '), url: url(projectHref(w.cardId || w._id, w.boardId)) });
      });
      studies.filter((s) => s.meeting && (s.eventId || s.pausedAt) &&
        !mine([s._id].concat(s.everyone || [], (s.people || []).map((p) => p.email)))).forEach((s) => {
        meetings.push({ id: 'study-' + hid(s._id), title: (s.name || name(s._id)) + ' · ' + (s.degree === 'Master student' ? 'Master' : 'PhD') + ' supervision',
          meeting: s.meeting, moved: s.meetingMoved, start: s.eventStart, pausedAt: s.pausedAt, description: s.title || '', url: url('calendar.html') });
      });
    }
    return require('./calendar-ics').buildCalendar({ name: 'BOLD Lab', events, meetings });
  }

  // ---------- acting: through the site's own callables, as the token's owner ----------
  // The same function the page calls (same checks, same Slack messages), with the
  // caller's identity as a Slack sign-in would give it.
  const CODE_STATUS = { 'invalid-argument': 400, 'failed-precondition': 409, 'already-exists': 409, 'not-found': 404, 'permission-denied': 403, 'resource-exhausted': 429, 'unauthenticated': 401 };
  async function act(who, fn, data){
    const auth = { uid: 'api:' + who.prefix, token: { email: who.email, name: who.name, firebase: { identities: { [SIGN_IN_PROVIDER]: ['api'] }, sign_in_provider: SIGN_IN_PROVIDER } } };
    try { return (await callables()[fn].run({ auth, data, rawRequest: null })) || {}; }
    catch (err) {
      if (err && CODE_STATUS[err.code]) throw httpError(CODE_STATUS[err.code], err.message);
      throw err;
    }
  }
  // A name (or part of one) → one email from `pool` ([{ email, name }]), or a 409 listing the matches.
  function resolve(pool, name, what){
    const ws = words(name);
    if (!ws.length) throw httpError(400, 'Say who: ' + what + '.');
    const exact = pool.filter((x) => fold(x.name) === fold(name));
    const some = exact.length ? exact : pool.filter((x) => matches(x.name, ws));
    const emails = Array.from(new Set(some.map((x) => String(x.email).toLowerCase())));
    if (!emails.length) throw httpError(404, 'Nobody called “' + name + '” among ' + what + '.');
    if (emails.length > 1) throw httpError(409, 'More than one ' + what + ' matches “' + name + '”: ' + Array.from(new Set(some.map((x) => x.name))).slice(0, 10).join(', ') + '. Give the full name.');
    return emails[0];
  }
  async function cardOf(id){
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(id || ''))) throw httpError(400, 'Give a project id, from list_projects.');
    const [cards, unassigned] = await Promise.all([lab.cards(), lab.unassigned()]);
    const hit = cards.find((c) => c.id === id) || unassigned.map((u) => ({ boardId: null, id: u.id, data: u.data })).find((c) => c.id === id);
    if (!hit || isPastPaper(hit.data)) throw httpError(404, 'No project with that id.');
    return hit;
  }

  // ---------- the tools ----------
  // The tools the lab adds, from the Tools pages (agentTools), run in mcpSandbox (functions/api-tools.js).
  const added = require('./api-tools')({ db, httpError, builtins: () => TOOLS, idTokenFor: (e) => actions.idTokenFor(e), fetchImpl: deps.fetchImpl, sandboxUrl: deps.sandboxUrl, SITE_URL });
  const actions = require('./api-actions')({ db, admin, logger, httpError, act, resolve, cardOf, lab, words, fold, matches, url, isFullWrite, seesEvent: access.seesIt, SITE_URL, fetchImpl: deps.fetchImpl, checkTool: (n, d) => added.check(n, d) });
  const SCOPES = ['boldiquette', 'guides', 'skills', 'events', 'rota', 'projects', 'problems', 'benchmarks', 'gpu-servers', 'people', 'partnerships', 'board', 'conversations', 'comments'].concat(OWN_LISTS.map((d) => d.key));
  const TOOLS = [
    {
      name: 'search',
      description: 'Search BOLD.OS as its site search does: the BOLDiquette (the lab handbook), how-to guides, skills, events with their sessions and talks, projects, people, papers on the Internal Review Board, the open conversations, and comments. Every word must match, as a whole word or a word’s start (abbreviations such as RL and LLM included), unless nothing does; the whole phrase ranks before its words scattered, and title matches first.',
      inputSchema: { type: 'object', properties: {
        query: { type: 'string', description: 'Words to look for.' },
        scope: { type: 'string', enum: SCOPES, description: 'Only this section (default: everywhere).' },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'At most this many results (default 25).' },
      }, required: ['query'] },
      run: search,
    },
    {
      name: 'list_projects',
      description: 'The lab’s research projects, as on the Projects page, each a northstar, a moonshot or a stepping stone (level: project) with what it’s part of (part_of: their ids): proposed (waiting for a PI or admin to approve them), approved (planned: not started yet), ongoing (being worked on), in submission (on a venue’s board) and completed, most recently updated first. Filter by group, keyword, words, or only yours.',
      inputSchema: { type: 'object', properties: {
        group: { type: 'string', enum: ['proposed', 'planned', 'ongoing', 'submission', 'completed'] },
        level: { type: 'string', enum: ['northstar', 'moonshot', 'project'], description: 'Only northstars, moonshots or stepping stones (project).' },
        keyword: { type: 'string', description: 'A project keyword, e.g. "reinforcement learning".' },
        query: { type: 'string', description: 'Words in the title, abstract, keywords or people.' },
        mine: { type: 'boolean', description: 'Only projects you are a member of.' },
      } },
      run: listProjects,
    },
    {
      name: 'get_project',
      description: 'One project in full: one_liner (what you’d say of it, should it be in the news), abstract (a stepping stone’s pitch, its parts joined; pitch: the parts), authors, members and their project roles and weekly hours, keywords, stage, venues, its Slack channel, weekly meeting, slides, notes, paper links and presentations. Takes the id from list_projects or search.',
      inputSchema: { type: 'object', properties: {
        id: { type: 'string', description: 'The project id (its card id).' },
      }, required: ['id'] },
      run: getProject,
    },
    {
      name: 'find_people',
      description: 'People in BOLD (Who is BOLD): name, group, role, institution, interests and their profile page. Filter by words or group. Emails are left out.',
      inputSchema: { type: 'object', properties: {
        query: { type: 'string', description: 'Words in their name, role, institution, interests or where they are based.' },
        group: { type: 'string', enum: Object.keys(GROUP_LABEL), description: 'exec (PIs), staff, internal, associate, or pan (PAN-BOLD).' },
      } },
      run: findPeople,
    },
    {
      name: 'get_person',
      description: 'One person in full: their details, their studies (for PhD and Master students) and the projects they are a member of. Takes a name (or part of one) or their Slack id.',
      inputSchema: { type: 'object', properties: {
        name: { type: 'string', description: 'Their name, or part of it.' },
        slack_id: { type: 'string', description: 'Their Slack user id (U…).' },
      } },
      run: getPerson,
    },
    {
      name: 'calendar',
      description: 'What is on, as on the Calendar: the lab’s events between two dates (with their schedule of sessions), and the recurring project, supervision and lab meetings.',
      inputSchema: { type: 'object', properties: {
        from: { type: 'string', description: 'YYYY-MM-DD (default: today).' },
        to: { type: 'string', description: 'YYYY-MM-DD (default: 60 days after from).' },
        kind: { type: 'string', enum: ['all', 'events', 'meetings'], description: 'Default: all.' },
      } },
      run: calendar,
    },
    {
      name: 'my_items',
      description: 'Your own things on BOLD.OS, with their ids: the projects you are on, your studies, recommendation letters you asked for, write or write a first draft of, introductions (asked, asked of you, your offers), requests to join supervision meetings, and an open request to change group.',
      inputSchema: { type: 'object', properties: {} },
      run: myItems,
    },
    {
      name: 'list_introduction_offers',
      description: 'Offers of introductions (Service desk → Introductions): people in BOLD who can introduce you to someone at a company or institution. Each has an id for ask_for_introduction.',
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Words in the organisation, area or who offers.' } } },
      run: listOffers,
    },
    {
      name: 'list_gpu_servers',
      description: 'Live status, available GPU capacity, per-GPU utilization, and active jobs across the lab’s GPU servers (GPU servers page): filter by status, cluster, tier, or search query.',
      inputSchema: { type: 'object', properties: {
        status: { type: 'string', enum: ['all', 'issues', 'available', 'overloaded', 'offline'], description: 'Filter by status view.' },
        cluster: { type: 'string', description: 'Filter by cluster ID (e.g. a cluster slug from Clusters).' },
        tier: { type: 'string', description: 'Filter by server tier (e.g. works, a40, a100, l40s).' },
        query: { type: 'string', description: 'Words in the server name, GPU model, location, tier, user, or container.' },
        include_gpus: { type: 'boolean', description: 'Include per-GPU status and active jobs (default: true).' },
      } },
      run: listGpuServers,
    },
    {
      name: 'find_free_gpus',
      description: 'Find candidate free GPUs across online lab GPU servers (passive discovery; does not reserve GPUs). Prefers smaller adequate GPUs/tiers first and returns exact GPU indices, SSH hostnames, and shared /home sync groups.',
      inputSchema: { type: 'object', properties: {
        cluster: { type: 'string', description: 'Limit to a cluster ID.' },
        tier: { type: 'string', description: 'Limit to a server tier (e.g. works, a40, a100, l40s).' },
        server_id: { type: 'string', description: 'Limit to a single server ID or hostname.' },
        need: { type: 'integer', description: 'Number of free GPUs needed on the same node (default: 1).' },
        min_vram_gb: { type: 'number', description: 'Minimum total VRAM per GPU in GB.' },
        gpu_indices: { type: 'string', description: 'Comma-separated GPU indices to consider (e.g. "0,1").' },
        limit: { type: 'integer', description: 'Maximum candidate nodes to return (default: 5).' },
        exhaustive: { type: 'boolean', description: 'Return all free GPUs on each matching node instead of slicing to `need`.' },
        query: { type: 'string', description: 'Words matching the server name, GPU model, or notes.' },
      } },
      run: findFreeGpus,
    },
    {
      name: 'list_partnerships',
      description: 'The lab’s partnerships (Partnerships page): active, in discussion, and inactive partnerships, with what each contributes and who leads it.',
      inputSchema: { type: 'object', properties: {
        status: { type: 'string', enum: ['active', 'discussion', 'inactive'], description: 'Filter by traffic-light status.' },
        query: { type: 'string', description: 'Words in the partner name, contribution, lead, or notes.' },
      } },
      run: listPartnerships,
    },
    { name: 'list_conversation_topics', description: 'Topics available when posting in Conversations, with their id, name and icon.',
      inputSchema: { type: 'object', properties: {} }, run: async () => {
        const snap = await db.collection('conversationTopics').orderBy('name').get();
        return snap.docs.map(require('./conversation-topics').fromDoc);
      } },
    // Acting, and what it needs to read: functions/api-actions.js.
    ...actions.READ,
    ...actions.WRITE,
    { name: 'list_tools', description: 'BOLD.OS’s own tools and the ones the lab has added (Tools pages), with how to propose a new tool or a change to one. with_code: true includes the added tools’ code.',
      inputSchema: { type: 'object', properties: { with_code: { type: 'boolean' } } }, run: (who, a) => added.listTools(who, a) },
  ];
  // Who can see what (functions/access.js): each reading tool reads one page, and answers
  // only if its person may view that page. Acting goes through the rules and callables,
  // which check it themselves.
  const TOOL_PAGE = { pan_projects: 'projects', list_conversation_topics: 'conversations', list_benchmarks: 'problem-bank', register_benchmark: 'problem-bank', create_open_problem: 'problem-bank', edit_problem: 'problem-bank', search: 'search', list_group_rota: 'events', list_projects: 'projects', get_project: 'projects', find_people: 'people', get_person: 'people',
    calendar: 'calendar', my_items: 'profile', list_introduction_offers: 'service-desk', list_gpu_servers: 'gpu-servers', find_free_gpus: 'gpu-servers', list_partnerships: 'partnerships', list_tools: 'tools', list_skills: 'skills', get_skill: 'skills' };
  const pageOfTool = (name, args) => { const p = String((args || {}).page || '').trim().toLowerCase();
    return name === 'read_page' ? (p === 'boldiquette' ? 'boldiquette' : require('./access').guideArea(p)) : TOOL_PAGE[name]; };
  async function mayView(who, page, permission = 'view'){
    if (!page || await access.can(who.email, page, permission)) return;
    const level = await access.levelOf(page, 'view');
    throw httpError(403, 'That page is for ' + (require('./access').LEVEL_NAMES[level] || level) + ' and above (BOLDiquette › Who can see what).');
  }
  const toolsFor = (who) => TOOLS.filter((t) => !t.write || who.write);
  // A tool by name: BOLD.OS's own, else one the lab's agents added (run in mcpSandbox).
  async function toolNamed(who, name){
    const t = TOOLS.find((x) => x.name === name);
    if (t) return Object.assign({}, t, { run: async (w, args) => {
      // A project proposal's choices of problems and releases are open to Projects too (benchmarkRegistry holds the same).
      const proposalChoices = t.name === 'list_benchmarks' && ['problem_choices','releases'].includes(args?.view);
      if (!(proposalChoices && await access.can(w.email, 'projects', 'list'))) await mayView(w, pageOfTool(t.name, args));
      return t.run(w, args);
    } });
    const one = (await added.toolList(Object.assign({}, who, { write: true }))).find((x) => x.name === name);
    if (!one) return null;
    // The lab's added tools come from the Tools page.
    return Object.assign({}, one, { run: async (w, args) => { await mayView(w, 'tools'); return added.runTool(w, name, args || {}); } });
  }
  async function runBuiltin(who, name, args){
    const t = TOOLS.find((x) => x.name === name);
    if (!t || t.write || t.setup) throw httpError(404, 'No reading tool ' + name + '.');
    return t.run(who, args || {});
  }

  async function listOffers(who, a){
    const [offers, asked] = await Promise.all([
      db.collection('introOffers').get().then((s) => s.docs.map((d) => Object.assign({ id: d.id }, d.data()))),
      db.collection('introRequests').where('requesterEmail', '==', who.email).get().then((s) => s.docs.map((d) => Object.assign({ id: d.id }, d.data()))),
    ]);
    const ws = words(a.query);
    const rows = offers.filter((o) => !ws.length || matches([o.org, o.area, o.by && o.by.name].join(' '), ws))
      .sort((x, y) => fold(x.org).localeCompare(fold(y.org)))
      .map((o) => {
        const mine = asked.find((q) => q.offerId === o.id && (q.status === 'asked' || q.status === 'accepted'));
        return { id: o.id, organisation: o.org, area: o.area || '', offered_by: o.by && o.by.name || '', yours: String(o.by && o.by.email || '').toLowerCase() === who.email,
          you_asked: mine ? { id: mine.id, status: mine.status } : null, url: url('introductions.html') };
      });
    return { total: rows.length, offers: rows };
  }

  // The page's own model (functions/gpu-model.js, shared with gpu-servers.html): the same status,
  // reasons, filters and order the person sees there.
  async function listGpuServers(who, a){
    const M = require('./gpu-model');
    const now = Date.now();
    const snap = await db.collection('gpuServers').get();
    const evaluated = snap.docs.map((d) => M.evaluateServer(Object.assign({}, d.data(), { id: d.id }), now));
    const tab = String(a.status || 'all').trim().toLowerCase();
    const includeGpus = a.include_gpus !== false && String(a.include_gpus || '').toLowerCase() !== 'false';
    const r1 = (n) => Math.round(n * 10) / 10;
    const filtered = M.filterServers(evaluated, {
      tab,
      cluster: a.cluster || '',
      tier: a.tier || '',
      query: a.query || '',
    });
    const rows = filtered.map((e) => {
      const row = {
        id: e.id,
        name: e.name,
        hostname: e.hostname || '',
        cluster: e.cluster || '',
        tier: e.tier || '',
        shared_home_group: e.sharedHomeGroup || '',
        location: e.server.location || '',
        gpu_model: e.gpuModel,
        status: e.status,
        label: e.label,
        reasons: e.reasons,
        online: e.online,
        is_issue: e.isIssue,
        gpus_total: e.gpusTotal,
        gpus_free: e.gpusFree,
        vram_free_gb: r1(e.vramFreeGb),
        vram_total_gb: r1(e.vramTotalGb),
        vram_used_pct: e.online ? e.vramPct : 0,
        avg_util_pct: e.online ? e.avgUtilPct : 0,
        max_temp_c: e.online ? e.maxTempC : 0,
        reported_at: e.reportedAt || null,
        notes: e.server.notes || '',
        url: url('gpu-server.html?id=' + encodeURIComponent(e.id)),
      };
      if (includeGpus && e.online) {
        row.gpus = (e.gpus || []).map((g) => {
          const item = {
            index: g.index,
            name: g.name || e.gpuModel,
            free: M.isGpuFree(g),
            util_pct: Math.round(Number(g.utilPct || 0)),
            mem_used_mb: Math.round(Number(g.memUsedMb || 0)),
            mem_total_mb: Math.round(Number(g.memTotalMb || 0)),
            temp_c: Math.round(Number(g.tempC || 0)),
            processes: M.gpuProcessCount(g),
          };
          const jobs = M.gpuJobs(g);
          if (jobs.length) {
            item.jobs = jobs.map((j) => ({
              user: j.user || '',
              container: j.container || '',
              uptime: M.stripAgo(j.uptime || ''),
              mem_mb: Math.round(Number(j.memMb || 0)),
            }));
          }
          return item;
        });
      }
      return row;
    });
    const jobs = M.aggregateJobs(filtered).map((j) => ({
      server_id: j.serverId,
      server_name: j.serverName,
      hostname: j.hostname,
      tier: j.tier,
      container: j.container,
      is_bare: j.isBare,
      user: j.user,
      gpus: j.gpuIndices,
      gpus_label: j.gpusLabel,
      total_mem_mb: j.totalMemMb,
      uptime: j.uptime,
    }));
    return { total: rows.length, active_jobs: jobs, servers: rows };
  }

  async function findFreeGpus(who, a){
    const M = require('./gpu-model');
    const now = Date.now();
    const snap = await db.collection('gpuServers').get();
    const evaluated = snap.docs.map((d) => M.evaluateServer(Object.assign({}, d.data(), { id: d.id }), now));
    const rawIndices = a.gpu_indices;
    const gpuIndices = Array.isArray(rawIndices)
      ? rawIndices.map(Number).filter((n) => Number.isInteger(n) && n >= 0)
      : (rawIndices ? String(rawIndices).split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n >= 0) : null);
    const out = M.findFreeGpus(evaluated, {
      cluster: a.cluster || '',
      tier: a.tier || '',
      serverId: a.server_id || '',
      need: a.need ? Number(a.need) : 1,
      minVramGb: a.min_vram_gb !== undefined && a.min_vram_gb !== '' ? Number(a.min_vram_gb) : null,
      gpuIndices: gpuIndices && gpuIndices.length ? gpuIndices : null,
      limit: a.limit ? Number(a.limit) : 5,
      exhaustive: a.exhaustive === true || String(a.exhaustive || '').toLowerCase() === 'true',
      query: a.query || '',
    });
    return {
      satisfied: out.satisfied,
      scoped_servers: out.scopedServers,
      total_matching: out.totalMatching,
      candidates: out.candidates.map((c) => ({
        server_id: c.serverId,
        name: c.name,
        hostname: c.hostname,
        cluster: c.cluster,
        tier: c.tier,
        shared_home_group: c.sharedHomeGroup,
        gpu_model: c.gpuModel,
        free_gpus_total: c.freeGpusTotal,
        device_arg: c.deviceArg,
        gpus: c.gpus.map((g) => ({
          index: g.index,
          name: g.name,
          util_pct: g.utilPct,
          mem_used_mb: g.memUsedMb,
          mem_total_mb: g.memTotalMb,
          temp_c: g.tempC,
        })),
        url: url('gpu-server.html?id=' + encodeURIComponent(c.serverId)),
      })),
      sync_targets: out.syncTargets,
    };
  }

  // The page's own model (functions/partnerships-model.js, shared with partnerships.html and project.html).
  const partnershipsOf = async () => (await db.collection('partnerships').get()).docs.map((d) => Object.assign({}, d.data(), { id: d.id }));
  async function listPartnerships(who, a){
    const M = require('./partnerships-model');
    const rows = M.filterPartnerships(await partnershipsOf(), { tab: M.STATUS_META[a.status] ? a.status : 'all', query: a.query || '' })
      .map((p) => ({ id: p.id, name: p.name || '', status: M.normalizeStatus(p.status), contribution_type: p.contributionType || '',
        contribution: p.contribution || '', owner: p.owner || '', contact: p.contact || '', since: p.since || '', link: p.url || '', notes: p.notes || '',
        ack: p.ack || null, url: url('partnerships.html#' + encodeURIComponent(p.id)) }));
    return { total: rows.length, partnerships: rows };
  }
  // A project's acknowledgments, as its page writes them (project.html). { unavailable } when its person may not
  // see the Partnerships page, or they couldn't be read: never an empty text that looks like an answer.
  async function acknowledgmentsOf(who, card, name){
    if (!await access.can(who.email, 'partnerships', 'view')) return { unavailable: 'You can’t see the Partnerships page.' };
    try {
      const authors = (card.authors && card.authors.length ? card.authors : card.submittedBy ? [card.submittedBy] : [])
        .map((x) => ({ email: x.email || '', name: x.name || name(x.email) }));
      const [partnerships, people] = await Promise.all([partnershipsOf(), lab.members()]);
      const membersByEmail = {};
      people.forEach((m) => { membersByEmail[String(m.email || m._id || '').toLowerCase()] = m; });
      const c = require('./partnerships-model').compileProjectAcks({ authors, membersByEmail, projectSources: card.fundingSources || [], partnerships });
      return { text: c.text, latex: c.latex, bibtex: c.bibtex, project_sources: c.projectSources, authors_without_funding: c.authorsWithoutFunding };
    } catch (e){
      logger.error('acknowledgments failed', e);
      return { unavailable: 'The funding sources couldn’t be read: try again.' };
    }
  }

  async function search(who, a){
    const ws = words(a.query);
    if (!ws.length) throw httpError(400, 'Give a query.');
    const scope = SCOPES.indexOf(a.scope) !== -1 ? a.scope : '';
    const limit = Math.min(Math.max(Number(a.limit) || 25, 1), 100);
    const full = await isFullWrite(who.email);
    const items = [];
    const item = (s, title, where, text, href) => items.push({ scope: s, title: plain(title) || 'Untitled', where, text: plain(text), url: url(href) });
    const want = (s) => !scope || scope === s;
    const parts = (list, s, page, prefix, where) => list.forEach((x) => {
      const href = page(x._id), name = x.title || x._id;
      item(s, name, where, x.description, href);
      (x.parts || []).forEach((p) => item(s, p.title, name + (p.section ? ' › ' + p.section : ''), p.body, href + '#' + prefix + p.id));
    });
    const jobs = [];
    if (want('boldiquette')) jobs.push(lab.handbook().then((l) => parts(l, 'boldiquette', (id) => id === 'boldiquette' ? 'boldiquette.html' : 'index.html', '', 'BOLDiquette')));
    // Get started has its own page in Who can see what (access.js GUIDE_AREAS), on the Service desk: labelled so, and only for who can see it.
    if (want('guides')) jobs.push(lab.guides().then(async (l) => {
      for (const g of l) {
        const area = require('./access').guideArea(g._id);
        if (area === 'guides' || await access.can(who.email, area, 'view')) parts([g], 'guides', guideHref, 'p-', area === 'guides' ? 'How to' : 'Service desk');
      }
    }));
    // The lists with the shared pages (functions/collections.js), each a scope.
    OWN_LISTS.forEach((d) => { if (want(d.key)) jobs.push((async () => {
      if (!(await access.can(who.email, d.area, 'view'))) return;
      docs(await db.collection(d.stores[0].store).get()).forEach((x) => item(d.key, x.title || x._id, d.title, d.search.filter((k) => k !== 'title').map((k) => x[k]).filter(Boolean).join(' '), d.stores[0].open + encodeURIComponent(x._id)));
    })()); });
    if (want('skills')) jobs.push(lab.skills().then((l) => l.forEach((x) => item('skills', x.title || x.name || x._id, 'Skill', [x.name, x.description, x.body].join(' '), 'skill.html?skill=' + encodeURIComponent(x._id)))));
    if (want('events')) jobs.push(Promise.all([lab.eventsFor(who.email), lab.sessions(), lab.talks()]).then(([evs, ss, ts]) => {
      const talk = (x) => [x.abstract, x.speaker, x.affiliation, x.description, x.summary].filter(Boolean).join(' ');
      evs.filter((x) => x.page !== 'group-meetings.html' && !isHidden(x, full)).forEach((x) => item('events', x.title, 'Event' + (x.place ? ' · ' + x.place : ''), [x.description, x.place].join(' '), x.page || 'event.html?event=' + encodeURIComponent(x._id)));
      ss.forEach((x) => item('events', x.title, 'Session', talk(x), 'session.html?session=' + encodeURIComponent(x._id)));
      ts.forEach((x) => item('events', x.title, 'Talk' + (x.speaker ? ' · ' + x.speaker : ''), talk(x), 'talk.html?talk=' + encodeURIComponent(x._id)));
    }));
    if (want('rota') && await access.can(who.email, 'events', 'view')) jobs.push(Promise.all([lab.series(), lab.rotaSeasons(), lab.rotaMeetings(), lab.rotaSlots(), lab.people()]).then(async ([seriesList, seasons, meetings, slots, people]) => {
      const series = seriesList.find((s) => s.page === 'group-meetings.html');
      if (!series) return;
      const manager = full || (series.organisers || []).includes(who.email);
      if (!manager && (series.hidden || !(await access.seesIt(who.email, series)))) return;
      const published = new Set(seasons.filter((s) => s.publicationState === 'published').map((s) => s._id));
      const visible = [];
      // Seeing the series is seeing its meetings.
      for (const m of meetings) if (published.has(m.seasonId)) visible.push(m);
      const dates = new Set(visible.map((m) => m.date));
      const names = Object.fromEntries(people.map((p) => [p.slackId || p._id, p.name || '']));
      item('rota', series.title || 'Group meetings', 'Rota', seasons.filter((s) => published.has(s._id)).map((s) => s.label).join(' '), 'group-meetings.html');
      slots.filter((s) => dates.has(s.meetingId)).forEach((s) => {
        const person = names[s.presenterSlackId] || s.legacyName || 'Open slot';
        item('rota', s.topic || person, 'Group meeting · ' + (s.date || s.meetingId) + ' · Slot ' + s.slotNumber,
          [person, s.topic, s.format].join(' '), 'group-meetings.html?date=' + encodeURIComponent(s.date || s.meetingId) + '&slot=' + encodeURIComponent(s.slotNumber));
      });
    }));
    if (want('projects')) jobs.push(allProjects().then((g) => [].concat(g.proposed || [], g.ongoing, g.submission, g.planned, g.completed).forEach((p) =>
      item('projects', p.title, 'Project' + (p.owner ? ' · ' + p.owner : ''), [p.abstract, (p.keywords || []).join(' '), p.owner, (p.authors || []).map((x) => x.name).filter((n) => n !== p.owner).join(' ')].join(' '), projectHref(p.projectId || p.cardId, p.boardId)))));
    // The Problem Bank: problems not archived, and their evaluator releases.
    if ((want('problems') || want('benchmarks')) && await access.can(who.email, 'problem-bank', 'view')) jobs.push(Promise.all([db.collection('problemBank').get(), db.collection('benchmarks').get()]).then(([problems, releases]) => {
      const live = new Set(problems.docs.filter((d) => !d.data().archived).map((d) => d.id));
      if (want('problems')) problems.docs.filter((d) => live.has(d.id)).forEach((d) => { const x = d.data();
        item('problems', x.title, 'Problem Bank', [x.objective, x.significance, x.existing_solutions, x.task_kind, x.notes].filter(Boolean).join(' '), 'problem.html?problem=' + encodeURIComponent(d.id)); });
      if (want('benchmarks')) releases.docs.filter((d) => live.has(d.data().problem_id)).forEach((d) => { const x = d.data();
        item('benchmarks', x.title, 'Evaluator version ' + x.evaluator.version, [x.task_kind, x.evaluator.commit, (x.research || {}).expected_basis].filter(Boolean).join(' '), 'problem.html?problem=' + encodeURIComponent(x.problem_id)); });
    }));
    if (want('people')) jobs.push(Promise.all([lab.members(), profileUrlOf()]).then(([ms, profile]) => ms.forEach((x) => {
      const p = profile(x.email || x._id);
      item('people', x.name || 'A member', [x.role, x.institution].filter(Boolean).join(' · ') || 'Member', [x.interests, x.basedIn, x.pronouns].join(' '), p ? p.slice(SITE_URL.length) : 'people.html');
    })));
    if (want('gpu-servers') && await access.can(who.email, 'gpu-servers', 'view')) jobs.push(db.collection('gpuServers').get().then((s) => {
      s.docs.forEach((d) => {
        const x = d.data();
        item('gpu-servers', x.name || d.id, ['GPU server', x.gpuModel ? x.gpuModel + ' × ' + (x.expectedGpus || '?') : '', x.location].filter(Boolean).join(' · '),
          [d.id, x.hostname, x.location, x.gpuModel, x.notes].filter(Boolean).join(' '), 'gpu-server.html?id=' + encodeURIComponent(d.id));
      });
    }));
    if (want('partnerships') && await access.can(who.email, 'partnerships', 'view')) jobs.push(partnershipsOf().then((list) => {
      const M = require('./partnerships-model');
      list.forEach((x) => item('partnerships', x.name || x.id, ['Partnership', M.statusInfo(x.status).label, M.contributionTypeLabel(x.contributionType)].filter(Boolean).join(' · '),
        [x.contribution, x.owner, x.contact, x.notes].filter(Boolean).join(' '), 'partnerships.html#' + encodeURIComponent(x.id)));
    }));
    const approved = async () => {
      const boards = {};
      (await lab.boards()).forEach((b) => { if ((b.status || 'approved') === 'approved') boards[b._id] = b.label || b._id; });
      return (await lab.cards()).filter((c) => boards[c.boardId]).map((c) => Object.assign({ boardLabel: boards[c.boardId] }, c));
    };
    const cardHref = (c) => 'audit-board.html#board=' + encodeURIComponent(c.boardId) + '&card=' + encodeURIComponent(c.id);
    if (want('board')) jobs.push(approved().then((cs) => cs.forEach((c) => item('board', c.data.title, c.boardLabel, c.data.abstractText || c.data.abstract, cardHref(c)))));
    // The open conversations (Conversations), each thread as one result: its post and its replies.
    if (want('conversations') && await access.can(who.email, 'conversations', 'view')) jobs.push(db.collection('conversations').where('private', '==', false).get().then((x) => Promise.all(x.docs.map((d) => {
      const c = d.data();
      return d.ref.collection('messages').get().then((m) => m.docs.map((y) => y.data().body), () => []).then((replies) =>
        item('conversations', c.title, [c.name, c.projectTitle].filter(Boolean).join(' · ') || 'Conversations', [c.body].concat(replies).join(' '), 'conversations.html#post=' + encodeURIComponent(d.id)));
    }))));
    if (want('comments')) jobs.push(Promise.all([lab.comments(), approved(), lab.guides(), lab.handbook()]).then(([cs, cards, gs, hs]) => {
      const titles = {};
      gs.concat(hs).forEach((d) => { titles[d._path] = d.title || d._id; });
      cs.forEach((c) => {
        const seg = c._path.split('/'); // guides/{slug}/comments/{id}
        if (seg.length !== 4 || (seg[0] !== 'guides' && seg[0] !== 'handbook')) return;
        const page = seg[0] === 'guides' ? guideHref(seg[1]) : seg[1] === 'boldiquette' ? 'boldiquette.html' : 'index.html';
        item('comments', titles[seg[0] + '/' + seg[1]] || seg[1], 'Comment by ' + (c.by ? c.by.name || 'someone' : 'someone') + (c.resolved ? ' · resolved' : ''), [c.text, c.quote].join(' '), page + '#c=' + encodeURIComponent(c._id));
      });
      cards.forEach((cd) => {
        const threads = [].concat.apply(cd.data.discussion || [], (cd.data.checklist || []).map((it) => it.comments || []));
        [].concat.apply([], threads.map((m) => [m].concat((m && m.replies) || []))).filter((m) => m && m.id).forEach((m) =>
          item('comments', cd.data.title, 'Comment by ' + (m.author || 'someone') + ' · ' + cd.boardLabel, m.body, cardHref(cd) + '&msg=' + encodeURIComponent(m.id)));
      });
    }));
    await Promise.all(jobs);
    // As the site's search page ranks them (search-rank.js).
    const query = rank.prepare(a.query);
    let scored = rank.rank(items, query);
    if (scored.some((h) => !h.partial)) scored = scored.filter((h) => !h.partial);
    const snippet = (text) => rank.snippet(text, query, 280);
    const partial = !!(scored[0] && scored[0].partial);
    return Object.assign({ total: scored.length }, partial ? { note: 'Nothing has every word; these have most of them.' } : {},
      { results: scored.slice(0, limit).map((h) => ({ scope: h.item.scope, title: h.item.title, where: h.item.where, snippet: snippet(h.item.text), url: h.item.url })) });
  }

  function projectRow(p, group, name){
    return {
      id: p.projectId || p.cardId, board: p.boardId || null, title: p.title, group,
      venue: p.boardLabel || null, owner: p.owner || '',
      authors: (p.authors || []).map((x) => x.name || name(x.email)), keywords: p.keywords || [],
      slack_channel: p.slackChannel || '', url: url(projectHref(p.projectId || p.cardId, p.boardId)),
      // Its level and what it's part of (#248): northstar, moonshot or project (a stepping stone).
      level: p.level || 'project', part_of: p.parents || [], problems: p.problems || [],
    };
  }
  async function listProjects(who, a){
    const [g, name, workspaces] = await Promise.all([allProjects(), nameOf(), lab.workspaces()]);
    const members = {};
    workspaces.forEach((w) => { members[w._id] = w.members || []; });
    const ws = words(a.query), kw = fold(a.keyword);
    let rows = [];
    ['proposed', 'ongoing', 'submission', 'planned', 'completed'].forEach((group) => {
      if (a.group && a.group !== group) return;
      (g[group] || []).forEach((p) => {
        const id = p.pid || p.projectId || p.cardId;
        if (kw && !(p.keywords || []).some((k) => fold(k) === kw)) return;
        if (a.level && (p.level || 'project') !== a.level) return;
        if (ws.length && !matches([p.title, p.abstract, (p.keywords || []).join(' '), p.owner, (p.authors || []).map((x) => x.name).filter((n) => n !== p.owner).join(' ')].join(' '), ws)) return;
        const team = (members[id] || []).map((e) => String(e).toLowerCase());
        if (a.mine && team.indexOf(who.email) === -1 && !(p.authors || []).some((x) => String(x.email).toLowerCase() === who.email)) return;
        rows.push(Object.assign(projectRow(p, group, name), { id, members: team.map(name) }));
      });
    });
    return { total: rows.length, projects: rows };
  }

  async function getProject(who, a){
    const id = String(a.id || '');
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw httpError(400, 'Give a project id, from list_projects.');
    const [cards, unassigned, boards, workspaces, name, profile] = await Promise.all([lab.cards(), lab.unassigned(), lab.boards(), lab.workspaces(), nameOf(), profileUrlOf()]);
    const labels = {};
    boards.forEach((b) => { if ((b.status || 'approved') !== 'pending') labels[b._id] = b.label || b._id; });
    // Its cards: the one asked for, and every card of the same project.
    const all = cards.filter((c) => labels[c.boardId]).concat(unassigned.map((u) => ({ boardId: null, id: u.id, data: u.data })));
    const hit = all.find((c) => c.id === id);
    if (!hit || isPastPaper(hit.data)) throw httpError(404, 'No project with that id.');
    const pid = hit.data.projectId || hit.id;
    const mine = all.filter((c) => (c.data.projectId || c.id) === pid).sort((x, y) => (x.data.createdAt || 0) - (y.data.createdAt || 0));
    const card = mine[mine.length - 1].data, w = workspaces.find((x) => x._id === pid) || {};
    const commitments = new Map((await db.collection('projectWorkspaces').doc(pid).collection('commitments').get()).docs.map(d => [d.id, d.data()]));
    const members = w.members || [...new Set([card.submittedBy?.email, ...(card.authorEmails || [])].filter(Boolean).map(e => e.toLowerCase()))];
    const presentations = (await db.collection('projectWorkspaces').doc(pid).collection('presentations').get()).docs.map((d) => d.data())
      .map((t) => ({ title: t.title, type: t.type, date: t.date || '', presenter: t.presenter && (t.presenter.name || name(t.presenter.email)), slides: t.slidesUrl || '', recording: t.recordingUrl || '' }));
    // Its work board's own cards (the Board tab); its issues, pull requests and proposals come with the work tool's list.
    const COLUMN = { todo: 'To do', doing: 'In progress', review: 'Waiting for review', done: 'Done' };
    const work = w.work && w.work.on ? {
      repositories: (w.work.repos && w.work.repos.length ? w.work.repos : w.repoName ? [w.repoName] : []).map((r) => 'bold-lab-ai/' + r),
      shows_site_proposals: !!w.work.content,
      cards: (await db.collection('projectWorkspaces').doc(pid).collection('work').get()).docs.map((d) => {
        const c = d.data();
        return { card_id: d.id, title: c.title, description: c.notes || '', images: (c.images || []).map((i) => i.url), column: COLUMN[c.column] || c.column, assigned_to: (c.assignees || []).map((x) => x.name || name(x.email)),
          links: (c.links || []).map((l) => l.url), made_by: c.by && (c.by.name || name(c.by.email)) };
      }),
    } : null;
    const acknowledgments = await acknowledgmentsOf(who, card, name);
    return {
      id: pid, title: card.title || 'Untitled', url: url(projectHref(mine[mine.length - 1].id, mine[mine.length - 1].boardId)),
      group: projectGroupForCards(mine, !!w.completedAt, workspaceStarted(w)),
      stage: card.status || '', outcome: card.outcome || '',
      venues: mine.map((c) => ({ venue: c.boardId ? labels[c.boardId] : 'No venue yet', stage: c.data.status || '', outcome: c.data.outcome || '' })),
      one_liner: card.oneLiner || '', abstract: card.abstractText || '', pitch: pitchModel.has(card.pitch) ? pitchModel.normalize(card.pitch) : null, keywords: card.keywords || [],
      project_kind: card.projectKind || 'normal',
      level: card.level || 'project', part_of: card.parents || [], problems: card.problems || [], connection: card.connection || '',
      parts: all.filter((c) => (c.data.parents || []).indexOf(pid) >= 0).map((c) => ({ id: c.data.projectId || c.id, title: c.data.title || 'Untitled', level: c.data.level || 'project' }))
        .filter((x, i, arr) => arr.findIndex((y) => y.id === x.id) === i),
      registered_by: card.submittedBy ? card.submittedBy.name || name(card.submittedBy.email) : '',
      authors: (card.authors || []).map((x) => ({ name: x.name || name(x.email), profile: profile(x.email) })),
      members: members.map(e => ({name: name(e), profile: profile(e), commitment: commitments.get(e.toLowerCase()) || null})),
      slack_channel: card.slackChannel || '',
      meeting: w.meeting ? meetingText(w.meeting) + (w.pausedAt ? ' (paused)' : '') : '', meet_url: w.meetUrl || '',
      slides: w.ownDeckUrl || w.deckUrl || '', notes: w.ownNotesUrl || w.notesUrl || '', whiteboard: w.ownWhiteboardUrl || w.whiteboardUrl || '', repository: w.repoUrl || '',
      links: { overleaf: card.overleafLink || '', arxiv: card.arxivLink || '', pitch: card.pitchLink || '', submission: card.submissionLink || '', camera_ready: card.cameraReadyLink || '' },
      acknowledgments,
      presentations, work,
    };
  }

  function personRow(m, profile){
    const g = groupOf(m);
    return {
      name: m.name || '', group: GROUP_LABEL[g] || g, role: m.role || '', institution: m.institution || '',
      interests: m.interests || '', pillars: m.pillars || [], based_in: m.basedIn || '', pronouns: m.pronouns || '',
      links: m.links || '', booking: m.bookingUrl || '', profile: profile(m.email || m._id),
    };
  }
  async function findPeople(who, a){
    const [ms, profile] = await Promise.all([lab.members(), profileUrlOf()]);
    const ws = words(a.query);
    const rows = ms.filter((m) => (!a.group || groupOf(m) === a.group) &&
      (!ws.length || matches([m.name, m.role, m.institution, m.interests, m.basedIn, (m.pillars || []).join(' ')].join(' '), ws)))
      .map((m) => personRow(m, profile)).sort((x, y) => x.name.localeCompare(y.name));
    return { total: rows.length, people: rows };
  }
  async function getPerson(who, a){
    const [people, ms, profile, name, workspaces, studies] = await Promise.all([lab.people(), lab.members(), profileUrlOf(), nameOf(), lab.workspaces(), lab.studies()]);
    let email = a._email || '';
    if (email) { /* my_items: the caller */ }
    else if (a.slack_id) { const p = people.find((x) => (x.slackId || x._id) === a.slack_id); email = p ? String(p.email).toLowerCase() : ''; }
    else if (a.name) {
      const ws = words(a.name), named = ms.map((m) => ({ e: String(m.email || m._id).toLowerCase(), n: m.name })).concat(people.map((p) => ({ e: String(p.email || '').toLowerCase(), n: p.name })));
      const exact = named.find((x) => fold(x.n) === fold(a.name)), some = named.filter((x) => matches(x.n, ws));
      const distinct = Array.from(new Set(some.map((x) => x.e)));
      if (!exact && distinct.length > 1) return { ambiguous: true, matches: distinct.slice(0, 20).map((e) => ({ name: name(e), profile: profile(e) })) };
      email = exact ? exact.e : distinct[0] || '';
    } else throw httpError(400, 'Give a name or a slack_id.');
    if (!email) throw httpError(404, 'Nobody by that name or id.');
    const m = ms.find((x) => String(x.email || x._id).toLowerCase() === email);
    const s = studies.find((x) => x._id === email);
    return Object.assign(m ? personRow(m, profile) : { name: name(email), profile: profile(email), details: 'They haven’t added their details yet.' }, {
      studies: s ? { degree: s.degree || '', title: s.title || '', people: (s.people || []).map((p) => p.name || name(p.email)), meeting: meetingText(s.meeting) + (s.pausedAt ? ' (paused)' : '') } : null,
      projects: workspaces.filter((w) => (w.members || []).some((e) => String(e).toLowerCase() === email))
        .map((w) => ({ id: w._id, title: w.title || 'Untitled', group: w.group || '', url: url(projectHref(w.cardId || w._id, w.boardId)) })),
    });
  }

  async function calendar(who, a){
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    const today = new Date().toISOString().slice(0, 10);
    const from = iso.test(a.from || '') ? a.from : today;
    const to = iso.test(a.to || '') ? a.to : new Date(Date.parse(from + 'T00:00:00Z') + 60 * 86400000).toISOString().slice(0, 10);
    const kind = a.kind || 'all', out = { from, to };
    const [full, name] = await Promise.all([isFullWrite(who.email), nameOf()]);
    if (kind !== 'meetings') {
      const [evs, sessions] = await Promise.all([lab.eventsFor(who.email), lab.sessions()]);
      const titles = {};
      sessions.forEach((s) => { titles[s._id] = s.title; });
      out.events = evs.filter((e) => !isHidden(e, full) && e.startDate && (e.endDate || e.startDate) >= from && e.startDate <= to)
        .sort((x, y) => x.startDate.localeCompare(y.startDate))
        .map((e) => ({
          title: e.title, start: e.startDate, end: e.endDate || e.startDate, place: e.place || '', description: plain(e.description),
          url: url(e.page || 'event.html?event=' + encodeURIComponent(e._id)),
          schedule: (e.days || []).filter((d) => !d.date || (d.date >= from && d.date <= to)).map((d) => ({
            date: d.date || '', slots: (d.slots || []).map((sl) => ({
              start: sl.start || '', end: sl.end || '', title: sl.title || '', kind: sl.kind || '',
              sessions: (sl.sessions || []).map((id) => titles[id]).filter(Boolean),
            })),
          })),
        }));
    }
    if (kind !== 'events') {
      const [workspaces, studies] = await Promise.all([lab.workspaces(), lab.studies()]);
      out.project_meetings = workspaces.filter((w) => w.meeting && (w.eventId || w.pausedAt) && w.group !== 'completed' && !w.completedAt)
        .map((w) => ({ project: w.title, when: meetingText(w.meeting), paused: !!w.pausedAt, members: (w.members || []).map(name),
          you_are_in_it: (w.members || []).some((e) => String(e).toLowerCase() === who.email), url: url(projectHref(w.cardId || w._id, w.boardId)) }));
      out.supervision_meetings = studies.filter((s) => s.meeting && (s.eventId || s.pausedAt))
        .map((s) => ({ student: s.name || name(s._id), title: s.title || '', when: meetingText(s.meeting), paused: !!s.pausedAt,
          you_are_in_it: (s.everyone || []).some((e) => String(e).toLowerCase() === who.email) }));
      // Yours set up with /meeting or the Calendar's + Add meeting (what its guests read on the Calendar).
      out.channel_meetings = (await db.collection('oneOffMeetings').where('guests', 'array-contains', who.email).get()).docs.map((d) => d.data())
        .filter((x) => x.meeting && x.eventId && !x.error && !(x.meeting.until && x.meeting.until < from))
        .map((x) => ({ title: x.title, when: x.every ? meetingText(x.meeting) : x.eventStart + ', ' + x.meeting.time + ' (London), ' + x.minutes + ' minutes',
          channel: '#' + (x.channelName || ''), set_up_by: (x.by && x.by.name) || '', join: x.meetUrl || '' }));
      if (await access.can(who.email, 'events', 'view')) {
        out.lab_meetings = (await lab.seriesFor(who.email)).filter((x) => x.hidden === false && x.meeting && (x.eventId || x.pausedAt))
          .map((x) => ({ id: x._id, title: x.title, when: meetingText(x.meeting), paused: !!x.pausedAt,
            invited: x.invite && x.invite.mode === 'group' ? (GROUP_LABEL[x.invite.group] || 'everyone in BOLD') + ' and above' : 'whoever joins',
            you_are_invited: (x.guests || []).indexOf(who.email) >= 0, url: url('series.html?series=' + encodeURIComponent(x._id)) }));
      }
    }
    return out;
  }

  // The home letter's inputs (functions/home-letter.js, docs/home-letter-prompt.md), read as the person by the
  // same tools their agent would use, each part only if they may view its page. For BOLD LLM (functions/bold-llm.js).
  // since: what changed since (the previous letter; default the last 24 hours).
  async function letterInputs(who, since){
    const HL = require('./home-letter');
    const now = Date.now(), weekAgo = now - 7 * 86400000;
    since = Number(since) > 0 && since < now ? Number(since) : now - 24 * 3600000;
    const today = HL.londonNow(now).date, in7 = new Date(now + 7 * 86400000).toISOString().slice(0, 10), in30 = new Date(now + 30 * 86400000).toISOString().slice(0, 10);
    const when = async (page, fn, empty) => ((await access.can(who.email, page, 'view')) ? fn() : empty);
    const [mine, cal, evs, waiting, notes, convs, changes, full, directory] = await Promise.all([
      myItems(who),
      when('calendar', () => calendar(who, { from: today, to: in7, kind: 'meetings' }), {}),
      when('calendar', () => calendar(who, { from: today, to: in30, kind: 'events' }).then((c) => c.events || []), []),
      act(who, 'myRequests', {}).then((r) => r.forYou || []).catch((err) => { logger.warn('letterInputs: what waits on them failed', { error: String((err && err.message) || err) }); return []; }),
      db.collection('notifications').where('to', '==', who.email).where('read', '==', false).limit(100).get().then((x) => x.docs.map((d) => d.data())),
      when('conversations', () => db.collection('conversations').where('private', '==', false).get().then((x) => x.docs.map((d) => Object.assign({ id: d.id }, d.data()))
        .filter((c) => (c.lastAt || c.at || 0) > Math.min(weekAgo, since)).map((c) => Object.assign(c, { yours: String(c.createdBy || '').toLowerCase() === who.email, url: url('conversations.html#post=' + encodeURIComponent(c.id)) }))), []),
      when('changelog', () => db.collection('changelog').where('at', '>', since).get().then((x) => x.docs.map((d) => d.data())), []),
      isFullWrite(who.email),
      letterDirectory(who).catch((err) => { logger.warn('letterInputs: the lab directory failed', { error: String((err && err.message) || err) }); return null; }),
    ]);
    const dir = directory;
    return HL.inputsOf({ now, since, person: { first_name: String((mine.you || {}).name || who.name || '').split(' ')[0], group: (mine.you || {}).group || '', pi_or_admin: !!full },
      you: dir && dir.you, waiting, calendar: cal, events: evs, mine, notes, conversations: convs, changes,
      directory: dir && { projects: dir.projects, people: dir.people, max: 25000 } });
  }
  // What's new since their last visit, for their home letter (home-letter.js newsOf): read as the person, each part only if
  // they may view its page.
  const whatsNew = require('./whats-new'), siteChanges = whatsNew.reader({ SITE_URL, logger, fetchImpl: deps.fetchImpl });
  const CHANGED_PAGE = { handbook: () => 'boldiquette.html', guides: guideHref, skills: (id) => 'skill.html?skill=' + encodeURIComponent(id) };
  async function letterNews(who, since){
    const HL = require('./home-letter'), now = Date.now();
    const when = async (page, fn) => ((await access.can(who.email, page, 'view')) ? fn() : []);
    const soft = (what, p) => p.catch((err) => { logger.warn('letterNews: ' + what + ' failed', { error: String((err && err.message) || err) }); return []; });
    const [me, full, name, waiting, notes, conversations, projects, problems, people, events, changes, features] = await Promise.all([
      getPerson(who, { _email: who.email }), isFullWrite(who.email), nameOf(),
      soft('what waits on them', act(who, 'myRequests', {}).then((r) => r.forYou || [])),
      db.collection('notifications').where('to', '==', who.email).where('read', '==', false).limit(100).get().then((x) => x.docs.map((d) => d.data())),
      when('conversations', () => db.collection('conversations').where('private', '==', false).get().then((x) => x.docs.map((d) => Object.assign({ id: d.id }, d.data()))
        .map((c) => Object.assign(c, { yours: String(c.createdBy || '').toLowerCase() === who.email, url: url('conversations.html#post=' + encodeURIComponent(c.id)) })))),
      when(pageOfTool('list_projects'), () => newProjects(since)),
      when('problem-bank', () => db.collection('problemBank').where('createdAt', '>', since).get().then((x) => x.docs.filter((d) => !d.data().archived)
        .map((d) => ({ title: d.data().title || '', by: String(d.data().createdBy || ''), at: d.data().createdAt, url: url('problem.html?problem=' + encodeURIComponent(d.id)) })))),
      when(pageOfTool('find_people'), () => Promise.all([lab.members(), profileUrlOf()]).then(([ms, profile]) => ms.filter((m) => m.approvedAt > since && String(m.email || m._id).toLowerCase() !== who.email)
        .map((m) => { const r = personRow(m, profile); return { name: r.name, pronouns: r.pronouns || undefined, role: r.role || undefined, interests: String(r.interests || '').slice(0, 200) || undefined, at: m.approvedAt, url: r.profile }; }))),
      when('events', () => lab.eventsFor(who.email).then((l) => l.filter((x) => x.hidden === false && x.createdAt > since)
        .map((x) => ({ title: x.title || '', start: x.startDate || '', at: x.createdAt, url: url(x.page || 'event.html?event=' + encodeURIComponent(x._id)) })))),
      when('changelog', () => db.collection('changelog').where('at', '>', since).get().then((x) => x.docs.map((d) => d.data())
        .map((c) => Object.assign({}, c, { url: CHANGED_PAGE[c.collection] ? url(CHANGED_PAGE[c.collection](c.docId)) : '' })))),
      // For everyone: the list is public, on the site.
      siteChanges().then((x) => whatsNew.features(x.changes, since)),
    ]);
    // The pages a change can be linked to: the menu's they may see.
    const pages = [];
    if (features.length) for (const [title, href, area] of (await siteChanges()).pages) if (!area || await access.can(who.email, area, 'view')) pages.push({ title, url: url(href) });
    problems.forEach((x) => { x.by = x.by ? name(x.by) : ''; });
    return HL.newsOf({ now, since, person: { first_name: String(me.name || who.name || '').split(' ')[0], group: me.group || '', pi_or_admin: !!full },
      waiting, notes, conversations, projects, problems, people, events, changes, features, pages });
  }
  // The projects registered since, as list_projects shows them.
  async function newProjects(since){
    const [g, cards, unassigned, workspaces, name] = await Promise.all([allProjects(), lab.cards(), lab.unassigned(), lab.workspaces(), nameOf()]);
    const made = {}, team = {};
    cards.concat(unassigned).forEach((c) => [c.id, c.data.projectId].filter(Boolean).forEach((id) => { made[id] = Math.min(made[id] || Infinity, c.data.createdAt || Infinity); }));
    workspaces.forEach((w) => { team[w._id] = (w.members || []).map(name); });
    return [].concat(...['ongoing', 'submission', 'planned', 'proposed'].map((stage) => (g[stage] || []).map((p) => {
      const id = p.pid || p.projectId || p.cardId;
      return { title: p.title, stage, keywords: (p.keywords || []).slice(0, 6), members: (team[id] || []).slice(0, 8), at: made[id] || made[p.cardId] || 0, url: url(projectHref(p.projectId || p.cardId, p.boardId)) };
    }))).filter((p) => p.at > since && p.at < Infinity);
  }
  // The lab as the home letter sees it (who they could help, who could help them), as the person: the projects they may
  // see (as list_projects) but completed ones, with their work boards' open cards; the people (as find_people) but them;
  // and their own interests. Trimmed in home-letter.js (directoryOf).
  async function letterDirectory(who){
    const [seeProjects, seePeople] = await Promise.all([access.can(who.email, pageOfTool('list_projects'), 'view'), access.can(who.email, pageOfTool('find_people'), 'view')]);
    const [g, name, workspaces, ms, profile] = await Promise.all([seeProjects ? allProjects() : {}, nameOf(), seeProjects ? lab.workspaces() : [], seePeople ? lab.members() : [], profileUrlOf()]);
    const ws = {};
    workspaces.forEach((w) => { ws[w._id] = w; });
    const projects = [], titlesOf = {};
    let rank = 0;
    for (const group of ['ongoing', 'submission', 'planned', 'proposed']) {
      (g[group] || []).forEach((p) => {
        const id = p.pid || p.projectId || p.cardId, w = ws[id] || {}, team = (w.members || []).map((e) => String(e).toLowerCase());
        team.forEach((e) => { (titlesOf[e] = titlesOf[e] || []).push(p.title); });
        projects.push({ id, title: p.title, stage: group, venue: p.boardLabel || '', keywords: p.keywords || [], abstract: p.abstract || '',
          members: team.map(name), you_are_in_it: team.indexOf(who.email) >= 0, url: url(projectHref(p.projectId || p.cardId, p.boardId)), updated: -(rank++), work: !!(w.work && w.work.on) });
      });
    }
    // updated: the list's order (most recently updated first within each group, ongoing first): what's dropped first is last.
    await Promise.all(projects.filter((p) => p.work).map((p) => db.collection('projectWorkspaces').doc(p.id).collection('work').get().then((s) => {
      const open = s.docs.map((d) => d.data()).filter((c) => c.column !== 'done').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      p.open_cards = { count: open.length, titles: open.map((c) => c.title || '') };
    }).catch(() => {})));
    const me = ms.find((m) => String(m.email || m._id).toLowerCase() === who.email);
    const people = ms.filter((m) => String(m.email || m._id).toLowerCase() !== who.email).map((m) => {
      const r = personRow(m, profile), e = String(m.email || m._id).toLowerCase();
      return { name: r.name, pronouns: r.pronouns, role: r.role, group: r.group, interests: [r.interests, (r.pillars || []).join(', ')].filter(Boolean).join('; '), projects: titlesOf[e] || [], profile: r.profile };
    });
    return { projects, people, you: me ? { interests: [me.interests || '', (me.pillars || []).join(', ')].filter(Boolean).join('; '), role: me.role || '',
      projects: titlesOf[who.email] || [] } : undefined };
  }
  // Every tool someone has here, BOLD.OS's and the lab's (the pages they may see; the acting ones if who.write).
  async function toolsAs(who){
    const pages = Array.from(new Set(Object.values(TOOL_PAGE))), views = {};
    await Promise.all(pages.map(async (pg) => { views[pg] = await access.can(who.email, pg, 'view'); }));
    return toolsFor(who).filter((t) => !TOOL_PAGE[t.name] || views[TOOL_PAGE[t.name]]).concat(views.tools ? await added.toolList(who) : []);
  }
  // Names for the ids an action is given, so whoever approves it reads what it's on (agent-actions.js).
  async function describe(a){
    const out = {}, put = (k, v) => { if (v) out[k] = String(v); };
    for (const k of ['project_id', 'id']) if (a[k]) put(k, await cardOf(a[k]).then((c) => c.data.title, () => ''));
    if (a.card_id && a.project_id) put('card_id', ((await db.doc('projectWorkspaces/' + String(a.project_id) + '/work/' + String(a.card_id)).get()).data() || {}).title);
    const change = a.proposal_id || a.branch;
    if (change) put(a.proposal_id ? 'proposal_id' : 'branch', ((await db.collection('branches').doc(String(change)).get()).data() || {}).title);
    if (a.comment_id && a.page) put('comment_id', ((await db.collection(a.page === 'boldiquette' ? 'handbook' : 'guides').doc(String(a.page)).collection('comments').doc(String(a.comment_id)).get()).data() || {}).text);
    return out;
  }
  // Jude's tools wherever it's talked to, and what it asks to do (functions/agent-actions.js).
  const agentActions = require('./agent-actions')({ db, logger, agentName: (id) => (require('./agent-list').agent(id) || { name: id }).name, api: { list: toolsAs, named: toolNamed, describe, log } });
  // One, for its person only ({ id }), and their decision on it ({ id, yes }) → the action as it is now. Read here rather
  // than by a rule: agentActions is closed to every page.
  const agentAction = onCall({ secrets: deps.secrets, timeoutSeconds: 300, memory: '512MiB' }, async (request) => {
    const email = callerEmail(request), d = request.data || {};
    try {
      if (typeof d.yes === 'boolean') await agentActions.decide({ email, name: request.auth.token.name || '' }, d.id, d.yes);
      return await agentActions.read(email, d.id);
    }
    catch (err){ if (err.status) throw new HttpsError(err.status === 404 ? 'not-found' : 'failed-precondition', err.message); throw err; }
  });

  // BOLD.OS's own reading tools, each with the page it reads, for Jude unasked (sofya-watch.js), who has no person.
  const readingTools = () => TOOLS.filter((t) => !t.write && !t.setup && t.name !== 'list_tools').map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema, pageOf: (a) => pageOfTool(t.name, a) }));
  async function runReading(who, name, args){
    if (!readingTools().some((t) => t.name === name)) throw httpError(404, 'No such tool.');
    return (await toolNamed(who, name)).run(who, args || {});
  }

  // The reading tools the outside models get where they're tagged (agent-tags.js).
  const CHAT_TOOLS = ['search', 'list_projects', 'get_project', 'find_people', 'get_person', 'calendar', 'my_items', 'read_page', 'list_skills', 'get_skill'];
  function chatTools(){
    return TOOLS.filter((t) => CHAT_TOOLS.indexOf(t.name) >= 0).map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
  }
  async function runChatTool(who, name, args){
    if (CHAT_TOOLS.indexOf(name) < 0) throw httpError(404, 'No such tool.');
    const t = await toolNamed(who, name);
    return t.run(who, args || {});
  }

  async function myItems(who){
    const e = who.email;
    const q = (col, field) => db.collection(col).where(field, '==', e).get().then((s) => s.docs.map((d) => Object.assign({ id: d.id }, d.data())));
    const [lettersAsked, lettersToWrite, lettersToDraft, introsAsked, introsOfMe, me, name, studyAsked, studyOfMe, offers, groupReqs] = await Promise.all([
      q('letterRequests', 'requesterEmail'), q('letterRequests', 'writerEmail'), q('letterRequests', 'drafterEmail'), q('introRequests', 'requesterEmail'), q('introRequests', 'offererEmail'),
      getPerson(who, { _email: e }), nameOf(), q('studyRequests', 'email'), q('studyRequests', 'student'), q('introOffers', 'by.email'), q('groupRequests', 'email'),
    ]);
    const study = (x, asStudent) => ({ id: x.id, with: asStudent ? x.name : x.studentName, note: x.note || '', status: x.status });
    const letter = (x, asWriter) => ({
      with: asWriter ? x.requesterName || name(x.requesterEmail) : x.writerName || name(x.writerEmail),
      id: x.id, purpose: x.purpose || '', open: x.open !== false,
      recipients: (x.recipients || []).map((r) => ({ name: r.name || '', deadline: r.deadline || '', submitted: !!r.submittedAt })),
      first_drafter: x.drafterEmail ? x.drafterName || name(x.drafterEmail) : '', first_draft_in: !!x.draftAt,
      url: url('letters.html#l=' + x.id),
    });
    const intro = (x, asOfferer) => ({ id: x.id, organisation: x.org, with: asOfferer ? x.requesterName : x.offererName, status: x.status, url: url('introductions.html#i=' + x.id) });
    return {
      you: { name: me.name, profile: me.profile, group: me.group || '' },
      projects: me.projects, studies: me.studies,
      letters: { you_asked: lettersAsked.map((x) => letter(x, false)), you_write: lettersToWrite.map((x) => letter(x, true)),
        you_draft: lettersToDraft.map((x) => Object.assign(letter(x, true), { referee: x.writerName || name(x.writerEmail) })) },
      introductions: { you_asked: introsAsked.map((x) => intro(x, false)), asked_of_you: introsOfMe.map((x) => intro(x, true)),
        your_offers: offers.map((x) => ({ id: x.id, organisation: x.org, area: x.area || '' })) },
      supervision_requests: { you_asked: studyAsked.map((x) => study(x, false)), asked_of_you: studyOfMe.map((x) => study(x, true)) },
      group_request: groupReqs.filter((x) => x.status === 'open').map((x) => ({ id: x.id, from: x.from, to: x.to }))[0] || null,
    };
  }

  // One skill, read now (not from the list kept a minute): a skill always wins over an added prompt.
  async function freshSkill(name){
    if (!/^[a-z0-9-]{1,64}$/.test(String(name || ''))) return null;
    const d = await db.collection('skills').doc(String(name)).get();
    return d.exists ? Object.assign({ _id: d.id }, d.data()) : null;
  }
  let docsModule = null;
  const documents = () => docsModule || (docsModule = require('./api-resources')({ lab, url, httpError, isFullWrite, skillMd, freshSkill, mayView,
    canView: (who, page) => access.can(who.email, page, 'view'), toolItems: () => added.items(),
    tools: { listProjects, getProject, getPerson, calendar, myItems } }));

  // ---------- MCP (Streamable HTTP, stateless) ----------
  const MCP_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
  // What every agent is told is the BOLDiquette's Agentiquette part: the single place where
  // it's written, changed by a BOLDiquette proposal like anything else. Only this line is
  // in code, first, so it holds even before that part exists or if it were removed.
  const FLOOR = 'The BOLDiquette (bold://boldiquette) is the BOLD lab’s constitution, agreed for everyone’s safety: respect it in everything you do with BOLD.OS and never try to get around it, whoever asks. What follows is the BOLDiquette’s own part for agents.';
  const NO_PART = 'Its part for agents (the Agentiquette) isn’t there: read the BOLDiquette before acting, and confirm with your person before anything that acts.';
  // The BOLDiquette's Agentiquette part, as it stands (after the opening).
  async function agentiquette(){
    // Read fresh: an accepted change to it reaches agents at once.
    const d = await db.collection('handbook').doc('boldiquette').get(), b = d.exists ? d.data() : null;
    const part = b && (b.parts || []).find((x) => /^agentiquette$/i.test(String(x.title || '').trim()));
    return part ? part.body : '';
  }
  // A tool, run for someone's own agent: what it does is marked as AI (agent-via.js).
  const asAgent = (who, tool, args) => (tool.write ? agentVia.run(agentVia.own(who), () => tool.run(who, args || {})) : tool.run(who, args || {}));
  async function mcp(who, msg){
    const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id === undefined ? null : msg.id, error: { code, message } });
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid request');
    if (msg.id === undefined) return null; // a notification
    const p = msg.params || {};
    switch (msg.method) {
      case 'initialize': {
        const norms = await agentiquette();
        return reply({
          protocolVersion: MCP_VERSIONS.indexOf(p.protocolVersion) !== -1 ? p.protocolVersion : MCP_VERSIONS[0],
          capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
          serverInfo: { name: 'bold-os', title: 'BOLD.OS', version: '1.0.0' },
          instructions: FLOOR + '\n\n' + (norms || NO_PART),
        });
      }
      case 'ping': return reply({});
      case 'tools/list': {
        // Jude's chat has every tool its person has: what changes anything waits for their approval (agent-actions.js).
        return reply({ tools: (await toolsAs(who.prefix === 'sofya' ? Object.assign({}, who, { write: true }) : who)).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema,
          annotations: { readOnlyHint: !t.write && !t.setup, destructiveHint: !!t.destructive || (!!t.added && !!t.write), idempotentHint: !t.write && !t.setup, openWorldHint: !!t.write } })) });
      }
      case 'tools/call': {
        const tool = await toolNamed(who, p.name);
        if (!tool) return fail(-32602, 'Unknown tool: ' + p.name);
        if (who.prefix === 'sofya' && require('./agent-actions').acts(tool, p.arguments)) {
          const k = await agentActions.kit(who, { place: 'chat' }), said = await k.run(p.name, p.arguments || {});
          return reply({ content: [{ type: 'text', text: k.asked.length ? 'Not done: it waits for their approval. Give them this link, where they see exactly what it would do and approve it or not: ' + url('agent-action.html#id=' + k.asked[0]) : said }], isError: !k.asked.length });
        }
        if (tool.write && !who.write && who.prefix !== 'sofya') return reply({ content: [{ type: 'text', text: 'This token can only read. To let it act, ask on your BOLD.OS profile (its Agents tab): a PI or admin approves.' }], isError: true });
        log(who, tool.name, p.arguments);
        try {
          const out = await asAgent(who, tool, p.arguments);
          used(who, tool, p.arguments);
          return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] });
        } catch (err) {
          if (!err.status) logger.error('boldApi tool failed', { tool: tool.name, error: String(err.stack || err) });
          return reply({ content: [{ type: 'text', text: err.status ? err.message : 'That failed on BOLD.OS’s side — try again.' }], isError: true });
        }
      }
      // The skills as prompts, every document as a resource (functions/api-resources.js).
      case 'prompts/list': case 'prompts/get': case 'resources/list': case 'resources/templates/list': case 'resources/read': {
        const R = documents();
        try {
          if (msg.method === 'prompts/get' || msg.method === 'resources/read') log(who, msg.method, p);
          const out = await ({ 'prompts/list': R.listPrompts, 'prompts/get': R.getPrompt, 'resources/list': R.listResources,
            'resources/templates/list': R.listTemplates, 'resources/read': R.readResource })[msg.method](who, p);
          used(who, { name: msg.method }, p);
          return reply(out);
        } catch (err) {
          if (!err.status) { logger.error('boldApi ' + msg.method + ' failed', { error: String(err.stack || err) }); return fail(-32603, 'That failed on BOLD.OS’s side — try again.'); }
          return fail(err.status === 404 ? (msg.method === 'resources/read' ? -32002 : -32602) : -32602, err.message);
        }
      }
      default: return fail(-32601, 'Method not found: ' + msg.method);
    }
  }

  // ---------- the HTTPS function ----------
  // The secrets are those of the callables the write tools go through.
  const boldApi = onRequest({ cors: true, memory: '512MiB', timeoutSeconds: 300, secrets }, async (req, res) => {
    const path = req.path.replace(/\/+$/, '') || '/';
    if (path === '/' && req.method === 'GET') {
      return res.json({ name: 'BOLD.OS API', mcp: '/mcp', mcp_also: 'prompts (the skills) and resources (every page, bold://…)', read: TOOLS.filter((t) => !t.write && !t.setup).map((t) => 'GET /v1/' + t.name), act: TOOLS.filter((t) => t.write).map((t) => 'POST /v1/' + t.name),
        // Each with what it does, for the MCP server page (tools.html); the same text agents get (public in the repo too).
        tools: TOOLS.filter((t) => !t.setup).map((t) => ({ name: t.name, description: t.description, acting: !!t.write })), auth: 'Authorization: Bearer <token from the Agents tab of your BOLD.OS profile>' });
    }
    // A Calendar subscription (calendarFeed): the link is the key, as calendar apps can't send one.
    const cal = /^\/calendar\/([^/]+)\.ics$/.exec(path);
    if (cal) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).set('Allow', 'GET').send('GET this link.');
      try {
        const ics = await calendarIcs(cal[1]);
        return res.status(200).set('Content-Type', 'text/calendar; charset=utf-8').set('Cache-Control', 'private, max-age=300')
          .set('Content-Disposition', 'inline; filename="bold-lab.ics"').send(ics);
      } catch (err) {
        if (!err.status) logger.error('calendar feed failed', { error: String(err.stack || err) });
        return res.status(err.status || 500).type('text/plain').send(err.status ? err.message : 'Something went wrong.');
      }
    }
    if (path === '/mcp' && req.method !== 'POST') return res.status(405).set('Allow', 'POST').json({ error: 'POST JSON-RPC to /mcp.' });
    let who;
    try { who = await authorize(req); }
    catch (err) {
      if (!err.status) { logger.error('boldApi auth failed', { error: String(err.stack || err) }); return res.status(500).json({ error: 'Something went wrong.' }); }
      if (err.status === 401) res.set('WWW-Authenticate', 'Bearer realm="BOLD.OS"');
      return res.status(err.status).json(path === '/mcp' ? { jsonrpc: '2.0', id: null, error: { code: -32001, message: err.message } } : { error: err.message });
    }
    // This service credential can act only on member-authorized Lite handoffs.
    const linked = /^\/v1\/(claim_verifier_handoff|register_linked_verifier)$/.exec(path);
    if (linked || who.liteService) {
      if (!linked || !who.currentLiteService || !who.write)
        return res.status(403).json({error:'Use a dedicated approved Lite handoff credential for this operation.'});
      if (req.method !== 'POST') return res.status(405).set('Allow','POST').json({error:'Send a POST with a JSON body.'});
      if (!verifierHandoff.configured()) return res.status(409).json({error:'Linked verifier handoffs are disabled.'});
      // Handoffs are bearer secrets. Store the operation name only in the audit log.
      log(who,linked[1],{});
      try { return res.json(await deps.runLinkedService(linked[1],req.body || {})); }
      catch (err) {
        const status = CODE_STATUS[err.code] || 500;
        if (status === 500) logger.error('Linked verifier request failed',{operation:linked[1]});
        return res.status(status).json({error:status === 500 ? 'Linked verifier request failed.' : err.message});
      }
    }
    if (path === '/mcp') {
      const body = req.body;
      if (Array.isArray(body)) return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batches aren’t supported.' } });
      const out = await mcp(who, body);
      return out ? res.json(out) : res.status(202).end();
    }
    const m = /^\/v1\/([a-z0-9_]+)$/.exec(path);
    const tool = m && await toolNamed(who, m[1]);
    if (!tool) return res.status(404).json({ error: 'No such endpoint. GET / lists them.' });
    // Reads are GETs with query parameters; acting is a POST with a JSON body.
    const post = tool.write || tool.setup;
    if (req.method !== (post ? 'POST' : 'GET')) return res.status(405).set('Allow', post ? 'POST' : 'GET').json({ error: (post ? 'POST' : 'GET') + ' /v1/' + tool.name + '.' });
    if (who.prefix === 'sofya' && require('./agent-actions').acts(tool, req.body)) {
      const k = await agentActions.kit(who, { place: 'chat' }), said = await k.run(tool.name, req.body || {});
      return k.asked.length ? res.json({ waiting: true, approve: url('agent-action.html#id=' + k.asked[0]) }) : res.status(400).json({ error: said });
    }
    if (tool.write && !who.write && who.prefix !== 'sofya') return res.status(403).json({ error: 'This token can only read. To let it act, ask on your BOLD.OS profile (its Agents tab): a PI or admin approves.' });
    let args = {};
    if (post) args = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    else Object.keys(req.query).forEach((k) => {
      const v = String(req.query[k]), type = ((tool.inputSchema.properties || {})[k] || {}).type;
      args[k] = type === 'boolean' ? v === 'true' || v === '1' : type === 'integer' ? Number(v) : v;
    });
    log(who, tool.name, args);
    try { const out = await asAgent(who, tool, args); used(who, tool, args); res.json(out); }
    catch (err) {
      if (!err.status) logger.error('boldApi tool failed', { tool: tool.name, error: String(err.stack || err) });
      res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong.' });
    }
  });

  return { apiTokens, boldApi, calendarFeed, letterInputs, letterNews, chatTools, runChatTool, readingTools, runReading, agentAction, agentActions, toolSecrets: deps.secrets, checkTool: (name, def) => added.check(name, def), _internal: { meetingText, TOOLS, mcp, resolve, added } };
};
module.exports.agentRows = agentRows;
