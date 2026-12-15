const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPair, SignJWT } = require('../functions/node_modules/jose');
const keycloak = require('../functions/keycloak');
const api = require('../functions/api');

const email = 'reader@example.test';
function app(options = {}){
  const records = new Map(), logs = [];
  const doc = id => ({
    id, get: async () => ({ id, exists: records.has(id), data: () => records.get(id) }),
    update: async fields => records.set(id, { ...records.get(id), ...fields }),
    delete: async () => records.delete(id)
  });
  const db = {
    collection(name){
      if (name === 'apiTokens') return { doc, where: () => ({ get: async () => ({
        docs: await Promise.all([...records.keys()].map(id => doc(id).get()))
      }) }) };
      if (name === 'apiLog') return { add: async row => logs.push(row) };
      if (name === 'people') return {
        where: (_, op, value) => ({ limit: () => ({ get: async () => ({
          empty: value !== email, docs: [{ data: () => ({ email, name: 'Reader' }) }]
        }) }) }), get: async () => ({ docs: [] })
      };
      if (name === 'handbook') return { doc: () => ({ get: async () => ({ exists: false }) }) };
      throw Error('Unexpected collection ' + name);
    },
    runTransaction: fn => fn({ get: ref => ref.get(), set: (ref, data) => records.set(ref.id, data), update: (ref, data) => ref.update(data) })
  };
  const handlers = api({
    db, onCall: (...args) => args.at(-1), onRequest: (_, f) => f, callerEmail: r => r.email,
    access: { can: async (_, page) => page !== 'tools' }, isFullWrite: async () => false,
    HttpsError: class extends Error {}, logger: console, ...options
  });
  async function send(token, body = { jsonrpc: '2.0', method: 'ping', id: 1 }, path = '/mcp', method = 'POST'){
    const res = {
      headers: {}, code: 200, set(k, v){ this.headers[k] = v; return this; },
      status(n){ this.code = n; return this; }, json(v){ this.body = v; }, send(v){ this.body = v; }, end(){}
    };
    await handlers.boldApi({ method, path, get: k => k === 'authorization' && token ? 'Bearer ' + token : '', body }, res);
    return res;
  }
  return { send, records, logs, manage: (data, owner = email) => handlers.apiTokens({ email: owner, data }) };
}

test('Sofya can make successive MCP requests and uses the ordinary agent rate limit', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const token = await new SignJWT({ azp: 'open-webui', email, email_verified: true })
    .setProtectedHeader({ alg: 'RS256' }).setIssuer(keycloak.ISSUER).setExpirationTime('5m').sign(privateKey);
  const { send, records } = app({ sofyaKeys: publicKey });
  assert.equal((await send(token)).code, 200);
  assert.equal((await send(token)).code, 200);
  const row = [...records.values()][0];
  assert.equal(row.count, 2);
  row.count = 60;
  assert.equal((await send(token)).code, 429);
});
