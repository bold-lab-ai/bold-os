const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPair, SignJWT } = require('../functions/node_modules/jose');
const keycloak = require('../functions/keycloak');
const api = require('../functions/api');

const email = 'reader@example.test';
function app(options = {}){
  const records = new Map(), logs = [], members = new Set([email]), deleted = new Map();
  const doc = id => ({
    id, get: async () => ({ id, exists: records.has(id), data: () => records.get(id) }),
    set: async fields => records.set(id, fields),
    update: async fields => records.set(id, { ...records.get(id), ...fields }),
    delete: async () => records.delete(id)
  });
  const db = {
    collection(name){
      if (name === 'members') return { doc: id => ({ get: async () => ({ exists: members.has(id) }) }) };
      if (name === 'deletedOAuthGrants') return { doc: id => ({
        get: async () => ({ exists: deleted.has(id), data: () => deleted.get(id) }),
        delete: () => deleted.delete(id)
      }) };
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
    runTransaction: fn => fn({ get: ref => ref.get(), delete: ref => ref.delete(), set: (ref, data) => records.set(ref.id, data), update: (ref, data) => ref.update(data) })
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
  return { send, records, logs, members, deleted, manage: (data, owner = email) => handlers.apiTokens({ email: owner, data }) };
}

test('Sofya can make successive MCP requests and uses the ordinary agent rate limit', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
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

const oauth = require('../functions/mcp-oauth');
const mcpEnv = { BOLD_MCP_CLIENTS: 'chatgpt-demo, second-demo' };
const rpc = (method, params) => ({ jsonrpc: '2.0', method, id: 1, params });
const signed = generateKeyPair('RS256');
async function issue(extra = {}, key){
  const payload = { iss: oauth.ISSUER, typ: 'Bearer', sub: 'account-1', azp: 'chatgpt-demo',
    aud: [oauth.RESOURCE, 'account'], scope: 'openid email bold.read', email, email_verified: true,
    exp: Math.floor(Date.now() / 1000) + 300, ...extra };
  return new SignJWT(payload).setProtectedHeader({ alg: 'RS256' }).setIssuedAt().sign(key || (await signed).privateKey);
}
async function enabled(options){
  return app({ mcpEnv, mcpKeys: (await signed).publicKey, ...options });
}

test('discovery advertises the canonical resource, the lab issuer and a read-only challenge', async () => {
  const { send, manage } = await enabled();
  const res = await send();
  assert.equal(res.code, 401);
  const challenge = res.headers['WWW-Authenticate'];
  assert.match(challenge, /scope="bold.read"/);
  assert.doesNotMatch(challenge, /error=|bold.write/);
  const url = new URL(challenge.match(/resource_metadata="([^"]+)"/)[1]);
  assert.equal(url.origin, new URL(oauth.RESOURCE).origin);
  const meta = await send(null, null, url.pathname.replace('/boldApi', ''), 'GET');
  assert.equal(meta.code, 200);
  assert.equal(meta.body.resource, oauth.RESOURCE);
  assert.deepEqual(meta.body.authorization_servers, [oauth.ISSUER]);
  assert.deepEqual(meta.body.scopes_supported, ['bold.read', 'bold.write']);
  assert.equal((await manage({ action: 'list' })).oauth, true);
  assert.equal((await send(null, null, '/v1/list_skills', 'GET')).headers['WWW-Authenticate'], 'Bearer realm="BOLD.OS"');
});

test('disabled by default, with no change to personal token creation, use and revocation', async () => {
  const { send, manage } = await enabled({ mcpEnv: {} });
  assert.equal(oauth.configure({ BOLD_MCP_CLIENTS: 'open-webui' }), null);
  assert.equal((await manage({ action: 'list' })).oauth, false);
  assert.equal((await send(await issue())).code, 401);
  assert.equal((await send()).headers['WWW-Authenticate'], 'Bearer realm="BOLD.OS"');
  const personal = await manage({ action: 'create', label: 'Local test' });
  assert.equal((await send(personal.token)).code, 200);
  await manage({ action: 'revoke', id: personal.id });
  assert.equal((await send(personal.token)).code, 401);
});

test('only signed, current MCP access tokens for a registered client and verified member work on /mcp', async () => {
  const { send, records } = await enabled();
  for (const claims of [
    { iss: 'https://other.invalid' }, { aud: 'account' }, { azp: 'another' }, { azp: 'open-webui' },
    { email_verified: false }, { email_verified: undefined }, { exp: 1 }, { exp: undefined },
    { typ: 'ID' }, { sub: '' }, { sub: undefined }
  ]){
    const res = await send(await issue(claims));
    assert.equal(res.code, 401, JSON.stringify(claims));
    assert.match(res.headers['WWW-Authenticate'], /error="invalid_token"/);
  }
  const other = await generateKeyPair('RS256');
  assert.equal((await send(await issue({}, other.privateKey))).code, 401);
  assert.equal((await send(await issue(), null, '/v1/list_skills', 'GET')).code, 401);
  const scope = await send(await issue({ scope: 'bold.write' }));
  assert.equal(scope.code, 403);
  assert.match(scope.headers['WWW-Authenticate'], /insufficient_scope/);
  assert.equal((await send(await issue({ email: 'unknown@example.test' }))).code, 403);
  assert.equal(records.size, 0);
});

test('consent and local approval are both required, per client, on listing and calling tools', async () => {
  const { send, records, manage, logs } = await enabled({
    isFullWrite: async actor => actor === 'admin', tellPerson: async () => {}, tellStaff: async () => {},
    slackText: String, linkedTitle: String, joinPageUrl: () => 'requests.html'
  });
  const reader = await issue(), writer = await issue({ scope: 'bold.read bold.write' });
  const tools = async token => (await send(token, rpc('tools/list'))).body.result.tools.map(t => t.name);
  const action = rpc('tools/call', { name: 'projects', arguments: { action: 'join' } });
  assert.equal((await send(reader, rpc('initialize', {}))).body.result.serverInfo.name, 'bold-os');
  assert.ok((await tools(reader)).includes('list_projects'));
  assert.ok(!(await tools(writer)).includes('projects'));
  assert.equal((await send(writer, action)).body.result.isError, true);
  assert.equal(records.size, 1);
  const id = [...records.keys()][0];
  await manage({ action: 'askAct', id });
  await manage({ action: 'decideAct', id, accept: true }, 'admin');
  assert.ok((await tools(writer)).includes('projects'));
  assert.ok(!(await tools(reader)).includes('projects'));
  const step = await send(reader, action);
  assert.equal(step.code, 403);
  assert.match(step.headers['WWW-Authenticate'], /scope="bold.read bold.write".*insufficient_scope/);
  assert.ok(!(await tools(await issue({ azp: 'second-demo', scope: 'bold.read bold.write' }))).includes('projects'));
  assert.equal(records.size, 2);
  assert.equal(logs.length, 0);
  assert.ok(!JSON.stringify([...records]).includes(reader));
  await manage({ action: 'stopAct', id });
  assert.ok(!(await tools(writer)).includes('projects'));
});

test('refresh cannot restore revoked access, and restoration never restores write approval', async () => {
  const { send, records, manage } = await enabled({ isFullWrite: async actor => actor === 'admin' });
  assert.equal((await send(await issue())).code, 200);
  const id = [...records.keys()][0];
  const next = await issue({ jti: 'refreshed' });
  records.get(id).write = true;
  await manage({ action: 'revoke', id });
  assert.equal((await send(next)).code, 403);
  assert.equal((await manage({ action: 'list' })).tokens[0].canRestore, true);
  await assert.rejects(manage({ action: 'restoreOAuth', id }, 'different'));
  await manage({ action: 'restoreOAuth', id });
  assert.equal((await send(next)).code, 200);
  assert.equal(records.get(id).write, false);
  await manage({ action: 'revoke', id }, 'admin');
  await manage({ action: 'revoke', id });
  await assert.rejects(manage({ action: 'restoreOAuth', id }));
  assert.equal((await send(next)).code, 403);
});

test('a later admin revocation overrides the owner and cannot be downgraded', async () => {
  const { send, manage, records } = await enabled({ isFullWrite: async actor => actor === 'admin' });
  assert.equal((await send(await issue())).code, 200);
  const [id] = records.keys();
  for (const actor of [email, 'admin', email, 'admin']) await manage({ action: 'revoke', id }, actor);
  assert.equal((await manage({ action: 'list' })).tokens[0].canRestore, false);
  await assert.rejects(manage({ action: 'restoreOAuth', id }));
  assert.equal((await send(await issue())).code, 403);
});

test('roster membership alone cannot create a grant after profile deletion', async () => {
  const { send, records, members, deleted, manage } = await enabled();
  const token = await issue();
  assert.equal((await send(token)).code, 200);
  const [id] = records.keys();
  members.clear();
  records.clear();
  deleted.set(id, { adminRevoked: false });
  assert.equal((await send(token)).code, 403);
  assert.equal((await send(await issue({ azp: 'second-demo' }))).code, 403);
  assert.equal(records.size, 0);
  members.add(email);
  assert.equal((await send(await issue())).code, 403);
  assert.equal(deleted.size, 0);
  await manage({ action: 'restoreOAuth', id });
  assert.equal((await send(token)).code, 200);
  assert.equal(records.get(id).write, false);
});
