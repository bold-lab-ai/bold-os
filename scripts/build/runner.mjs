// Runs one build session's agent (docs/BUILD.md; .github/workflows/build.yml): OpenCode on a copy of the code, as a
// user of its own that can't do anything else, between BOLD.OS (functions/build.js buildRunner), which says what
// people say, and the models, through it too (buildModel), so there are no keys here. Nothing of the chat is printed:
// GitHub's logs of a public repository are public.
// Environment: BUILD_SERVER (the functions' address), BUILD_DIR (the agent's copy), BUILD_AS (the command that runs
// another as the agent's user, as JSON), BUILD_EVENT (GitHub's event, with the one-time start code).
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const here = path.dirname(new URL(import.meta.url).pathname);
const SERVER = process.env.BUILD_SERVER, DIR = process.env.BUILD_DIR, AS = JSON.parse(process.env.BUILD_AS || '[]');
const OPENCODE = process.env.BUILD_OPENCODE || 'opencode';
const IDLE = Number(process.env.BUILD_IDLE || 30 * 60000), LONGEST = 5 * 3600000;
const MODELS = { sofya: 'Qwen/Qwen3.8-27B-FP8', claude: 'claude-opus-5-5' };
const started = Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (x) => console.log(new Date().toISOString().slice(11, 19), x);

// ---- BOLD.OS ----
let token = '';
class Gone extends Error {}
async function ask(op, data = {}, tries = 5){
  for (let i = 1; ; i++) {
    let status = 0, j = {};
    try {
      const r = await fetch(SERVER + '/buildRunner', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify({ op, ...data }), signal: AbortSignal.timeout(110000) });
      status = r.status; j = await r.json().catch(() => ({}));
      if (r.ok) return j;
    } catch (e){ j = { error: 'BOLD.OS didn’t answer.' }; }
    if (status === 401 || status === 410) throw new Gone(j.error);
    if (status && status < 500) throw Object.assign(new Error(j.error || 'It didn’t work.'), { status });
    if (i >= tries) throw new Error(j.error || 'It didn’t work.');
    await sleep(1500 * i);
  }
}

// ---- The models, for the agent ----
function models(){
  const u = new URL(SERVER), mod = u.protocol === 'https:' ? https : http;
  const srv = http.createServer((req, res) => {
    const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + token };
    for (const h of ['accept', 'anthropic-version', 'anthropic-beta']) if (req.headers[h]) headers[h] = req.headers[h];
    const up = mod.request(SERVER + '/buildModel' + req.url, { method: req.method, headers }, (a) => { res.writeHead(a.statusCode, { 'content-type': a.headers['content-type'] || 'application/json' }); a.pipe(res); });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
}

// ---- The agent ----
const as = (...cmd) => [...AS, ...cmd];
// As another user, the folder isn't ours to be in: the command goes there itself.
const CWD = AS[0] === 'sudo' ? undefined : DIR;
const run = async (...cmd) => { const [c, ...a] = as(...cmd); return (await promisify(execFile)(c, a, { cwd: CWD, maxBuffer: 64e6, env: process.env.BUILD_AS ? { PATH: process.env.PATH } : process.env })).stdout; };

function config(port){
  const at = 'http://127.0.0.1:' + port;
  const own = (limit, more) => ({ tool_call: true, reasoning: true, limit, ...more });
  return { $schema: 'https://opencode.ai/config.json', autoupdate: false, share: 'disabled', enabled_providers: ['sofya', 'claude'],
    model: 'sofya/' + MODELS.sofya, small_model: 'sofya/' + MODELS.sofya,
    provider: {
      sofya: { npm: '@ai-sdk/openai-compatible', name: 'Sofya', options: { baseURL: at + '/sofya/v1', apiKey: 'none' }, models: { [MODELS.sofya]: own({ context: 262144, output: 32000 }) } },
      claude: { npm: '@ai-sdk/anthropic', name: 'Claude', options: { baseURL: at + '/claude/v1', apiKey: 'none' }, models: { [MODELS.claude]: own({ context: 200000, output: 32000 }) } },
    },
    permission: { '*': 'allow', external_directory: 'deny', task: 'deny', question: 'deny', webfetch: 'deny', websearch: 'deny' } };
}

async function agent(port){
  const password = crypto.randomBytes(16).toString('hex'), p = 20000 + crypto.randomInt(20000);
  const [c, ...a] = as('env', 'OPENCODE_CONFIG_CONTENT=' + JSON.stringify(config(port)), 'OPENCODE_SERVER_PASSWORD=' + password, OPENCODE, 'serve', '--port', String(p), '--hostname', '127.0.0.1');
  const child = spawn(c, a, { cwd: CWD, stdio: 'ignore', env: { PATH: process.env.PATH } });
  child.on('error', () => {});
  const auth = { authorization: 'Basic ' + Buffer.from('opencode:' + password).toString('base64'), 'content-type': 'application/json' };
  const call = async (method, url, body) => {
    const r = await fetch('http://127.0.0.1:' + p + url, { method, headers: auth, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error('The agent said ' + r.status + '.');
    return r.status === 204 ? null : r.json();
  };
  for (let i = 0; ; i++) {
    try { await call('GET', '/global/health'); break; } catch (e){ if (i > 60 || child.exitCode !== null) throw new Error('The agent didn’t start.'); await sleep(500); }
  }
  const events = async (on) => {
    const r = await fetch('http://127.0.0.1:' + p + '/event', { headers: auth });
    let buf = '';
    const dec = new TextDecoder();
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (line.startsWith('data:')) { let e; try { e = JSON.parse(line.slice(5)); } catch (x){ continue; } on(e); }
      }
    }
  };
  return { call, events, stop: () => child.kill() };
}

// A tool the agent used → a line for the chat, and more to unfold.
export function step(part, dir){
  const s = part.state || {}, i = s.input || {}, short = (p) => String(p || '').split(dir + '/').join('').slice(0, 200);
  const file = short(i.filePath || i.path), diff = s.metadata && s.metadata.diff;
  const text = part.tool === 'read' ? 'Read ' + file : part.tool === 'write' ? 'Wrote ' + file : part.tool === 'edit' ? 'Edited ' + file
    : part.tool === 'grep' || part.tool === 'glob' ? 'Searched for ' + short(i.pattern) : part.tool === 'bash' ? 'Ran ' + short(i.command) : part.tool === 'todowrite' ? 'Updated its to-do list' : part.tool === 'list' ? 'Listed ' + (file || 'files') : 'Used ' + part.tool;
  const more = s.status === 'error' ? String(s.error || '') : diff ? String(diff).split('\n').filter((l) => !/^(Index: |=====|--- |\+\+\+ )/.test(l)).join('\n') : part.tool === 'bash' ? String(s.output || '').slice(-3000) : '';
  return { t: 'step', text, more: more.slice(0, 4000), state: s.status === 'error' ? 'failed' : s.status === 'completed' ? 'done' : 'running' };
}

async function main(){
  const ev = JSON.parse(fs.readFileSync(process.env.BUILD_EVENT, 'utf8')).client_payload;
  const job = await ask('hello', { run: ev.run, nonce: ev.nonce });
  token = job.token;
  // The machine couldn't be set up (build.yml): that's all this one does.
  if (process.env.BUILD_FAILED) { await ask('failed', { error: 'GitHub couldn’t set it up: write again to try again.' }); return; }
  log('started');
  let oc = null;
  try {
    if (job.branch) { await run('git', 'fetch', '-q', 'origin', job.branch); await run('git', 'checkout', '-q', '-B', 'work', 'FETCH_HEAD'); }
    else await run('git', 'checkout', '-q', '-B', 'work');
    let base = (await run('git', 'rev-parse', 'HEAD')).trim();
    const home = (await run('git', 'rev-parse', '--show-toplevel')).trim();
    oc = await agent(await models());
    const sid = (await oc.call('POST', '/session', {})).id;
    const system = fs.readFileSync(path.join(here, 'instructions.md'), 'utf8');

    // ---- What the agent says and does, as it goes ----
    let cur = null, sent = '', model = 'sofya', sending = Promise.resolve(), error = '', idle = null;
    const mine = new Set();   // its own messages (the rest are people's)
    const push = () => {
      const t = cur;
      if (!t) return sending;
      const data = { id: t.id, at: t.at, model: t.model, state: t.state, parts: [...t.parts.values()].filter((p) => p.t !== 'text' || p.text.trim()) }, key = JSON.stringify(data);
      if (key === sent) return sending;
      sent = key;
      sending = sending.then(() => ask('turn', data, 2)).catch((e) => { if (e instanceof Gone) gone = e; });
      return sending;
    };
    let gone = null;
    const tick = setInterval(push, 1500);
    oc.events((e) => {
      const x = e.properties || {};
      if (x.sessionID && x.sessionID !== sid) return;
      if (e.type === 'message.updated' && x.info && x.info.role === 'assistant' && x.info.sessionID === sid) mine.add(x.info.id);
      const part = x.part;
      if (e.type === 'message.part.updated' && part && mine.has(part.messageID) && cur) {
        if (part.type === 'text') cur.parts.set(part.id, { t: 'text', text: part.text || '' });
        else if (part.type === 'tool') cur.parts.set(part.id || part.callID, step(part, home));
      } else if (e.type === 'message.part.delta' && cur && x.field === 'text' && cur.parts.has(x.partID)) {
        const p = cur.parts.get(x.partID);
        if (p.t === 'text') p.text += x.delta;
      } else if (e.type === 'session.error') error = String((x.error && ((x.error.data && x.error.data.message) || x.error.name)) || 'It stopped.');
      else if (e.type === 'session.idle' && idle) idle();
    }).catch(() => { error = 'The agent stopped.'; if (idle) idle(); });

    const prompt = (text) => oc.call('POST', '/session/' + sid + '/prompt_async', { system, model: { providerID: model, modelID: MODELS[model] }, parts: [{ type: 'text', text }] });
    let first = true, last = Date.now(), stopped = false, queue = [];
    const opening = () => 'The card on BOLD.OS’s board:\n# ' + job.card.title + '\n' + job.card.text + (job.history ? '\n\nIts conversation so far (if you were in it, you have been restarted: the files are as you last left them):\n\n' + job.history : '');

    // Its changes, sent to BOLD.OS, which commits them.
    const publish = async () => {
      const c = JSON.parse(await run('node', path.join(here, 'changes.cjs')));
      if (!c.files.length) return;
      const t = /^\s*title:[ \t]*(.+)\r?\n/i.exec(c.body);
      try {
        const r = await ask('publish', { base, files: c.files, body: t ? c.body.slice(t[0].length) : c.body, title: t ? t[1] : '' }, 3);
        base = r.base;
        if (r.note) cur.parts.set('publish', { t: 'text', text: r.note });
      }
      catch (e){ if (e instanceof Gone) throw e; cur.parts.set('publish', { t: 'text', text: '**These changes weren’t saved to GitHub:** ' + e.message }); cur.state = 'failed'; return; }
      await run('git', '-c', 'user.name=agent', '-c', 'user.email=agent@example.com', '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'work', '--', ...c.files.map((f) => f.path));
    };

    for (;;) {
      if (gone) throw gone;
      // Only a message that tags it asks it something: the rest of the conversation waits in `queue`, and goes with it.
      // It has finished, and its changes are being saved: what's said meanwhile waits.
      const asked = () => queue.some((m) => m.tagged);
      if (asked() && cur && !idle) { await sleep(300); continue; }
      const said = asked() ? { messages: [], model, stop: false } : await ask('next', { busy: !!cur });
      queue.push(...said.messages);
      if (MODELS[said.model]) model = said.model;
      if (asked() && cur && !idle) continue;
      if (cur && said.stop) { stopped = true; await oc.call('POST', '/session/' + sid + '/abort').catch(() => {}); }
      if (asked()) {
        last = Date.now();
        const text = queue.splice(0).slice(-200).map((m) => m.name + ': ' + (m.text || 'Build this.')).join('\n\n');
        const fresh = !cur;
        if (fresh) {
          cur = { id: 't' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), at: Date.now(), model, state: 'working', parts: new Map() };
          error = ''; stopped = false; push();
        }
        const whenIdle = fresh && new Promise((r) => { idle = r; });
        await prompt((first ? opening() + '\n\nNow:\n\n' : '') + text);
        first = false;
        if (fresh) whenIdle.then(async () => {
          // Not if it has just been asked something more.
          while (((await oc.call('GET', '/session/status').catch(() => ({})))[sid] || {}).type === 'busy' && !gone) await new Promise((r) => { idle = r; });
          idle = null;
          try { if (!stopped) await publish(); } catch (e){ if (e instanceof Gone) gone = e; else error = error || 'Its changes couldn’t be saved.'; }
          if (error && !stopped) cur.parts.set('error', { t: 'text', text: '**It stopped:** ' + error.slice(0, 300) });
          cur.state = stopped ? 'stopped' : error ? 'failed' : cur.state === 'failed' ? 'failed' : 'done';
          push(); await sending; cur = null; sent = ''; last = Date.now();
        }).catch((e) => { gone = e; });
      }
      if (!cur && (Date.now() - last > IDLE || Date.now() - started > LONGEST) && !(await ask('doze')).stay) break;
    }
    clearInterval(tick);
    log('asleep');
  } catch (e){
    if (!(e instanceof Gone)) { log('failed'); await ask('failed', { error: 'It stopped: write again to start it.' }, 2).catch(() => {}); process.exitCode = 1; }
    else log('taken over');
  } finally { if (oc) oc.stop(); }
  process.exit();
}
if (process.env.BUILD_EVENT) main().catch(() => { log('couldn’t start'); process.exit(1); });
