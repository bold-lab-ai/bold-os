'use strict';
// What everything on BOLD.OS is about, as vectors (2026-12-13), for what's similar on Network › Graph.
//
// Each night between 2 and 4 (embedNightly), each thing the graph shows that's new or has changed is put into words
// (contextOf: its title, description and discussion) and given a vector by the lab's embedding model (endpoints.js), kept in
// embeddings/{key} { thing, model, hash, vec, at }, which only the server reads; what's gone or no longer open goes. Only
// what's open to everyone who sees its page is ever sent. A person has no words and none is kept: what they're about is
// worked out when it's asked for, from what they made and took part in (alikeOf), never from what they viewed.
//
// It waits for a PI or admin to start it once (embedNow, on Network): what's sent to Sofya's server may be logged for
// training (sofya.js). meta/embeddings { on, state: working | done | failed, model, things, left, error, at, doneAt, by } says how it stands.
const crypto = require('crypto');

const { post, vectorsIn } = require('./endpoints');

const MAX_CHARS = 8000, SHORT_CHARS = 1500, BATCH = 16, BUDGET_MS = 7 * 60 * 1000;
// Similar: how many each is joined to, and how close they must be (their cosine, once what all of them share is taken out).
const NEAREST = 4, CLOSE = 0.35;
// How much of somebody is what they made, and what they only took part in or used.
const WEIGHT = { made: 3, did: 1, used: 1 };

// What says what a thing is about, whatever its type. Not `name` where that's whoever wrote it (a conversation).
const FIELDS = ['abstractText', 'abstract', 'description', 'summary', 'objective', 'significance', 'difficulties', 'existing_solutions', 'task_kind', 'text', 'gpus', 'gpuModel', 'access', 'rules', 'body', 'keywords'];

// Pure: text without what isn't words: images, addresses, emails, tags.
function plain(s){
  return String(s || '').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]{1,200}>/g, ' ').replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, ' ').replace(/[#*_`>|]+/g, ' ').replace(/\s+/g, ' ').trim();
}
// Pure: a thing's documents (a project's record, its card and its workspace; a conversation and its replies' text) → its words.
function contextOf(type, docs, replies){
  const out = [], seen = new Set();
  const add = (v) => { const t = plain(Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(', ') : typeof v === 'string' ? v : ''); if (t && !seen.has(t)) { seen.add(t); out.push(t); } };
  docs.filter(Boolean).forEach((d) => {
    add(d.title || d.label || (type === 'conversation' ? '' : d.name));
    FIELDS.forEach((f) => add(d[f]));
    (Array.isArray(d.parts) ? d.parts : []).forEach((p) => { if (p) { add(p.title); add(p.body); } });
  });
  (replies || []).forEach(add);
  return out.join('\n').slice(0, MAX_CHARS);
}
const hashOf = (model, text) => crypto.createHash('sha1').update(model + '\n' + text).digest('hex');

// Pure: a vector ↔ the bytes it's kept as, its length taken out.
function unit(v){ let n = 0; for (let i = 0; i < v.length; i++) n += v[i] * v[i]; n = Math.sqrt(n) || 1; return Float32Array.from(v, (x) => x / n); }
function pack(v){ const u = unit(v); return Buffer.from(u.buffer, u.byteOffset, u.byteLength); }
function unpack(b){ const c = new Uint8Array(b); return new Float32Array(c.buffer, 0, Math.floor(c.byteLength / 4)); }
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

// Pure: what's similar and not joined already. vecs: { thing: its vector }; people: graphOf's [[email, thing, rel, …]]; links:
// its [[thing, thing, …]] → [[a, b, how close]], a and b things or emails, each its NEAREST at most.
function alikeOf(vecs, people, links){
  const things = Object.keys(vecs);
  if (things.length < 3) return [];
  // What they all share (they're all a lab's) says nothing of which are alike.
  const size = vecs[things[0]].length, mean = new Float32Array(size), at = {}, joined = new Set();
  things.forEach((t) => { for (let i = 0; i < size; i++) mean[i] += vecs[t][i] / things.length; });
  things.forEach((t) => { at[t] = unit(vecs[t].map((x, i) => x - mean[i])); });
  const key = (a, b) => a < b ? a + ' ' + b : b + ' ' + a, sums = {};
  links.forEach((l) => joined.add(key(l[0], l[1])));
  people.forEach((p) => {
    joined.add(key(p[0], p[1]));
    if (!WEIGHT[p[2]] || !at[p[1]]) return;
    const s = sums[p[0]] = sums[p[0]] || { v: new Float32Array(size), things: new Set() };
    s.things.add(p[1]);
    for (let i = 0; i < size; i++) s.v[i] += at[p[1]][i] * WEIGHT[p[2]];
  });
  // Somebody with one thing is only that thing.
  Object.keys(sums).forEach((e) => { if (sums[e].things.size > 1) at[e] = unit(sums[e].v); });
  const all = Object.keys(at), near = {};
  all.forEach((a) => { near[a] = []; });
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j], c = dot(at[a], at[b]);
    if (c < CLOSE || joined.has(key(a, b))) continue;
    near[a].push([b, c]); near[b].push([a, c]);
  }
  const out = {};
  all.forEach((a) => near[a].sort((p, q) => q[1] - p[1]).slice(0, NEAREST).forEach((n) => { out[key(a, n[0])] = [a, n[0], Math.round(n[1] * 100) / 100]; }));
  return Object.keys(out).map((k) => out[k]);
}

module.exports = function({ db, logger, onCall, onSchedule, HttpsError, signedInEmail, isFullWrite, contents, endpoint, secrets, ask = post }){
  const state = () => db.doc('meta/embeddings'), col = () => db.collection('embeddings');
  // Only an input error warrants trying individual texts. A timeout, broken response
  // or other endpoint failure stops the run, including during individual requests.
  async function vectors(to, texts){
    const request = async list => {
      const r = await ask(to, { input: list });
      if ([400, 413, 422].includes(r.status)) return { status: r.status };
      const data = vectorsIn(r, list.length);
      if (!data) throw new Error('The embedding model answered ' + r.status + ' without usable vectors.');
      return { data };
    };
    const batch = await request(texts);
    if (batch.data) return batch;
    const data = [];
    try {
      for (const t of texts) {
        // A single short text was already tried on its own.
        const one = texts.length === 1 && t.length <= SHORT_CHARS ? batch : await request([t.slice(0, SHORT_CHARS)]);
        data.push(one.data ? one.data[0] : null);
      }
    } catch (error) {
      // The caller commits earlier successes before reporting the endpoint error.
      return { data, error };
    }
    return { data, status: batch.status };
  }

  // What's new or changed given its vector, what's gone taken away, for as long as `ms` allows; what's left, next time.
  async function work(ms, startedBy){
    const until = Date.now() + ms, say = (x) => state().set(Object.assign({ at: Date.now(), error: '' }, x), { merge: true });
    let saved = 0, pending;
    async function finish(result){
      // The confirmation covers nightly work. A partial first run can make progress
      // even when one text failed. Never switch off a schedule on a later failure.
      const enable = startedBy && (saved > 0 || result.state === 'done' || result.state === 'working');
      await say({ ...result, doneAt: result.state === 'done' ? Date.now() : null,
        ...(enable ? { on: true, by: startedBy } : {}) });
      if (startedBy) result.on = !!enable || !!(await state().get()).data()?.on;
      return result;
    }
    try {
      const to = await endpoint(), model = to.model, from = to.url + '\n' + model;   // another endpoint's vectors can't be compared
      const [texts, kept] = await Promise.all([contents(), col().select('thing', 'hash').get()]), have = {};
      const gone = kept.docs.filter((s) => !texts[s.data().thing]);
      kept.docs.forEach((s) => { have[s.data().thing] = s.data().hash; });
      for (let i = 0; i < gone.length; i += 400) { const b = db.batch(); gone.slice(i, i + 400).forEach((s) => b.delete(s.ref)); await b.commit(); }
      const todo = Object.keys(texts).filter((t) => have[t] !== hashOf(from, texts[t]));
      pending = todo.length;
      let tried = 0, rejected = 0, stopped = '';
      while (tried < todo.length && Date.now() < until) {
        const some = todo.slice(tried, tried + BATCH);
        const { data: vs, status, error } = await vectors(to, some.map(t => texts[t]));
        const count = vs.filter(Boolean).length;
        if (!error && !count && some.length > 1) {
          // A bad model or endpoint can reject every input. Don't fan out over the corpus.
          stopped = 'The embedding model rejected an entire batch (HTTP ' + status + ').';
          break;
        }
        if (count) {
          const b = db.batch();
          some.forEach((t, i) => { if (vs[i]) b.set(col().doc(encodeURIComponent(t)), { thing: t, model, hash: hashOf(from, texts[t]), vec: pack(vs[i]), at: Date.now() }); });
          await b.commit();
          saved += count;
        }
        if (error) throw error;
        tried += some.length;
        rejected += some.length - count;
      }
      const left = todo.length - saved;
      const out = { state: (stopped || rejected) ? 'failed' : left ? 'working' : 'done', model, things: Object.keys(texts).length, left };
      if (stopped) out.error = stopped;
      else if (rejected) out.error = 'The embedding model refused ' + rejected + (rejected === 1 ? ' text.' : ' texts.');
      return finish(out);
    } catch (err){
      const error = String((err && err.message) || err).slice(0, 300);
      logger.error('Embeddings failed', { error });
      return finish({ state: 'failed', error, left: pending === undefined ? null : pending - saved });
    }
  }

  // From 2 to 4 each night, every 20 minutes until it's all done.
  const embedNightly = onSchedule({ schedule: '*/20 2-3 * * *', timeZone: 'Europe/London', timeoutSeconds: 540, memory: '1GiB', secrets }, async () => {
    const s = (await state().get()).data() || {};
    if (!s.on || (s.doneAt && Date.now() - s.doneAt < 3 * 3600 * 1000)) return;
    await work(BUDGET_MS);
  });
  // embedNow() → how it stands: a first run, or one before tonight's. Once it has worked, every night after too.
  const embedNow = onCall({ timeoutSeconds: 540, memory: '1GiB', secrets }, async (request) => {
    const email = signedInEmail(request);
    if (!(await isFullWrite(email))) throw new HttpsError('permission-denied', 'Only PIs and admins can do this.');
    return work(BUDGET_MS, email);
  });
  return { embedNightly, embedNow, work };
};
Object.assign(module.exports, { contextOf, alikeOf, pack, unpack, hashOf, plain });
