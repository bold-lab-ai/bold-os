// Exercise the HTTP handler and the grant transaction against the local demo project.
// FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-bold-os node tests/mcp-auth.emulator.cjs
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') || process.env.GCLOUD_PROJECT !== 'demo-bold-os')
  throw Error('Use the local demo-bold-os emulator.');
const admin = require('../functions/node_modules/firebase-admin');
const fromFunctions = require('node:module').createRequire(require.resolve('../functions/package.json'));
const { onRequest } = fromFunctions('firebase-functions/v2/https');
const express = require('../functions/node_modules/express');
const { SignJWT, generateKeyPair } = require('../functions/node_modules/jose');
const { RESOURCE, ISSUER, PATH } = require('../functions/mcp-oauth');
admin.initializeApp({ projectId: 'demo-bold-os' });
const db = admin.firestore();
const { deleteProfileData } = require('../functions/index')._internal;

(async () => {
  const sub = randomUUID(), email = sub + '@example.test';
  const person = db.collection('people').doc(email), member = db.collection('members').doc(email);
  let deleted;
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const issue = () => new SignJWT({ azp: 'demo', typ: 'Bearer', sub, email, email_verified: true, scope: 'bold.read' })
    .setProtectedHeader({ alg: 'RS256' }).setIssuer(ISSUER).setAudience(RESOURCE)
    .setJti(randomUUID()).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const { boldApi, apiTokens } = require('../functions/api')({
    db, admin, secrets: [], onRequest, onCall: (...args) => args.at(-1), callerEmail: r => r.actor || email, logger: console,
    HttpsError: class extends Error {}, isFullWrite: async actor => actor === 'admin',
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
    await member.set({ name: 'Test' });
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
    deleted = db.collection('deletedOAuthGrants').doc(id);
    for (const reason of ['active', 'owner', 'admin', 'adminAfterDeletion']) {
      const adminBlock = reason.startsWith('admin');
      if (reason !== 'active') await apiTokens({ data: { action: 'revoke', id } });
      if (reason === 'admin') await apiTokens({ actor: 'admin', data: { action: 'revoke', id } });
      await deleteProfileData(email, null);
      if (reason === 'adminAfterDeletion') await apiTokens({ actor: 'admin', data: { action: 'revoke', id } });
      assert.deepEqual((await deleted.get()).data(), { adminRevoked: adminBlock });
      assert.equal((await db.doc('apiTokens/' + id).get()).exists, false);
      assert.equal((await call(first)).status, 403);
      await member.set({ name: 'Test' });
      assert.equal((await call(await issue())).status, 403);
      assert.equal((await deleted.get()).exists, false);
      const restore = () => apiTokens({ data: { action: 'restoreOAuth', id } });
      if (adminBlock) await assert.rejects(restore());
      else await restore();
      assert.equal((await call(refreshed)).status, adminBlock ? 403 : 200);
      if (reason === 'admin') {
        // Start the independent deletion race with a new test grant.
        await db.doc('apiTokens/' + id).delete();
        assert.equal((await call(first)).status, 200);
      }
    }
    console.log('MCP login, refresh, revoke, profile deletion, rejoining and admin precedence passed');
  } finally {
    server.close();
    await person.delete();
    await member.delete();
    if (deleted) await deleted.delete();
    for (const name of ['apiTokens', 'apiLog']) {
      const rows = await db.collection(name).where('email', '==', email).get();
      await Promise.all(rows.docs.map(d => d.ref.delete()));
    }
  }
})().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => admin.app().delete());
