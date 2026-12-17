'use strict';

// The lab's API keys for Sofya, Claude, GPT and Gemini (Settings › BOLD Agent, settings.html#bold-agent): one for each.
// PIs and admins add, replace and remove them; nobody reads one back, only its last four characters.
// apiKeys/lab (firestore.rules: no client reads or writes it): { keys: { <provider>: { enc, last4, by, at } } }.
// enc: AES-256-GCM under the API_KEYS_SECRET secret (32 bytes, as hex), tied to its provider.
// The code asks for one with keyFor(provider, fallback).
const crypto = require('node:crypto');

const PROVIDERS = ['sofya', 'claude', 'gpt', 'gemini'];
// What BOLD.OS does with each now.
const USES = { sofya: 'Everything Sofya does, and the embeddings, on Sofya’s server', claude: 'Home letters, Talking to BOLD and reviewing the tools proposed for agents' };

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
  sofya: (key) => ['https://llm.bold-lab.ai/v1/models', { authorization: 'Bearer ' + key }],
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
  const doc = db.collection('apiKeys').doc('lab');
  const bad = (msg) => new HttpsError('invalid-argument', msg);

  // The lab's key for a provider, or fallback()'s (the secret from before this page) when there's none.
  async function keyFor(provider, fallback){
    try {
      const snap = await doc.get(), k = snap.exists && (snap.data().keys || {})[provider];
      if (k) return open(master(secret()), k.enc, provider);
    } catch (err){ logger.error('apiKeys: reading a key failed', { provider, error: String((err && err.message) || err) }); }
    return fallback ? fallback() : '';
  }

  async function list(){
    const snap = await doc.get(), saved = (snap.exists && snap.data().keys) || {}, keys = {};
    PROVIDERS.forEach((p) => { const k = saved[p]; if (k) keys[p] = { last4: k.last4, by: k.by, at: k.at }; });
    return { ready: !!master(secret()), uses: USES, keys };
  }
  const providerOf = (p) => { if (PROVIDERS.indexOf(p) < 0) throw bad('Sofya, Claude, GPT or Gemini?'); return p; };

  // What a PI or admin does (apiKeys in index.js checks they are one) → the list, as it now is.
  async function run(data, by){
    const d = data || {};
    let checked;
    if (d.action === 'set') {
      const provider = providerOf(d.provider), key = typeof d.key === 'string' ? d.key.trim() : '';
      if (!/^[\x21-\x7e]{16,400}$/.test(key)) throw bad('That doesn’t look like an API key.');
      const m = master(secret());
      if (!m) throw new HttpsError('failed-precondition', 'Keys can’t be saved yet: the server’s API_KEYS_SECRET isn’t set.');
      checked = await check(provider, key, fetcher);
      if (checked === 'bad') throw bad('The key was refused by its provider: check you copied all of it.');
      await doc.set({ keys: { [provider]: { enc: seal(m, key, provider), last4: key.slice(-4), by, at: now() } } }, { merge: true });
    } else if (d.action === 'remove') {
      const provider = providerOf(d.provider);
      await doc.set({ keys: { [provider]: FieldValue.delete() } }, { merge: true });
    } else if (d.action !== 'list') throw bad('Unknown action.');
    // Who did what, never the key.
    if (d.action !== 'list') logger.info('apiKeys: ' + d.action, { provider: d.provider, by });
    return Object.assign(await list(), checked ? { checked } : {});
  }

  return { keyFor, run };
};
module.exports._internal = { seal, open, master, check, PROVIDERS };
