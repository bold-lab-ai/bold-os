'use strict';

// Build sessions (docs/BUILD.md): a card on BOLD.OS's own board, built by an AI agent in a chat on the card's page.
// - buildSession (callable): what people do: start, say, stop, model, ready.
// - buildRunner (HTTP): what the agent's machine does (.github/workflows/build.yml, scripts/build/runner.mjs): asks for
//   what people said, sends what the agent says and does, and its changes. They're committed here, as the BOLD.OS
//   GitHub App, so the machine can't write to GitHub.
// - buildModel (HTTP): the models, for the agent's machine: the keys are added here, so it never has them.
// A session: projectWorkspaces/{pid}/work/{card}/build/session, its chat in its messages/; people read it
// (firestore.rules) and only this writes it. A machine's run: buildRuns/{id}, which nobody reads: its one-time start
// code, swapped for a token that works for that session alone, while it's that session's run.
const crypto = require('node:crypto');
const https = require('node:https');

const REPO = 'bold-os';
const MODELS = {
  sofya: { name: 'Sofya', model: 'Qwen/Qwen3.8-27B-FP8', host: 'llm.bold-lab.ai', paths: ['/v1/chat/completions'] },
  // Not yet: needs a working ANTHROPIC_API_KEY (then take `off` out here and in build-session.js).
  claude: { name: 'Claude', model: 'claude-opus-5-5', host: 'api.anthropic.com', paths: ['/v1/messages'], paid: true, off: true },
  // Not yet: needs the GPT_BOLD secret.
  gpt: { name: 'GPT', model: '', host: 'api.openai.com', paths: ['/v1/responses'], paid: true, off: true },
};
// settings/build changes these.
const LIMITS = { startsADay: 10, runsADay: 60, paidTokensADay: 4000000 };
const ALIVE = 90000, STARTING = 8 * 60000, NONCE = 20 * 60000, RUN = 6 * 3600000, WAIT = 20000;
const MAX_TEXT = 10000, MAX_FILES = 150, MAX_BYTES = 6000000, MAX_TURN = 700000;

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

// Pure: the tokens a paid model says an answer used (the largest it gave of each kind: streams repeat them).
function tokensIn(text){
  const most = {}, re = /"(input_tokens|output_tokens|cache_creation_input_tokens)"\s*:\s*(\d+)/g;
  let m;
  while ((m = re.exec(text))) most[m[1]] = Math.max(most[m[1]] || 0, Number(m[2]));
  return Object.values(most).reduce((a, b) => a + b, 0);
}

module.exports = function({ db, onCall, onRequest, HttpsError, logger, callerEmail, access, requireSeesProject, githubApp, GITHUB_APP, GITHUB_ORG, keys, secrets, projectPageUrl, nameOf, request, sleep }){
  request = request || https.request;
  sleep = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const base = '/repos/' + GITHUB_ORG + '/' + REPO;
  const sessionRef = (pid, card) => db.doc('projectWorkspaces/' + pid + '/work/' + card + '/build/session');
  const day = () => new Date().toISOString().slice(0, 10);
  const limits = async () => Object.assign({}, LIMITS, (await db.doc('settings/build').get()).data() || {});
  const dayRef = () => db.doc('buildDays/' + day());

  // ---- People ----

  async function say(ref, m){
    await ref.collection('messages').add(Object.assign({ at: Date.now() }, m));
  }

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
    const text = String(d.text || '').trim();
    if (text.length > MAX_TEXT) throw new HttpsError('invalid-argument', 'That’s too long: at most ' + MAX_TEXT + ' characters.');
    const modelOf = () => { const m = MODELS[d.model]; if (!m || m.off || !Object.prototype.hasOwnProperty.call(MODELS, d.model)) throw new HttpsError('invalid-argument', 'That model isn’t available.'); return d.model; };
    const s = (await ref.get()).data();
    // What was built is merged or closed: that chat's done, and another can start.
    const over = async () => {
      if (!s || !s.pr) return false;
      const pr = await githubApp('GET', base + '/pulls/' + s.pr.number);
      return pr.state !== 'open';
    };

    if (action === 'start'){
      const model = modelOf(), now = Date.now(), max = await limits();
      if (s && !(await over())) throw new HttpsError('already-exists', 'It’s being built already.');
      await db.runTransaction(async (tx) => {
        const [fresh, today] = [(await tx.get(ref)).data(), (await tx.get(dayRef())).data() || {}];
        if ((fresh && fresh.at) !== (s && s.at)) throw new HttpsError('already-exists', 'It’s being built already.');
        if ((today.starts || 0) >= max.startsADay) throw new HttpsError('resource-exhausted', 'That’s today’s limit for the whole lab (' + max.startsADay + ' cards): try again tomorrow.');
        tx.set(dayRef(), { starts: (today.starts || 0) + 1 }, { merge: true });
        tx.set(ref, { at: now, by, model, state: 'asleep', seenAt: now, stop: false, error: '', branch: 'build/' + card.toLowerCase().slice(0, 40) + '-' + now.toString(36), pr: null, round: ((fresh && fresh.round) || 0) + 1 });
        if (c.column === 'todo') tx.update(cardRef, { column: 'doing', movedAt: now, updatedAt: now, updatedBy: email });
      });
      await say(ref, { role: 'person', kind: 'start', by, text, taken: false, round: ((s && s.round) || 0) + 1 });
      await wake(ref);
      return {};
    }
    if (!s) throw new HttpsError('failed-precondition', 'It isn’t being built: press Build this.');
    if (action === 'say'){
      if (!text) throw new HttpsError('invalid-argument', 'Say something first.');
      if (!awake(s, Date.now()) && await over()) throw new HttpsError('failed-precondition', 'Its pull request was merged or closed: press Build this to start again.');
      await say(ref, { role: 'person', by, text, taken: false, round: s.round });
      await wake(ref);
    } else if (action === 'stop') await ref.update({ stop: true });
    else if (action === 'model') await ref.update({ model: modelOf() });
    else if (action === 'ready'){
      if (!s.pr) throw new HttpsError('failed-precondition', 'It has no pull request yet.');
      const pr = await githubApp('GET', base + '/pulls/' + s.pr.number);
      if (pr.state !== 'open') throw new HttpsError('failed-precondition', 'Its pull request was merged or closed.');
      if (pr.draft){
        const r = await githubApp('POST', '/graphql', { query: 'mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}', variables: { id: pr.node_id } });
        if (r && r.errors){ logger.error('buildSession: ready failed', { error: r.errors[0] && r.errors[0].message }); throw new HttpsError('unavailable', 'GitHub said no: open the pull request and press Ready for review there.'); }
      }
      await ref.update({ ready: true });
      await say(ref, { role: 'note', by, text: 'Marked ready for review.', round: s.round });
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
    const said = (await ref.collection('messages').orderBy('at').get()).docs.map((x) => x.data()).filter((m) => m.round === s.round && m.taken !== false);
    const history = said.map((m) => m.role === 'person' ? m.by.name + ': ' + (m.text || '(Build this.)')
      : m.role === 'agent' ? 'You: ' + (m.parts || []).filter((p) => p.t === 'text').map((p) => p.text).join('\n') : '').filter(Boolean).join('\n\n').slice(-60000);
    await ref.update({ state: 'working', seenAt: Date.now() });
    return { token: id + '.' + secret, card: { title: c.title || '', text: String(c.notes || '').slice(0, 20000) }, history, branch: s.pr ? s.branch : '' };
  }

  // What people have said since, waiting up to WAIT for something. `busy`: the agent's working.
  async function next({ ref }, b){
    const until = Date.now() + WAIT;
    for (;;) {
      const s = (await ref.get()).data() || {};
      const fresh = await ref.collection('messages').where('taken', '==', false).get();
      const stop = !!s.stop;
      if (fresh.size || stop || Date.now() >= until){
        const batch = db.batch(), busy = b.busy || fresh.size;
        fresh.docs.forEach((d) => batch.update(d.ref, { taken: true }));
        batch.update(ref, { state: busy ? 'working' : 'waiting', seenAt: Date.now(), stop: false });
        await batch.commit();
        return { messages: fresh.docs.map((d) => d.data()).sort((x, y) => x.at - y.at).map((m) => ({ name: m.by.name, text: m.text || '', start: m.kind === 'start' })), model: s.model, stop };
      }
      await sleep(1000);
    }
  }

  async function turn({ ref, s }, b){
    if (!/^[\w-]{4,60}$/.test(String(b.id || ''))) throw no(400, 'Which turn?');
    const t = cleanTurn(b), at = Number(b.at) || Date.now();
    await ref.collection('messages').doc(b.id).set(Object.assign(t, { role: 'agent', model: Object.keys(MODELS).indexOf(b.model) >= 0 ? b.model : s.model, at, round: s.round }));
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
    let pr = s.pr;
    if (!pr){
      const r = await githubApp('POST', base + '/pulls', { title, head: s.branch, base: 'main', body, draft: true });
      pr = { number: r.number, url: r.html_url };
      await ref.update({ pr, commit: commit.sha, seenAt: Date.now() });
      // On the card too, so the board shows them as one.
      const links = c.links || [];
      if (links.length < 10) await ref.parent.parent.update({ links: links.concat([{ type: 'pr', ref: (GITHUB_ORG + '/' + REPO + '#' + r.number).toLowerCase(), url: r.html_url, label: ('#' + r.number + ': ' + title).slice(0, 200) }]) });
      await say(ref, { role: 'note', text: 'Opened pull request [#' + pr.number + '](' + pr.url + ').', round: s.round });
    } else {
      if (b.body) await githubApp('PATCH', base + '/pulls/' + pr.number, { body });
      await ref.update({ commit: commit.sha, seenAt: Date.now() });
      await say(ref, { role: 'note', text: 'Updated pull request [#' + pr.number + '](' + pr.url + ').', round: s.round });
    }
    return { base: commit.sha, pr: pr.number };
  }

  // Nobody's said anything for a while: the machine stops, unless somebody just did.
  async function doze({ ref }){
    return db.runTransaction(async (tx) => {
      const fresh = await tx.get(ref.collection('messages').where('taken', '==', false).limit(1));
      if (!fresh.empty) return { stay: true };
      tx.update(ref, { state: 'asleep', seenAt: Date.now() });
      return {};
    });
  }

  async function failed({ ref, s }, b){
    await ref.update({ state: 'failed', error: String(b.error || 'It stopped.').slice(0, 500) });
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
      if (model.paid && (((await dayRef().get()).data() || {}).paid || 0) >= (await limits()).paidTokensADay) throw no(400, model.name + ' has reached today’s limit for the lab: choose Sofya.');
    } catch (err){
      res.status(err.status || 500).json({ error: { type: 'invalid_request_error', message: err.status ? err.message : 'It didn’t work.' } });
      return;
    }
    const body = Buffer.from(JSON.stringify(Object.assign({}, req.body, { model: model.model }))), key = keys[m[1]]();
    const headers = { 'content-type': 'application/json', 'content-length': body.length, accept: req.get('accept') || '*/*' };
    if (m[1] === 'claude'){
      headers['x-api-key'] = key;
      headers['anthropic-version'] = req.get('anthropic-version') || '2023-06-01';
      if (req.get('anthropic-beta')) headers['anthropic-beta'] = req.get('anthropic-beta');
    } else headers.authorization = 'Bearer ' + key;
    let seen = '';
    await new Promise((done) => {
      const up = request({ host: model.host, path: m[2], method: 'POST', headers }, (ans) => {
        res.status(ans.statusCode);
        res.set('content-type', ans.headers['content-type'] || 'application/json');
        ans.on('data', (x) => { if (model.paid) { seen = seen.length > 8000 ? seen.slice(0, 4000) + (seen.slice(4000) + x).slice(-4000) : seen + x; } res.write(x); });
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
    if (model.paid){
      const n = tokensIn(seen);
      if (n) await db.runTransaction(async (tx) => { const t = (await tx.get(dayRef())).data() || {}; tx.set(dayRef(), { paid: (t.paid || 0) + n }, { merge: true }); });
    }
  });

  return { buildSession, buildRunner, buildModel };
};
Object.assign(module.exports, { MODELS, awake, badFile, badFiles, prBody, cleanTurn, tokensIn, sha });
