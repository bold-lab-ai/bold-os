'use strict';

// Which embedding model works out what's similar (functions/embeddings.js): its address, model and key, set by PIs and
// admins in Settings › BOLD Agent (settings-embed.js). DEFAULTS, Sofya's server with its own key, until they set one.
// apiKeys/embeddings (firestore.rules: no client reads or writes it): { url, model, enc, last4, by, at }; enc: the key,
// sealed as the lab's others are (api-keys.js). It never comes back, only its last four characters.
const { seal, open, master } = require('./api-keys')._internal;

const DEFAULTS = { url: 'https://llm.bold-lab.ai/v1/embeddings', model: 'Qwen/Qwen3-Embedding-4B' };
const OWN = new URL(DEFAULTS.url).origin, AAD = 'embeddings', TIMEOUT_MS = 90000;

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
// Texts' vectors from an OpenAI-compatible endpoint → { ok, status, json }. Never follows a redirect: the key goes nowhere else.
async function post(e, input){
  const r = await fetch(e.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: Object.assign({ 'Content-Type': 'application/json' }, e.key ? { Authorization: 'Bearer ' + e.key } : {}), body: JSON.stringify({ model: e.model, input }) });
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => ({})) };
}
// Pure: the vectors in an answer, in the order asked for, or null if they aren't all there.
function vectorsIn(r, n){
  const d = ((r.json || {}).data || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0)).map((x) => x && x.embedding);
  return r.ok && d.length === n && d.every((v) => Array.isArray(v) && v.length > 1 && v.every(Number.isFinite)) ? d : null;
}

module.exports = function({ db, secret, ownKey, HttpsError, logger, ask = post, now = () => Date.now() }){
  const doc = db.collection('apiKeys').doc('embeddings');
  const bad = (msg) => new HttpsError('invalid-argument', msg);
  const saved = async () => { const s = await doc.get(); return (s.exists && s.data()) || null; };
  // Sofya's server's own key goes to that server only.
  const keyOf = (s) => s && s.enc ? open(master(secret()), s.enc, AAD) : new URL((s || DEFAULTS).url).origin === OWN ? ownKey() : '';

  // What's asked now → { url, model, key }.
  async function endpoint(){ const s = await saved(); return { url: (s || DEFAULTS).url, model: (s || DEFAULTS).model, key: keyOf(s) }; }
  const shown = (s) => Object.assign({ ready: !!master(secret()), custom: !!s, url: (s || DEFAULTS).url, model: (s || DEFAULTS).model, own: OWN }, s ? { last4: s.last4 || '', by: s.by, at: s.at } : {});

  // What a PI or admin does (embedEndpoint in index.js checks they are one) → how it now is. Saved only once it has answered.
  async function run(data, by){
    const d = data || {};
    if (d.action === 'reset') { await doc.delete(); logger.info('embedEndpoint: reset', { by }); return shown(null); }
    const was = await saved();
    if (d.action === 'get') return shown(was);
    if (d.action !== 'set') throw bad('Unknown action.');
    const a = addressOf(d.url), model = String(d.model || '').trim(), key = typeof d.key === 'string' ? d.key.trim() : '';
    if (a.error) throw bad(a.error);
    if (!/^[\x21-\x7e]{1,200}$/.test(model)) throw bad('Which model? Its name as the server has it, like ' + DEFAULTS.model + '.');
    if (key && !/^[\x21-\x7e]{8,400}$/.test(key)) throw bad('That doesn’t look like an API key.');
    const next = { url: a.url, model, by, at: now() }, origin = new URL(a.url).origin;
    if (key) {
      const m = master(secret());
      if (!m) throw new HttpsError('failed-precondition', 'Keys can’t be saved yet: the server’s API_KEYS_SECRET isn’t set.');
      Object.assign(next, { enc: seal(m, key, AAD), last4: key.slice(-4) });
    } else if (was && was.enc && new URL(was.url).origin === origin) Object.assign(next, { enc: was.enc, last4: was.last4 });   // a saved key stays with its server
    else if (origin !== OWN) throw bad('Add the API key for ' + new URL(a.url).host + '.');
    let r;
    try { r = await ask({ url: next.url, model, key: key || keyOf(next) }, ['BOLD']); }
    catch (err){ logger.warn('embedEndpoint: no answer', { error: String((err && err.message) || err).slice(0, 200) }); throw bad('Not saved: that address didn’t answer.'); }
    const v = vectorsIn(r, 1);
    if (!v) throw bad('Not saved: ' + (r.status === 401 || r.status === 403 ? 'the key was refused (' + r.status + ').' : r.status === 404 ? 'there’s no such address or model there (404).' : r.ok ? 'it answered, but not with an embedding.' : 'it answered ' + r.status + '.'));
    await doc.set(next);
    logger.info('embedEndpoint: set', { by, host: new URL(a.url).host, model });
    return Object.assign(shown(next), { size: v[0].length });
  }
  return { endpoint, run };
};
Object.assign(module.exports, { DEFAULTS, addressOf, post, vectorsIn });
