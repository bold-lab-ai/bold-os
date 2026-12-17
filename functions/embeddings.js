'use strict';
// What everything on BOLD.OS is about, as vectors (2026-12-13), for where everything goes on Network › Graph.
//
// Each night between 2 and 4 (embedNightly), each thing the graph shows that's new or has changed is put into words
// (contextOf: its title, description and discussion) and given a vector by the lab's embedding model (endpoints.js), kept in
// embeddings/{key} { thing, model, hash, vec, at }, which only the server reads; what's gone or no longer open goes. Only
// what's open to everyone who sees its page is ever sent. A person has no words and none is kept: what they're about is
// worked out when it's asked for, from what they made and took part in (places.js peopleAt), never from what they viewed.
// Once all have one, where each goes on the map is worked out from them (places.js placesOf), kept in meta/embeddingPlaces
// { from, json: { thing: [x, y] }, maps: { perplexity: { thing: [x, y, z] } }, at }.
//
// It waits for a PI or admin to start it once (embedNow, on Network): what's sent to Sofya's server may be logged for
// training (sofya.js). meta/embeddings { on, state: working | done | failed, model, things, left, error, at, doneAt, by } says how it stands.
const crypto = require('crypto');

const { post, vectorsIn } = require('./endpoints');
const { placesOf, PERPLEXITIES } = require('./places');

const MAX_CHARS = 8000, SHORT_CHARS = 1500, BATCH = 16, BUDGET_MS = 7 * 60 * 1000;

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

module.exports = function({ db, logger, onCall, onSchedule, HttpsError, signedInEmail, isFullWrite, contents, endpoint, secrets, ask = post }){
  const state = () => db.doc('meta/embeddings'), col = () => db.collection('embeddings');
  // Texts → their vectors, in order. One that's too long for the model is tried shorter, by itself; null if even that fails.
  async function vectors(to, texts){
    const some = async (list) => {
      const r = await ask(to, { input: list }), d = vectorsIn(r, list.length);
      if (d) return d;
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

  // Where each goes, again if anything changed, from where it was unless another model says so.
  async function place(from, texts, changed){
    const ref = db.doc('meta/embeddingPlaces'), was = (await ref.get()).data() || {}, same = was.from === from, had = same ? JSON.parse(was.maps || '{}') : {}, flat = same && was.json ? JSON.parse(was.json) : null;
    if (!changed && flat && PERPLEXITIES.every((p) => had[p])) return;
    const vecs = {};
    (await col().get()).docs.forEach((s) => { const d = s.data(); if (texts[d.thing] && d.hash === hashOf(from, texts[d.thing])) vecs[d.thing] = unpack(d.vec); });
    const maps = {}, stays = (m) => m && !changed;
    let like = null;
    PERPLEXITIES.forEach((p) => { like = maps[p] = stays(had[p]) ? had[p] : placesOf(vecs, { was: had[p], dims: 3, perplexity: p, like }); });
    await ref.set({ from, json: JSON.stringify(stays(flat) ? flat : placesOf(vecs, { was: flat })), maps: JSON.stringify(maps), at: Date.now() });
  }

  // What's new or changed given its vector, what's gone taken away, for as long as `ms` allows; what's left, next time.
  async function work(ms){
    const until = Date.now() + ms, say = (x) => state().set(Object.assign({ at: Date.now(), error: '' }, x), { merge: true });
    try {
      const to = await endpoint(), model = to.model, from = to.url + '\n' + model;   // another endpoint's vectors can't be compared
      const [texts, kept] = await Promise.all([contents(), col().select('thing', 'hash').get()]), have = {};
      const gone = kept.docs.filter((s) => !texts[s.data().thing]);
      kept.docs.forEach((s) => { have[s.data().thing] = s.data().hash; });
      for (let i = 0; i < gone.length; i += 400) { const b = db.batch(); gone.slice(i, i + 400).forEach((s) => b.delete(s.ref)); await b.commit(); }
      const todo = Object.keys(texts).filter((t) => have[t] !== hashOf(from, texts[t]));
      let done = 0;
      while (done < todo.length && Date.now() < until) {
        const some = todo.slice(done, done + BATCH), vs = await vectors(to, some.map((t) => texts[t])), b = db.batch();
        if (!done && some.length > 1 && !vs.some(Boolean)) throw new Error('The embedding model refused everything it was sent');   // a wrong model's name, say
        some.forEach((t, i) => { if (vs[i]) b.set(col().doc(encodeURIComponent(t)), { thing: t, model, hash: hashOf(from, texts[t]), vec: pack(vs[i]), at: Date.now() }); });
        await b.commit();
        done += some.length;
      }
      if (done >= todo.length) await place(from, texts, todo.length || gone.length);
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
  // embedNow() → how it stands: a first run, or one before tonight's. Once it has worked, every night after too.
  const embedNow = onCall({ timeoutSeconds: 540, memory: '1GiB', secrets }, async (request) => {
    const email = signedInEmail(request);
    if (!(await isFullWrite(email))) throw new HttpsError('permission-denied', 'Only PIs and admins can do this.');
    const r = await work(BUDGET_MS);
    if (r.state === 'working' || r.state === 'done') await state().set({ on: true, by: email }, { merge: true });
    return r;
  });
  return { embedNightly, embedNow, work };
};
Object.assign(module.exports, { contextOf, pack, unpack, hashOf, plain });
