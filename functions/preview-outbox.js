'use strict';

// Nothing leaves a pull request's preview (docs/PREVIEWS.md). Its functions hold no secrets and run as
// an account that only reaches the copies of the database; this is the second lock, and what lets
// their code carry on: every fetch is kept in the copy's `outbox` collection instead of being made.
// Slack's are answered by slack-outbox.js, which is installed over this one.
// install({ write }): write(entry) keeps one.
const SECRET = /token|secret|password|assertion|authorization|api[_-]?key|credential/i;

// A request's body as it may be kept: no credentials, not too long.
function safeBody(body){
  if (body === undefined || body === null) return '';
  if (body instanceof URLSearchParams) body = body.toString();
  if (typeof body !== 'string') return '[not text]';
  return SECRET.test(body) ? '[left out: may hold a credential]' : body.slice(0, 4000);
}
function reply(status, data){
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
// Pure: the pretended answer. Something sent: accepted, with an id. Something asked for: not reached.
function answer(method, url){
  const u = new URL(url);
  if (u.hostname === 'oauth2.googleapis.com') return { status: 200, data: { access_token: 'preview', expires_in: 3600, token_type: 'Bearer' } };
  // An LLM: there's no sensible pretended answer.
  if (/(^|\.)anthropic\.com$/.test(u.hostname)) return { status: 503, data: { error: { message: 'A preview doesn’t reach ' + u.hostname + '.' } } };
  if (method === 'GET' || method === 'HEAD') return { status: 503, data: { error: { message: 'A preview doesn’t reach ' + u.hostname + '.' } } };
  return { status: 200, data: { ok: true, id: 'preview' } };
}
function install({ write }){
  global.fetch = async function(input, init){
    const url = String((input && input.url) || input), method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    const u = new URL(url), a = answer(method, url);
    try { await write({ method, host: u.hostname, path: u.pathname, body: safeBody(init && init.body), answered: a.status, at: Date.now() }); }
    catch (err){ /* Keeping it failed: still don't make it. */ }
    return reply(a.status, a.data);
  };
}
module.exports = { install, answer, safeBody };
