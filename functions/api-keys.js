'use strict';

// The lab's API keys for Claude, GPT and Gemini (Settings › API keys, settings.html#api-keys): a set of three for each
// scope (what they're for), so each can have its own spending limit and be replaced alone. PIs and admins add, replace
// and remove them; nobody reads one back, only its last four characters.
// apiKeys/{scope} (firestore.rules: no client reads or writes it): { title, at, keys: { <provider>: { enc, last4, by, at } } }.
// enc: AES-256-GCM under the API_KEYS_SECRET secret (32 bytes, as hex), tied to its scope and provider.
// The code asks for one with keyFor(scope, provider, fallback).
const crypto = require('node:crypto');

const PROVIDERS = ['claude', 'gpt', 'gemini'];
// The scopes the code uses, always there (renamed, never removed). uses: what each key does now, by provider.
const SCOPES = {
  'code-review': { title: 'Code review', uses: { claude: 'Reviews the tools proposed for agents' } },
  'feature-building': { title: 'Feature building', uses: { claude: 'Will build cards on the board, once Claude is switched on there' } },
  general: { title: 'BOLD.OS', uses: { claude: 'Writes home letters and answers Talking to BOLD' } },
};
const MAX_SCOPES = 20;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// The master secret → 32 bytes, or null when it isn't set up (a preview's stand-in, say).
function master(hex){ return /^[0-9a-f]{64}$/i.test(String(hex || '').trim()) ? Buffer.from(String(hex).trim(), 'hex') : null; }
function seal(secret, text, aad){
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', secret, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
function open(secret, enc, aad){
  const b = Buffer.from(String(enc), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', secret, b.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

// Asks the provider whether the key works (listing its models costs nothing): 'ok', 'bad', or 'unknown' when it can't say.
const CHECKS = {
  claude: (key) => ['https://api.anthropic.com/v1/models', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }],
  gpt: (key) => ['https://api.openai.com/v1/models', { authorization: 'Bearer ' + key }],
  gemini: (key) => ['https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { 'x-goog-api-key': key }],
};
async function check(provider, key, fetcher){
  const [url, headers] = CHECKS[provider](key);
  try {
    const r = await fetcher(url, { headers, signal: AbortSignal.timeout(10000) });
    if (r.ok) return 'ok';
    if (r.status === 401) return 'bad';
    // Gemini says a wrong key with a 400.
    if (provider === 'gemini' && r.status === 400 && /API_KEY_INVALID/.test(await r.text())) return 'bad';
  } catch (err){ /* offline, or too slow */ }
  return 'unknown';
}

module.exports = function({ db, secret, FieldValue, HttpsError, logger, fetch: fetcher = globalThis.fetch, now = () => Date.now() }){
  const col = db.collection('apiKeys');
  const bad = (msg) => new HttpsError('invalid-argument', msg);
  const aad = (scope, provider) => scope + '/' + provider;

  // A scope's key for a provider, or fallback()'s (the secret from before this page) when it has none.
  async function keyFor(scope, provider, fallback){
    try {
      const snap = await col.doc(scope).get(), k = snap.exists && (snap.data().keys || {})[provider];
      if (k) return open(master(secret()), k.enc, aad(scope, provider));
    } catch (err){ logger.error('apiKeys: reading a key failed', { scope, provider, error: String((err && err.message) || err) }); }
    return fallback ? fallback() : '';
  }

  async function list(){
    const docs = {};
    (await col.get()).docs.forEach((d) => { docs[d.id] = d.data(); });
    const extra = Object.keys(docs).filter((id) => !own(SCOPES, id)).sort((a, b) => (docs[a].at || 0) - (docs[b].at || 0));
    return { ready: !!master(secret()), scopes: Object.keys(SCOPES).concat(extra).map((id) => {
      const d = docs[id] || {}, fixed = own(SCOPES, id) ? SCOPES[id] : null, keys = {};
      PROVIDERS.forEach((p) => { const k = (d.keys || {})[p]; if (k) keys[p] = { last4: k.last4, by: k.by, at: k.at }; });
      return { id, title: d.title || (fixed && fixed.title) || id, fixed: !!fixed, uses: (fixed && fixed.uses) || {}, keys };
    }) };
  }
  async function scopeOf(id){
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,60}$/.test(id)) throw bad('No such group of keys.');
    const snap = await col.doc(id).get();
    if (!own(SCOPES, id) && !snap.exists) throw new HttpsError('not-found', 'That group of keys is gone: reload the page.');
    return id;
  }
  const providerOf = (p) => { if (PROVIDERS.indexOf(p) < 0) throw bad('Claude, GPT or Gemini?'); return p; };
  function titleOf(t){
    t = String(t || '').trim().replace(/\s+/g, ' ');
    if (!t || t.length > 60) throw bad('Say what they’re for, in at most 60 characters.');
    return t;
  }

  // What a PI or admin does (apiKeys in index.js checks they are one) → the list, as it now is.
  async function run(data, by){
    const d = data || {};
    let checked;
    if (d.action === 'set') {
      const scope = await scopeOf(d.scope), provider = providerOf(d.provider), key = typeof d.key === 'string' ? d.key.trim() : '';
      if (!/^[\x21-\x7e]{16,400}$/.test(key)) throw bad('That doesn’t look like an API key.');
      const m = master(secret());
      if (!m) throw new HttpsError('failed-precondition', 'Keys can’t be saved yet: the server’s API_KEYS_SECRET isn’t set.');
      checked = await check(provider, key, fetcher);
      if (checked === 'bad') throw bad('The key was refused by its provider: check you copied all of it.');
      await col.doc(scope).set({ keys: { [provider]: { enc: seal(m, key, aad(scope, provider)), last4: key.slice(-4), by, at: now() } } }, { merge: true });
    } else if (d.action === 'remove') {
      const scope = await scopeOf(d.scope), provider = providerOf(d.provider);
      await col.doc(scope).set({ keys: { [provider]: FieldValue.delete() } }, { merge: true });
    } else if (d.action === 'addScope') {
      const title = titleOf(d.title), all = (await list()).scopes;
      if (all.length >= MAX_SCOPES) throw bad('That’s the most there can be: remove one first.');
      if (all.some((s) => s.title.toLowerCase() === title.toLowerCase())) throw bad('There’s already one for that.');
      await col.doc('s-' + crypto.randomBytes(6).toString('hex')).set({ title, by, at: now(), keys: {} });
    } else if (d.action === 'renameScope') {
      const id = await scopeOf(d.scope), title = titleOf(d.title);
      if ((await list()).scopes.some((s) => s.id !== id && s.title.toLowerCase() === title.toLowerCase())) throw bad('There’s already one for that.');
      await col.doc(id).set({ title }, { merge: true });
    } else if (d.action === 'removeScope') {
      const id = await scopeOf(d.scope);
      if (own(SCOPES, id)) throw bad('BOLD.OS itself uses these: remove the keys in it instead.');
      await col.doc(id).delete();
    } else if (d.action !== 'list') throw bad('Unknown action.');
    // Who did what, never the key.
    if (d.action !== 'list') logger.info('apiKeys: ' + d.action, { scope: d.scope || '', provider: d.provider || '', by });
    return Object.assign(await list(), checked ? { checked } : {});
  }

  return { keyFor, run };
};
module.exports._internal = { seal, open, master, check, SCOPES, PROVIDERS };
