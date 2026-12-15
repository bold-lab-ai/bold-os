// Exercise the HTTP handler and the grant transaction against the local demo project.
// FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-bold-os node tests/mcp-auth.emulator.cjs
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' || process.env.GCLOUD_PROJECT !== 'demo-bold-os')
  throw Error('Use the local demo-bold-os emulator.');
const admin = require('../functions/node_modules/firebase-admin');
const fromFunctions = require('node:module').createRequire(require.resolve('../functions/package.json'));
const { onRequest } = fromFunctions('firebase-functions/v2/https');
const express = require('../functions/node_modules/express');
const { SignJWT, generateKeyPair } = require('../functions/node_modules/jose');
const { RESOURCE, ISSUER, PATH } = require('../functions/mcp-oauth');
admin.initializeApp({ projectId: 'demo-bold-os' });
const db = admin.firestore();

(async () => {
  const sub = randomUUID(), email = sub + '@example.test';
  const person = db.collection('people').doc(email);
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const issue = () => new SignJWT({ azp: 'demo', typ: 'Bearer', sub, email, email_verified: true, scope: 'bold.read' })
    .setProtectedHeader({ alg: 'RS256' }).setIssuer(ISSUER).setAudience(RESOURCE)
    .setJti(randomUUID()).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const { boldApi, apiTokens } = require('../functions/api')({
    db, admin, secrets: [], onRequest, onCall: (...args) => args.at(-1), callerEmail: () => email, logger: console,
    access: { can: async () => true }, mcpKeys: publicKey, mcpEnv: { BOLD_MCP_CLIENTS: 'demo' }
  });
  const server = express().use(express.json()).use('/boldApi', boldApi).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/boldApi';
  const call = (token, method = 'ping') => fetch(base + '/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { name: 'list_skills', arguments: {} } })
  });
  try {
    const challenge = await call();
    assert.equal(challenge.status, 401);
    assert.ok(challenge.headers.get('www-authenticate').includes(PATH));
    assert.equal((await (await fetch(base + PATH)).json()).resource, RESOURCE);
    await person.set({ name: 'Test', email });
    const first = await issue(), refreshed = await issue();
    const minute = Math.floor(Date.now() / 60000);
    const results = await Promise.all([call(first, 'initialize'), call(refreshed, 'tools/call')]);
    assert.equal((await results[0].json()).result.serverInfo.name, 'bold-os');
    assert.ok((await results[1].json()).result.content[0].text.includes('skills'));
    const { tokens } = await apiTokens({ data: { action: 'list' } });
    assert.equal(tokens.length, 1);
    const id = tokens[0].id;
    const grant = (await db.doc('apiTokens/' + id).get()).data();
    if (grant.minute === minute) assert.equal(grant.count, 2);
    assert.equal(grant.write, false);
    await apiTokens({ data: { action: 'revoke', id } });
    assert.equal((await call(await issue())).status, 403);
    await apiTokens({ data: { action: 'restoreOAuth', id } });
    assert.equal((await call(refreshed)).status, 200);
    console.log('MCP discovery, login, concurrent refresh, read, revoke and restore passed');
  } finally {
    server.close();
    await person.delete();
    for (const name of ['apiTokens', 'apiLog']) {
      const rows = await db.collection(name).where('email', '==', email).get();
      await Promise.all(rows.docs.map(d => d.ref.delete()));
    }
  }
})().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => admin.app().delete());
