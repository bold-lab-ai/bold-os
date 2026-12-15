'use strict';

// Where BOLD.OS's own models answer: for completions (Sofya: letters, answers, interviews, builds; sofya.js, build.js)
// and for embeddings (where things go on Network's Graph; embeddings.js). Each one's address, model and key, set by PIs and admins in
// Settings › BOLD Agent (settings-endpoints.js); until then KINDS' own, Sofya's server. The key for that server is Sofya's, among
// the API keys (api-keys.js, ownKey); one is kept here only for another server.
// apiKeys/{completions,embeddings} (firestore.rules: no client reads or writes it): { url, model, enc, last4, by, at };
// enc: the key, sealed as the lab's others are (api-keys.js). It never comes back, only its last four characters.
const { seal, open, master } = require('./api-keys')._internal;

const TIMEOUT_MS = 90000;
// try: the least that shows it works; works: whether an answer is one.
const KINDS = {
  completions: { url: 'https://llm.bold-lab.ai/v1/chat/completions', model: 'Qwen/Qwen3.8-27B-FP8', what: 'a completion',
    try: { messages: [{ role: 'user', content: 'Say OK.' }], max_tokens: 16 }, works: (r) => !!(r.ok && r.json && Array.isArray(r.json.choices) && r.json.choices[0] && r.json.choices[0].message) },
  embeddings: { url: 'https://llm.bold-lab.ai/v1/embeddings', model: 'Qwen/Qwen3-Embedding-4B', what: 'an embedding',
    try: { input: ['BOLD'] }, works: (r) => !!vectorsIn(r, 1) },
};
const OWN = new URL(KINDS.completions.url).origin;

// Pure: an address → as it's kept, or { error }. Only a public https one: the server calls it.
function addressOf(raw){
  let u;
  try { u = new URL(String(raw || '').trim()); } catch (e){ return { error: 'That isn’t an address: it starts with https://.' }; }
  if (u.protocol !== 'https:') return { error: 'The address has to start with https://.' };
  if (u.username || u.password) return { error: 'Leave the key out of the address.' };
  const h = u.hostname.replace(/\.$/, '');
  if (h.indexOf('.') < 0 || /^[\d.]+$/.test(h) || h[0] === '[' || /\.(internal|local|localhost)$/.test(h)) return { error: 'The address has to be a public one, with a domain name.' };
  u.hash = '';
  return { url: u.href };
}
// What an OpenAI-compatible endpoint answers → { ok, status, json }. Never follows a redirect: the key goes nowhere else.
async function post(e, body){
  const r = await fetch(e.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: Object.assign({ 'Content-Type': 'application/json' }, e.key ? { Authorization: 'Bearer ' + e.key } : {}), body: JSON.stringify(Object.assign({ model: e.model }, body)) });
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => ({})) };
}
// Pure: the vectors in an answer, in the order asked for, or null if they aren't all there.
function vectorsIn(r, n){
  const d = ((r.json || {}).data || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0)).map((x) => x && x.embedding);
  return r.ok && d.length === n && d.every((v) => Array.isArray(v) && v.length > 1 && v.every(Number.isFinite)) ? d : null;
}

module.exports = function({ db, secret, ownKey, HttpsError, logger, ask = post, now = () => Date.now() }){
  const doc = (kind) => db.collection('apiKeys').doc(kind);
  const bad = (msg) => new HttpsError('invalid-argument', msg);
  const saved = async (kind) => { const s = await doc(kind).get(); return (s.exists && s.data()) || null; };
  // Sofya's key goes to Sofya's server only.
  const keyOf = async (kind, s) => s && s.enc ? open(master(secret()), s.enc, kind) : new URL((s || KINDS[kind]).url).origin === OWN ? await ownKey() : '';

  // What's asked now → { url, model, key }.
  async function endpoint(kind){ const s = await saved(kind), x = s || KINDS[kind]; return { url: x.url, model: x.model, key: await keyOf(kind, s) }; }
  const shown = (kind, s) => Object.assign({ ready: !!master(secret()), custom: !!s, url: (s || KINDS[kind]).url, model: (s || KINDS[kind]).model, own: OWN }, s ? { last4: s.last4 || '', by: s.by, at: s.at } : {});

  // What a PI or admin does to one, `kind` (modelEndpoints in index.js checks they are one) → how it now is. Saved only once it has answered.
  async function run(data, by){
    const d = data || {}, kind = d.kind;
    if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) throw bad('Completions or embeddings?');
    const K = KINDS[kind];
    if (d.action === 'reset') { await doc(kind).delete(); logger.info('modelEndpoints: reset', { kind, by }); return shown(kind, null); }
    const was = await saved(kind);
    if (d.action === 'get') return shown(kind, was);
    if (d.action !== 'set') throw bad('Unknown action.');
    const a = addressOf(d.url), model = String(d.model || '').trim(), key = typeof d.key === 'string' ? d.key.trim() : '';
    if (a.error) throw bad(a.error);
    if (!/^[\x21-\x7e]{1,200}$/.test(model)) throw bad('Which model? Its name as the server has it, like ' + K.model + '.');
    if (key && !/^[\x21-\x7e]{8,400}$/.test(key)) throw bad('That doesn’t look like an API key.');
    const next = { url: a.url, model, by, at: now() }, origin = new URL(a.url).origin;
    if (key && origin === OWN) throw bad('That’s Sofya’s server: its key goes under API keys.');
    if (key) {
      const m = master(secret());
      if (!m) throw new HttpsError('failed-precondition', 'Keys can’t be saved yet: the server’s API_KEYS_SECRET isn’t set.');
      Object.assign(next, { enc: seal(m, key, kind), last4: key.slice(-4) });
    } else if (origin !== OWN && was && was.enc && new URL(was.url).origin === origin) Object.assign(next, { enc: was.enc, last4: was.last4 });   // a saved key stays with its server
    else if (origin !== OWN) throw bad('Add the API key for ' + new URL(a.url).host + '.');
    let r;
    try { r = await ask({ url: next.url, model, key: key || await keyOf(kind, next) }, K.try); }
    catch (err){ logger.warn('modelEndpoints: no answer', { kind, error: String((err && err.message) || err).slice(0, 200) }); throw bad('Not saved: that address didn’t answer.'); }
    if (!K.works(r)) throw bad('Not saved: ' + (r.status === 401 || r.status === 403 ? 'the key was refused (' + r.status + ').' : r.status === 404 ? 'there’s no such address or model there (404).' : r.ok ? 'it answered, but not with ' + K.what + '.' : 'it answered ' + r.status + '.'));
    await doc(kind).set(next);
    logger.info('modelEndpoints: set', { kind, by, host: new URL(a.url).host, model });
    return shown(kind, next);
  }
  return { endpoint, run };
};
Object.assign(module.exports, { KINDS, addressOf, post, vectorsIn });
