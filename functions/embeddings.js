'use strict';
// What everything on BOLD.OS is about, as vectors (2026-12-13), for what's similar on Network › Graph.
//
// Each night between 2 and 4 (embedNightly), each thing the graph shows that's new or has changed is put into words
// (contextOf: its title, description and discussion) and given a vector by the embedding model on Sofya's server, kept in
// embeddings/{key} { thing, model, hash, vec, at }, which only the server reads; what's gone or no longer open goes. Only
// what's open to everyone who sees its page is ever sent. A person has no words and none is kept: what they're about is
// worked out when it's asked for, from what they made and took part in (alikeOf), never from what they viewed.
//
// It waits for the server to have an embedding model (one with "embed" in its name), and for a PI or admin to start it
// once (embedNow, on Network): what's sent to Sofya's server may be logged for training (sofya.js). meta/embeddings
// { on, state: waiting | working | done | failed, model, things, left, error, at, doneAt, by } says how it stands.
const crypto = require('crypto');

const BASE = 'https://llm.bold-lab.ai/v1';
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

module.exports = function({ db, logger, onCall, onSchedule, HttpsError, signedInEmail, isFullWrite, contents, key, secrets, http }){
  const state = () => db.doc('meta/embeddings'), col = () => db.collection('embeddings');
  const ask = http || (async (path, body) => {
    const r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(90000),
      headers: { Authorization: 'Bearer ' + (await key()), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { ok: r.ok, status: r.status, json: await r.json().catch(() => ({})) };
  });

  // The server's embedding model, or '' while it has none.
  async function modelNow(){
    const r = await ask('/models');
    if (!r.ok) throw new Error('Sofya’s server answered ' + r.status);
    const m = ((r.json || {}).data || []).map((x) => String((x && x.id) || '')).filter((id) => /embed/i.test(id))[0];
    return m || '';
  }
  // Texts → their vectors, in order. One that's too long for the model is tried shorter, by itself; null if even that fails.
  async function vectors(model, texts){
    const some = async (list) => {
      const r = await ask('/embeddings', { model, input: list });
      const d = ((r.json || {}).data || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0)).map((x) => x && x.embedding);
      if (r.ok && d.length === list.length && d.every((v) => Array.isArray(v) && v.length > 1 && v.every(Number.isFinite))) return d;
      const err = new Error('The embedding model answered ' + r.status);
      err.theirs = !(r.status === 400 || r.status === 413 || r.status === 422);
      throw err;
    };
    try { return await some(texts); }
    catch (err){
      if (err.theirs) throw err;
      const out = [];
      for (const t of texts) out.push(await some([t.slice(0, SHORT_CHARS)]).then((v) => v[0], (e) => { if (e.theirs) throw e; return null; }));
      return out;
    }
  }

  // What's new or changed given its vector, what's gone taken away, for as long as `ms` allows; what's left, next time.
  async function work(ms){
    const until = Date.now() + ms, say = (x) => state().set(Object.assign({ at: Date.now(), error: '' }, x), { merge: true });
    try {
      const model = await modelNow();
      if (!model) { await say({ state: 'waiting' }); return { state: 'waiting' }; }
      const [texts, kept] = await Promise.all([contents(), col().select('thing', 'hash').get()]), have = {};
      const gone = kept.docs.filter((s) => !texts[s.data().thing]);
      kept.docs.forEach((s) => { have[s.data().thing] = s.data().hash; });
      for (let i = 0; i < gone.length; i += 400) { const b = db.batch(); gone.slice(i, i + 400).forEach((s) => b.delete(s.ref)); await b.commit(); }
      const todo = Object.keys(texts).filter((t) => have[t] !== hashOf(model, texts[t]));
      let done = 0;
      while (done < todo.length && Date.now() < until) {
        const some = todo.slice(done, done + BATCH), vs = await vectors(model, some.map((t) => texts[t])), b = db.batch();
        some.forEach((t, i) => { if (vs[i]) b.set(col().doc(encodeURIComponent(t)), { thing: t, model, hash: hashOf(model, texts[t]), vec: pack(vs[i]), at: Date.now() }); });
        await b.commit();
        done += some.length;
      }
      const out = { state: done < todo.length ? 'working' : 'done', model, things: Object.keys(texts).length, left: todo.length - done };
      await say(Object.assign({}, out, out.left ? {} : { doneAt: Date.now() }));
      return out;
    } catch (err){
      const error = String((err && err.message) || err).slice(0, 300);
      logger.error('Embeddings failed', { error });
      await say({ state: 'failed', error });
      return { state: 'failed', error };
    }
  }

  // From 2 to 4 each night, every 20 minutes until it's all done.
  const embedNightly = onSchedule({ schedule: '*/20 2-3 * * *', timeZone: 'Europe/London', timeoutSeconds: 540, memory: '1GiB', secrets }, async () => {
    const s = (await state().get()).data() || {};
    if (!s.on || (s.doneAt && Date.now() - s.doneAt < 3 * 3600 * 1000)) return;
    await work(BUDGET_MS);
  });
  // embedNow() → how it stands: a first run, or one before tonight's. Once it has found a model, every night after too.
  const embedNow = onCall({ timeoutSeconds: 540, memory: '1GiB', secrets }, async (request) => {
    const email = signedInEmail(request);
    if (!(await isFullWrite(email))) throw new HttpsError('permission-denied', 'Only PIs and admins can do this.');
    const r = await work(BUDGET_MS);
    if (r.state === 'working' || r.state === 'done') await state().set({ on: true, by: email }, { merge: true });
    return r;
  });
  return { embedNightly, embedNow, work };
};
Object.assign(module.exports, { contextOf, alikeOf, pack, unpack, hashOf, plain });
