'use strict';
// BOLD.OS is the resource server. Only a configured lab Keycloak issues access tokens.
// Use the public URL, never request headers, for the audience and discovery links.
const ISSUER = 'https://keycloak.bold-lab.ai/realms/bold';
const BASE = 'https://europe-west2-bold-d7ff2.cloudfunctions.net/boldApi';
const RESOURCE = BASE + '/mcp';
const PATH = '/.well-known/oauth-protected-resource/mcp';
const READ = 'bold.read', WRITE = 'bold.write';

function configure(env = process.env, keys){
  const clients = (env.BOLD_MCP_CLIENTS || '').split(',').map(s => s.trim()).filter(Boolean);
  // The issuer alone doesn't grant access. Enable only pre-registered client IDs.
  if (!clients.length || clients.some(id => !/^[a-zA-Z0-9_.-]{1,60}$/.test(id) || id === 'open-webui')) return null;
  const metadata = { resource: RESOURCE, resource_name: 'BOLD.OS', authorization_servers: [ISSUER],
    bearer_methods_supported: ['header'], scopes_supported: [READ, WRITE] };
  function challenge(error, write){
    return 'Bearer resource_metadata="' + BASE + PATH + '", scope="' + (write ? READ + ' ' + WRITE : READ) + '"' +
      (error ? ', error="' + error + '"' : '');
  }

  async function verify(token){
    const { jwtVerify, createRemoteJWKSet } = require('jose');
    if (!keys) keys = createRemoteJWKSet(new URL(ISSUER + '/protocol/openid-connect/certs'), { cacheMaxAge: 600000 });
    const { payload: p } = await jwtVerify(token, keys, { issuer: ISSUER, audience: RESOURCE, algorithms: ['RS256'],
      requiredClaims: ['sub', 'exp', 'iat', 'azp'], clockTolerance: 30 });
    if (p.typ !== 'Bearer' || !clients.includes(p.azp) || typeof p.sub !== 'string' || !p.sub.trim() ||
        p.email_verified !== true || typeof p.email !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(p.email))
      throw new Error('Invalid MCP identity');
    const scopes = typeof p.scope === 'string' ? p.scope.split(/\s+/) : [];
    return { client: p.azp, subject: p.sub, email: p.email.toLowerCase(), issuer: ISSUER,
      read: scopes.includes(READ), write: scopes.includes(WRITE) };
  }
  return { metadata, challenge, verify };
}

// Unverified claims only select the verifier. Never choose an issuer or a key URL from them.
// A token for this audience must never fall back to Sofya, including when OAuth is disabled.
function forMcp(token){
  const p = require('jose').decodeJwt(token);
  return p.iss === ISSUER || [p.aud].flat().includes(RESOURCE);
}
module.exports = { configure, forMcp, RESOURCE, PATH, ISSUER };
