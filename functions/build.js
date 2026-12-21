'use strict';

// Build sessions (docs/BUILD.md): a card on BOLD.OS's own board, built by an AI agent in the card's conversation
// (conversations/cm-card-<project>-<card>, talk.js). It reads and answers every message there (one that needs nothing
// of it, it answers with "—", which isn't posted).
// - buildSession (callable): what people do: start, stop, model, effort (how much it thinks), ready.
// - onBuildTalk (Firestore): a message wakes it, if it's asleep.
// - buildRunner (HTTP): what the agent's machine does (.github/workflows/build.yml, scripts/build/runner.mjs): asks for
//   what people said, sends what the agent says and does, and its changes. They're committed here, as the BOLD.OS
//   GitHub App, so the machine can't write to GitHub.
// - buildModel (HTTP): the models, for the agent's machine: the keys are added here, so it never has them.
// A session: projectWorkspaces/{pid}/work/{card}/build/session, the turn it's working on in its messages/ (shown live
// on the card; each, once finished, is a reply in the conversation); people read it (firestore.rules) and only this
// writes it. readAt: the conversation's replies it has read up to. A machine's run: buildRuns/{id}, which nobody reads: its one-time start
// code, swapped for a token that works for that session alone, while it's that session's run.
const crypto = require('node:crypto');
const https = require('node:https');

const REPO = 'bold-os';
const { agent: agentOf, MODELS: MODEL_IDS, tagged: agentsTagged } = require('./agent-list');
const MODELS = {
  // Its address, model and key: sofyaEndpoint (endpoints.js).
  sofya: { name: agentOf('sofya').name, paths: ['/v1/chat/completions'] },
  // Not yet: needs a working key for Feature building in Settings › API keys (then take `off` out here and in build-session.js).
  claude: { name: agentOf('claude').name, model: MODEL_IDS.claude.build, host: 'api.anthropic.com', paths: ['/v1/messages'], paid: true, off: true },
  // Not yet: needs its key (Settings › API keys) and its model.
  gpt: { name: agentOf('gpt').name, model: MODEL_IDS.gpt.build, host: 'api.openai.com', paths: ['/v1/responses'], paid: true, off: true },
};
// settings/build changes these.
const LIMITS = { startsADay: 10, runsADay: 60, paidTokensADay: 4000000 };
const ALIVE = 90000, STARTING = 8 * 60000, NONCE = 20 * 60000, RUN = 6 * 3600000, WAIT = 20000;
const MAX_FILES = 150, MAX_BYTES = 6000000, MAX_TURN = 700000;

// Pure: whether a finished turn has nothing to say to the people: it answered "—" (nothing's needed of it), and
// changed nothing. It isn't posted in the conversation.
function quiet(t){
  const texts = (t.parts || []).filter((p) => p.t === 'text').map((p) => String(p.text || '').trim()).filter(Boolean);
  const changed = (t.parts || []).some((p) => p.t === 'step' && /^(Wrote|Edited) /.test(p.text || ''));
  return t.state === 'done' && !changed && texts.length > 0 && /^[—–-]$/.test(texts[texts.length - 1]);
}
// Pure: a reply's text for the agent: people's tags as @Name.
const plain = (text) => String(text || '').replace(/@\[([^\]]+)\]\([^)]*\)/g, '@$1');
// Pure: what a finished turn's reply answers: the latest message it was handed (pending, the ids, oldest first) that's
// still there (have: the conversation's ids), or else the conversation's latest (last), or the post itself.
function replyParent(pending, have, last, post){
  for (let i = (pending || []).length - 1; i >= 0; i--) if (have.has(pending[i])) return pending[i];
  return last || post;
}
const ms = (t) => (t && t.toMillis ? t.toMillis() : Number(t) || 0);

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const same = (a, b) => !!a && !!b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Pure: whether the session has a machine, or one on its way.
function awake(s, now){
  if (!s) return false;
  if (s.state === 'starting') return now - (s.startedAt || 0) < STARTING;
  return (s.state === 'working' || s.state === 'waiting') && now - (s.seenAt || 0) < ALIVE;
}

// Pure: a change's file → what's wrong with it, or ''.
const KEY = /sk-ant-[\w-]{20}|sk-proj-[\w-]{20}|AIza[\w-]{30}|xox[abpr]-[\w-]{10}|gh[pousr]_\w{30}|github_pat_\w{20}|-----BEGIN [A-Z ]*PRIVATE KEY/;
function badFile(f){
  const p = f && f.path;
  if (typeof p !== 'string' || !p || p.length > 300 || !/^[\w@+. ()[\]-]+(?:\/[\w@+. ()[\]-]+)*$/.test(p) || p.split('/').some((x) => x === '.' || x === '..' || x.toLowerCase() === '.git')) return 'A file has an unexpected name.';
  if (/^\.github\//i.test(p)) return 'The agent may not change .github/ (what runs on GitHub): ask an admin.';
  if (/(^|\/)(node_modules|_site[^/]*)(\/|$)|(^|\/)\.env|\.secret\.local$/.test(p)) return p + ' doesn’t belong in the repository.';
  if (f.content === null) return '';
  if (typeof f.content !== 'string') return 'A file has no content.';
  if (['100644', '100755'].indexOf(f.mode) < 0) return p + ' isn’t a plain file.';
  if (KEY.test(Buffer.from(f.content, 'base64').toString('latin1'))) return p + ' seems to have a key or a password in it.';
  return '';
}
function badFiles(files){
  if (!Array.isArray(files) || !files.length) return 'Nothing changed.';
  if (files.length > MAX_FILES) return 'That changes more than ' + MAX_FILES + ' files.';
  if (files.reduce((n, f) => n + String((f && f.content) || '').length, 0) > MAX_BYTES) return 'That’s too big a change.';
  return files.map(badFile).filter(Boolean)[0] || '';
}

// Pure: the pull request's description. `body`: the agent's PR.md (the template, filled in). Emails are taken out: the repository is public.
function prBody(body, model, url){
  const said = String(body || '').slice(0, 30000).replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '(email)').replace(/(^|[^\w`/])@(?=[a-z\d])/gi, '$1@​').trim();
  return '*Written by ' + model + ', an AI agent, with people at BOLD, from [a card on BOLD.OS](' + url + ').*\n\n' +
    (said || '## What and why\nSee the card.') + (/^```preview\s*$/m.test(said) ? '' : '\n\n## Preview\n```preview\npages: []\nfunctions: []\nextra_triggers: []\nmigrate: none\ncopy: no\n```');
}

// Pure: what the agent's machine sends of a turn → what's kept.
function cleanTurn(t){
  let size = 0;
  const parts = [];
  for (const p of (Array.isArray(t.parts) ? t.parts : []).slice(0, 600)) {
    const q = p && p.t === 'text' ? { t: 'text', text: String(p.text || '').slice(0, 20000) }
      : p && p.t === 'step' ? { t: 'step', text: String(p.text || '').slice(0, 300), more: String(p.more || '').slice(0, 4000), state: ['running', 'done', 'failed'].indexOf(p.state) < 0 ? 'done' : p.state } : null;
    if (!q) continue;
    size += Buffer.byteLength(q.text + (q.more || '')) + 60;
    if (size > MAX_TURN) break;
    parts.push(q);
  }
  return { parts, state: ['working', 'done', 'stopped', 'failed'].indexOf(t.state) < 0 ? 'working' : t.state };
}

// Pure: how hard the agent thinks before its next step: the card's level (effort.js: off, low (the default), medium,
// high), but no more than low when it has only looked at the code (reading, searching) and is choosing what next.
// It's chosen before the step, from what has just happened.
const LOOKS = ['read', 'grep', 'glob', 'list', 'todowrite', 'todoread'];
const LEVELS = ['off', 'low', 'medium', 'high'];
// Low by default (2026-12-11): Qwen3.8 thinks long even at medium (QwenLM/Qwen3.8#216); low is a hint, not a cap.
const DEFAULT_LEVEL = 'low';
function effortFor(body, level){
  level = LEVELS.indexOf(level) >= 0 ? level : DEFAULT_LEVEL;
  const all = Array.isArray(body && body.messages) ? body.messages : [];
  if (level === 'off' || (all[all.length - 1] || {}).role !== 'tool') return level;
  for (let i = all.length - 1; i >= 0; i--) if (all[i] && all[i].role === 'assistant') {
    const used = (all[i].tool_calls || []).map((c) => c && c.function && c.function.name);
    return used.length && used.every((n) => LOOKS.indexOf(n) >= 0) ? 'low' : level;
  }
  return level;
}

// Pure: the tokens a paid model says an answer used (the largest it gave of each kind: streams repeat them).
function tokensIn(text){
  const most = {}, re = /"(input_tokens|output_tokens|cache_creation_input_tokens)"\s*:\s*(\d+)/g;
  let m;
  while ((m = re.exec(text))) most[m[1]] = Math.max(most[m[1]] || 0, Number(m[2]));
  return Object.values(most).reduce((a, b) => a + b, 0);
}

module.exports = function({ db, prompts, onCall, onRequest, onDocumentCreated, FieldValue, HttpsError, logger, callerEmail, access, requireSeesProject, githubApp, GITHUB_APP, GITHUB_ORG, sofyaEndpoint, keys, secrets, projectPageUrl, nameOf, request, sleep }){
  request = request || https.request;
  sleep = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const base = '/repos/' + GITHUB_ORG + '/' + REPO;
  const sessionRef = (pid, card) => db.doc('projectWorkspaces/' + pid + '/work/' + card + '/build/session');
  // The card's conversation (talk.js BoldCardTalk), of a session's.
  const talkOf = (ref) => { const p = ref.path.split('/'); return db.doc('conversations/cm-card-' + p[1] + '-' + p[3]); };
  // The messages handed to the agent show it's answering them (agents.<model>, as a tag does: agent-tags.js, agents.js
  // stateHtml; build: true, as a turn takes longer), until its turn's reply is posted (2026-12-11: a message said while
  // it was working showed nothing until the turn ended). The session's `pending`: their ids.
  const markTalk = (talk, ids, model, state, error) => Promise.all((ids || []).map((id) => talk.collection('messages').doc(id)
    .update({ ['agents.' + model]: Object.assign({ state, at: Date.now(), build: true }, error ? { error } : {}) }).catch(() => {})));
  const names = {};
  const nameFor = async (m) => { const e = String(m.createdBy || '').toLowerCase(); if (!e) return m.name || 'Someone'; if (!(e in names)) names[e] = (await nameOf(e)) || m.name || 'Someone'; return names[e]; };
  const day = () => new Date().toISOString().slice(0, 10);
  const limits = async () => Object.assign({}, LIMITS, (await db.doc('settings/build').get()).data() || {});
  const dayRef = () => db.doc('buildDays/' + day());

  // ---- People ----

  // Wakes a session that has no machine: GitHub starts one.
  async function wake(ref){
    const now = Date.now(), run = crypto.randomBytes(12).toString('hex'), nonce = crypto.randomBytes(32).toString('hex'), max = await limits();
    const go = await db.runTransaction(async (tx) => {
      const [snap, today] = [await tx.get(ref), await tx.get(dayRef())];
      const s = snap.data(), d = today.data() || {};
      if (!s || awake(s, now)) return false;
      if ((d.runs || 0) >= max.runsADay) throw new HttpsError('resource-exhausted', 'That’s today’s limit for the whole lab (' + max.runsADay + ' starts): try again tomorrow.');
      tx.set(dayRef(), { runs: (d.runs || 0) + 1 }, { merge: true });
      tx.update(ref, { state: 'starting', startedAt: now, seenAt: now, run, stop: false, error: '' });
      tx.set(db.doc('buildRuns/' + run), { session: ref.path, nonce: sha(nonce), at: now });
      return true;
    });
    if (!go) return;
    try { await githubApp('POST', base + '/dispatches', { event_type: 'build', client_payload: { run, nonce } }); }
    catch (err){
      logger.error('buildSession: starting on GitHub failed', { error: String(err && err.message || err) });
      await ref.update({ state: 'failed', error: 'GitHub couldn’t start it: try again.' });
      throw new HttpsError('unavailable', 'GitHub couldn’t start it: try again.');
    }
  }

  // Extracts the core start logic so both buildSession and project-blockers can start a build for a card.
  async function startBuildForCard({ pid, cardId, by, model = 'sofya', effort = DEFAULT_LEVEL }){
    if (!/^[\w-]{1,100}$/.test(String(pid || '')) || !/^[\w-]{1,100}$/.test(String(cardId || ''))) throw new HttpsError('invalid-argument', 'Which card?');
    const ws = (await db.doc('projectWorkspaces/' + pid).get()).data() || {};
    if (!ws.work || !ws.work.on || (ws.work.repos || []).concat(ws.repoName || []).indexOf(REPO) < 0) throw new HttpsError('failed-precondition', 'Only cards on BOLD.OS’s own board can be built.');
    const ref = sessionRef(pid, cardId), cardRef = ref.parent.parent, c = (await cardRef.get()).data();
    if (!c) throw new HttpsError('not-found', 'This card isn’t on the board any more.');
    const m = MODELS[model];
    if (!m || m.off || !Object.prototype.hasOwnProperty.call(MODELS, model)) throw new HttpsError('invalid-argument', 'That model isn’t available.');
    const lvl = LEVELS.indexOf(effort) >= 0 ? effort : DEFAULT_LEVEL;
    const who = by && typeof by === 'object' ? { email: String(by.email || '').toLowerCase(), name: String(by.name || '') } : { email: '', name: 'Someone' };
    const s = (await ref.get()).data();
    // What was built is merged or closed: that chat's done, and another can start.
    const over = async () => {
      if (!s || !s.pr) return false;
      const pr = await githubApp('GET', base + '/pulls/' + s.pr.number);
      return pr.state !== 'open';
    };
    const now = Date.now(), max = await limits();
    // Started, but its machine never came (GitHub failed, or the day's limit): its first message is still waiting.
    if (s && s.kick && !awake(s, now)){ await wake(ref); return {}; }
    if (s && !(await over())) throw new HttpsError('already-exists', 'It’s being built already.');
    if (!(await talkOf(ref).get()).exists) throw new HttpsError('failed-precondition', 'This card has no conversation yet: it starts when someone who can write in Conversations opens the card.');
    await db.runTransaction(async (tx) => {
      const [fresh, today] = [(await tx.get(ref)).data(), (await tx.get(dayRef())).data() || {}];
      if ((fresh && fresh.at) !== (s && s.at)) throw new HttpsError('already-exists', 'It’s being built already.');
      if ((today.starts || 0) >= max.startsADay) throw new HttpsError('resource-exhausted', 'That’s today’s limit for the whole lab (' + max.startsADay + ' cards): try again tomorrow.');
      tx.set(dayRef(), { starts: (today.starts || 0) + 1 }, { merge: true });
      tx.set(ref, { at: now, by: who, model, effort: lvl, state: 'asleep', seenAt: now, stop: false, error: '', branch: 'build/' + cardId.toLowerCase().slice(0, 40) + '-' + now.toString(36), pr: null, round: ((fresh && fresh.round) || 0) + 1, readAt: now, seen: [], kick: who.name });
      if (c.column === 'todo') tx.update(cardRef, { column: 'doing', movedAt: now, updatedAt: now, updatedBy: who.email });
    });
    await wake(ref);
    return {};
  }

  const buildSession = onCall({ secrets: [GITHUB_APP], timeoutSeconds: 60 }, async (req) => {
    const email = callerEmail(req), d = req.data || {}, pid = String(d.project || ''), card = String(d.card || ''), action = String(d.action || '');
    await access.requireAccess(email, 'projects', 'edit');
    if (!/^[\w-]{1,100}$/.test(pid) || !/^[\w-]{1,100}$/.test(card)) throw new HttpsError('invalid-argument', 'Which card?');
    await requireSeesProject(email, pid);
    const ws = (await db.doc('projectWorkspaces/' + pid).get()).data() || {};
    if (!ws.work || !ws.work.on || (ws.work.repos || []).concat(ws.repoName || []).indexOf(REPO) < 0) throw new HttpsError('failed-precondition', 'Only cards on BOLD.OS’s own board can be built.');
    const ref = sessionRef(pid, card), cardRef = ref.parent.parent, c = (await cardRef.get()).data();
    if (!c) throw new HttpsError('not-found', 'This card isn’t on the board any more.');
    const by = { email, name: await nameOf(email) };
    const levelOf = () => LEVELS.indexOf(d.effort) >= 0 ? d.effort : DEFAULT_LEVEL;
    const modelOf = () => { const m = MODELS[d.model]; if (!m || m.off || !Object.prototype.hasOwnProperty.call(MODELS, d.model)) throw new HttpsError('invalid-argument', 'That model isn’t available.'); return d.model; };
    const s = (await ref.get()).data();

    if (action === 'start'){
      return await startBuildForCard({ pid, cardId: card, by, model: modelOf(), effort: levelOf() });
    }
    if (!s) throw new HttpsError('failed-precondition', 'It isn’t being built: press Build this.');
    if (action === 'stop') await ref.update({ stop: true });
    else if (action === 'model') await ref.update({ model: modelOf() });
    else if (action === 'effort') await ref.update({ effort: levelOf() });
    else if (action === 'ready'){
      if (!s.pr) throw new HttpsError('failed-precondition', 'It has no pull request yet.');
      const pr = await githubApp('GET', base + '/pulls/' + s.pr.number);
      if (pr.state !== 'open') throw new HttpsError('failed-precondition', 'Its pull request was merged or closed.');
      if (pr.draft){
        const r = await githubApp('POST', '/graphql', { query: 'mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}', variables: { id: pr.node_id } });
        if (r && r.errors){ logger.error('buildSession: ready failed', { error: r.errors[0] && r.errors[0].message }); throw new HttpsError('unavailable', 'GitHub said no: open the pull request and press Ready for review there.'); }
      }
      await ref.update({ ready: true });
    } else throw new HttpsError('invalid-argument', 'What to do?');
    return {};
  });

  // ---- The agent's machine ----

  const bearer = (req) => { const h = String(req.get('authorization') || ''); return /^Bearer /i.test(h) ? h.slice(7).trim() : String(req.get('x-api-key') || ''); };
  const no = (status, message) => Object.assign(new Error(message), { status });

  // A request's run and session, by its token (the run's id, a dot, the secret).
  async function runOf(req){
    const m = /^([0-9a-f]{24})\.([0-9a-f]{64})$/.exec(bearer(req));
    const run = m && (await db.doc('buildRuns/' + m[1]).get()).data();
    if (!run || !same(run.token, sha(m[2])) || Date.now() - run.at > RUN) throw no(401, 'Not a run.');
    const ref = db.doc(run.session), s = (await ref.get()).data();
    if (!s || s.run !== m[1]) throw no(410, 'Another run took over.');
    return { id: m[1], ref, s };
  }

  async function hello(b){
    const id = String(b.run || ''), runRef = db.doc('buildRuns/' + (/^[0-9a-f]{24}$/.test(id) ? id : 'none')), secret = crypto.randomBytes(32).toString('hex');
    const path = await db.runTransaction(async (tx) => {
      const r = (await tx.get(runRef)).data();
      if (!r || !same(r.nonce, sha(b.nonce)) || Date.now() - r.at > NONCE) throw no(401, 'Not a run.');
      tx.update(runRef, { nonce: '', token: sha(secret) });
      return r.session;
    });
    const ref = db.doc(path), s = (await ref.get()).data(), c = (await ref.parent.parent.get()).data() || {};
    if (!s || s.run !== id) throw no(410, 'Another run took over.');
    // What was said in the card's conversation before it was (last) read: the agent's own replies as its.
    const said = (await talkOf(ref).collection('messages').get()).docs.map((x) => x.data()).filter((m) => ms(m.at) <= (s.readAt || 0)).sort((a, b) => ms(a.at) - ms(b.at));
    const lines = [];
    // Its own: its replies (source 'build'), and those copied from its chat of before (agent: true).
    for (const m of said) lines.push(m.source === 'build' || m.agent ? 'You: ' + String(m.body || '') : (await nameFor(m)) + ': ' + plain(m.body));
    const history = lines.join('\n\n').slice(-60000);
    await ref.update({ state: 'working', seenAt: Date.now() });
    return { token: id + '.' + secret, card: { title: c.title || '', text: String(c.notes || '').slice(0, 20000) }, history, branch: s.pr ? s.branch : '', instructions: await prompts.get('sofya-build') };
  }

  // The conversation's replies since it last read it ({ name, text, tagged }; its own left out), waiting up to WAIT
  // for one. `busy`: the agent's working. A reply's time is the server's, when it was saved: those of the last minute
  // are looked at again, and the ones already read (seen) left out.
  async function fresh(ref, s){
    const snap = await talkOf(ref).collection('messages').where('at', '>', new Date((s.readAt || 0) - 60000)).get(), seen = new Set(s.seen || []);
    return snap.docs.filter((d) => !seen.has(d.id) && d.data().source !== 'build' && !d.data().agent).sort((a, b) => ms(a.data().at) - ms(b.data().at));
  }
  async function next({ ref }, b){
    const until = Date.now() + WAIT;
    for (;;) {
      const s = (await ref.get()).data() || {}, got = await fresh(ref, s), stop = !!s.stop;
      if (got.length || s.kick || stop || Date.now() >= until){
        const messages = s.kick ? [{ name: s.kick, text: 'Build this.', tagged: true }] : [];
        for (const d of got) {
          // Every message is for it (2026-12-11: tagging it was too easy to miss); `tagged`, for the runner, says so.
          const m = d.data();
          messages.push({ name: await nameFor(m), text: plain(m.body), tagged: true });
        }
        const readAt = got.reduce((n, d) => Math.max(n, ms(d.data().at)), s.readAt || 0);
        if (got.length && MODELS[s.model]) await markTalk(talkOf(ref), got.map((d) => d.id), s.model, 'working');
        await ref.update({ state: b.busy || messages.some((m) => m.tagged) ? 'working' : 'waiting', seenAt: Date.now(), stop: false, kick: '', readAt,
          seen: (s.seen || []).concat(got.map((d) => d.id)).slice(-100), pending: (s.pending || []).concat(got.map((d) => d.id)).slice(-50) });
        return { messages, model: s.model, stop };
      }
      await sleep(1000);
    }
  }

  async function turn({ ref, s }, b){
    if (!/^[\w-]{4,60}$/.test(String(b.id || ''))) throw no(400, 'Which turn?');
    const t = cleanTurn(b), at = Number(b.at) || Date.now();
    const model = Object.keys(MODELS).indexOf(b.model) >= 0 ? b.model : s.model;
    await ref.collection('messages').doc(b.id).set(Object.assign({}, t, { role: 'agent', model, at, round: s.round }));
    // Finished: a reply in the card's conversation, answering its latest message, told to its people (slack-thread.js
    // onConversationMessage) once, now.
    if (t.state !== 'working'){
      const talk = talkOf(ref), reply = talk.collection('messages').doc(b.id), pending = ((await ref.get()).data() || {}).pending || [];
      if (!quiet(t) && !(await reply.get()).exists){
        // Under the latest message it was handed, which it answers.
        const all = (await talk.collection('messages').get()).docs.filter((d) => d.id !== b.id).sort((x, y) => ms(x.data().at) - ms(y.data().at));
        const parent = replyParent(pending, new Set(all.map((d) => d.id)), all.length ? all[all.length - 1].id : '', talk.id);
        // Its text: what it said after its last step (its answer), not what it said along the way (with the steps, on the card).
        const lastStep = t.parts.map((p) => p.t).lastIndexOf('step');
        const said = (from) => t.parts.slice(from).filter((p) => p.t === 'text').map((p) => p.text.trim()).filter(Boolean).join('\n\n');
        const text = said(lastStep + 1) || said(0);
        const steps = t.parts.filter((p) => p.t === 'step').length;
        await reply.set({ parent, body: (text || (t.state === 'stopped' ? 'Stopped.' : 'Done.') + (steps ? ' (' + steps + ' steps)' : '')).slice(0, 20000),
          name: MODELS[model].name, createdBy: '', at: FieldValue.serverTimestamp(), source: 'build', viaAgent: false, votes: {}, parts: t.parts, state: t.state, model });
      }
      // Answered (or nothing was needed of it: "—").
      if (pending.length){
        await markTalk(talk, pending, model, 'done');
        await ref.update({ pending: FieldValue.arrayRemove(...pending) });
      }
    }
    await ref.update({ seenAt: Date.now() });
    return {};
  }

  // Its changes: a commit on the session's branch, and a draft pull request the first time.
  async function publish({ ref, s }, b){
    const bad = badFiles(b.files);
    if (bad) throw no(422, bad);
    if (!/^[0-9a-f]{40}$/.test(String(b.base || ''))) throw no(400, 'On which commit?');
    const c = (await ref.parent.parent.get()).data() || {}, pid = ref.path.split('/')[1], cardId = ref.path.split('/')[3];
    const ws = (await db.doc('projectWorkspaces/' + pid).get()).data() || {};
    const url = projectPageUrl(ws.cardId || pid, ws.boardId) + '&tab=work&card=' + encodeURIComponent(cardId);
    const name = MODELS[s.model].name, title = String(b.title || c.title || 'A change').replace(/\s+/g, ' ').trim().slice(0, 120);
    const tree = [];
    for (const f of b.files) tree.push({ path: f.path, mode: f.mode || '100644', type: 'blob', sha: f.content === null ? null : (await githubApp('POST', base + '/git/blobs', { content: f.content, encoding: 'base64' })).sha });
    const parent = await githubApp('GET', base + '/git/commits/' + b.base);
    const made = await githubApp('POST', base + '/git/trees', { base_tree: parent.tree.sha, tree });
    const commit = await githubApp('POST', base + '/git/commits', { message: title + '\n\nWritten by ' + name + ', with people at BOLD, on BOLD.OS.', tree: made.sha, parents: [b.base] });
    try {
      if (s.pr) await githubApp('PATCH', base + '/git/refs/heads/' + s.branch, { sha: commit.sha, force: false });
      else await githubApp('POST', base + '/git/refs', { ref: 'refs/heads/' + s.branch, sha: commit.sha }).catch((err) => {
        if (err.status !== 422) throw err;   // made before, when opening the pull request failed
        return githubApp('PATCH', base + '/git/refs/heads/' + s.branch, { sha: commit.sha, force: true });
      });
    } catch (err){ if (err.status === 422) throw no(409, 'Somebody else changed the branch on GitHub.'); throw err; }
    const body = prBody(b.body, name, url);
    let pr = s.pr, note = '';
    if (!pr){
      const r = await githubApp('POST', base + '/pulls', { title, head: s.branch, base: 'main', body, draft: true });
      pr = { number: r.number, url: r.html_url };
      await ref.update({ pr, commit: commit.sha, seenAt: Date.now() });
      // On the card too, so the board shows them as one.
      const links = c.links || [];
      if (links.length < 10) await ref.parent.parent.update({ links: links.concat([{ type: 'pr', ref: (GITHUB_ORG + '/' + REPO + '#' + r.number).toLowerCase(), url: r.html_url, label: ('#' + r.number + ': ' + title).slice(0, 200) }]) });
      note = 'Opened pull request [#' + pr.number + '](' + pr.url + '), with a [preview](https://' + GITHUB_ORG + '.github.io/' + REPO + '/pr-' + pr.number + '/) in a few minutes.';
    } else {
      if (b.body) await githubApp('PATCH', base + '/pulls/' + pr.number, { body });
      await ref.update({ commit: commit.sha, seenAt: Date.now() });
      note = 'Updated pull request [#' + pr.number + '](' + pr.url + ').';
    }
    return { base: commit.sha, pr: pr.number, note };
  }

  // Nobody's said anything for a while: the machine stops, unless somebody just did.
  async function doze({ ref }){
    return db.runTransaction(async (tx) => {
      const s = (await tx.get(ref)).data() || {};
      if (s.kick || (await fresh(ref, s)).length) return { stay: true };
      tx.update(ref, { state: 'asleep', seenAt: Date.now() });
      return {};
    });
  }

  async function failed({ ref, s }, b){
    await markTalk(talkOf(ref), s.pending, s.model, 'failed', (MODELS[s.model] ? MODELS[s.model].name : 'It') + ' stopped: write again to start it.');
    await ref.update({ state: 'failed', error: String(b.error || 'It stopped.').slice(0, 500), pending: [] });
    logger.error('build: a run failed', { run: s.run, error: String(b.error || '').slice(0, 500) });
    return {};
  }

  const buildRunner = onRequest({ invoker: 'public', secrets: [GITHUB_APP], timeoutSeconds: 120, memory: '512MiB', concurrency: 40 }, async (req, res) => {
    try {
      if (req.method !== 'POST') throw no(405, 'POST.');
      const b = req.body || {};
      if (b.op === 'hello') { res.json(await hello(b)); return; }
      const ops = { next, turn, publish, doze, failed }, does = Object.prototype.hasOwnProperty.call(ops, String(b.op)) ? ops[b.op] : null;
      if (!does) throw no(400, 'What to do?');
      res.json(await does(await runOf(req), b));
    } catch (err){
      if (!err.status || err.status >= 500) logger.error('buildRunner failed', { error: String(err && err.stack || err) });
      // An error from GitHub has its own status: told apart from ours, which the machine acts on.
      const ours = [400, 401, 405, 409, 410, 422].indexOf(err.status) >= 0;
      res.status(ours ? err.status : 502).json({ error: ours ? err.message : 'It didn’t work: try again.' });
    }
  });

  // ---- The models ----

  // /buildModel/<model>/v1/…: to that model, with its key. The answer streams back as it comes.
  const buildModel = onRequest({ invoker: 'public', secrets, timeoutSeconds: 1800, memory: '512MiB', concurrency: 40 }, async (req, res) => {
    let run;
    const m = /^(?:\/buildModel)?\/(\w+)(\/v1\/[\w/]+)$/.exec(String(req.path || '')), model = m && Object.prototype.hasOwnProperty.call(MODELS, m[1]) ? MODELS[m[1]] : null;
    try {
      run = await runOf(req);
      if (req.method !== 'POST' || !model || model.off || model.paths.indexOf(m[2]) < 0) throw no(404, 'No such model.');
      if (model.paid && (((await dayRef().get()).data() || {}).paid || 0) >= (await limits()).paidTokensADay) throw no(400, model.name + ' has reached today’s limit for the lab: choose Jude.');
    } catch (err){
      res.status(err.status || 500).json({ error: { type: 'invalid_request_error', message: err.status ? err.message : 'It didn’t work.' } });
      return;
    }
    // Jude: how hard it thinks for this step (effortFor), and its usage at the end of a stream (to log it, below).
    const level = m[1] === 'sofya' ? effortFor(req.body, run.s.effort) : '';
    const extra = m[1] === 'sofya' ? Object.assign(require('./sofya').effortFor(level), req.body && req.body.stream ? { stream_options: Object.assign({}, req.body.stream_options, { include_usage: true }) } : {}) : {};
    let to;
    try { to = m[1] === 'sofya' ? await sofyaEndpoint() : { url: 'https://' + model.host + m[2], model: model.model, key: await keys[m[1]]() }; }
    catch (err){ logger.error('buildModel: no endpoint', { model: m[1], error: err.message }); res.status(502).json({ error: { type: 'api_error', message: model.name + ' didn’t answer.' } }); return; }
    const body = Buffer.from(JSON.stringify(Object.assign({}, req.body, { model: to.model }, extra))), key = to.key, at = new URL(to.url);
    const t0 = Date.now();
    const headers = { 'content-type': 'application/json', 'content-length': body.length, accept: req.get('accept') || '*/*' };
    if (m[1] === 'claude'){
      headers['x-api-key'] = key;
      headers['anthropic-version'] = req.get('anthropic-version') || '2023-06-01';
      if (req.get('anthropic-beta')) headers['anthropic-beta'] = req.get('anthropic-beta');
    } else headers.authorization = 'Bearer ' + key;
    let seen = '';
    await new Promise((done) => {
      const up = request({ host: at.hostname, port: at.port || 443, path: at.pathname + at.search, method: 'POST', headers }, (ans) => {
        res.status(ans.statusCode);
        res.set('content-type', ans.headers['content-type'] || 'application/json');
        ans.on('data', (x) => { seen = seen.length > 8000 ? seen.slice(0, 4000) + (seen.slice(4000) + x).slice(-4000) : seen + x; res.write(x); });
        ans.on('end', () => { res.end(); done(); });
        ans.on('error', () => { res.end(); done(); });
      });
      up.on('error', (err) => {
        logger.warn('buildModel: a model didn’t answer', { model: m[1], error: err.message });
        if (!res.headersSent) res.status(502).json({ error: { type: 'api_error', message: model.name + ' didn’t answer.' } }); else res.end();
        done();
      });
      res.on('close', () => { up.destroy(); done(); });
      up.end(body);
    });
    // What each Jude step cost: the effort sent, how long, and its tokens (thinking among them), as its server says.
    // No content: only numbers.
    if (level) {
      const num = (k) => { const all = seen.match(new RegExp('"' + k + '"\\s*:\\s*(\\d+)', 'g')) || []; return all.length ? Number(all[all.length - 1].replace(/\D+/g, '')) : null; };
      logger.info('buildModel: a Jude step', { run: run.id, effort: level, sent: JSON.parse(body.toString()).reasoning_effort || (level === 'off' ? 'off' : ''), ms: Date.now() - t0,
        thinking: num('reasoning_tokens'), out: num('completion_tokens'), in: num('prompt_tokens') });
    }
    if (model.paid){
      const n = tokensIn(seen);
      if (n) await db.runTransaction(async (tx) => { const t = (await tx.get(dayRef())).data() || {}; tx.set(dayRef(), { paid: (t.paid || 0) + n }, { merge: true }); });
    }
  });

  // ---- The conversation ----

  // A message in a card's conversation wakes its agent, if it's being built and asleep (an awake one
  // reads it itself). Not once its pull request is merged or closed: Build this starts it again.
  const onBuildTalk = onDocumentCreated({ document: 'conversations/{cid}/messages/{mid}', secrets: [GITHUB_APP] }, async (event) => {
    const d = event.data && event.data.data();
    if (!/^cm-card-/.test(event.params.cid) || !d || d.source !== 'site') return;
    const c = /^card\/([\w-]+)\/([\w-]+)$/.exec(String((((await db.doc('conversations/' + event.params.cid).get()).data() || {}).from || {}).on || ''));
    if (!c) return;
    const ref = sessionRef(c[1], c[2]), s = (await ref.get()).data();
    if (!s) return;
    // For another agent it tags (agent-tags.js), not this one.
    const asked = agentsTagged(d.body);
    if (asked.length && asked.indexOf(s.model) < 0) return;
    // Its machine takes a while to start: the message says so meanwhile, until it's handed over (next).
    const starting = () => MODELS[s.model] && markTalk(db.doc('conversations/' + event.params.cid), [event.params.mid], s.model, 'starting');
    if (awake(s, Date.now())) { if (s.state === 'starting') await starting(); return; }
    try {
      if (s.pr && (await githubApp('GET', base + '/pulls/' + s.pr.number)).state !== 'open') return;
      await starting();
      await wake(ref);
    } catch (err){
      logger.warn('onBuildTalk: waking it failed', { error: String(err && err.message || err) });
      await ref.update({ state: 'failed', error: String(err && err.message || 'It couldn’t start: tag it again.').slice(0, 300) }).catch(() => {});
      if (MODELS[s.model]) await markTalk(db.doc('conversations/' + event.params.cid), [event.params.mid], s.model, 'failed', MODELS[s.model].name + ' couldn’t start: write again.');
    }
  });

  return { buildSession, buildRunner, buildModel, onBuildTalk, startBuildForCard };
};
Object.assign(module.exports, { MODELS, effortFor, quiet, plain, replyParent, awake, badFile, badFiles, prBody, cleanTurn, tokensIn, sha });
