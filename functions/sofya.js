// Sofya, BOLD's own LLM (2026-11-11: llm.bold-lab.ai, an OpenAI-compatible API, Qwen), for the home letter and
// Talking to BOLD (functions/bold-llm.js) when the lab chooses it (settings/homeLetter.model 'sofya', Settings › BOLD
// Agent; Claude by default). Its requests are logged for training, so the choice says so wherever it's made. Its address,
// model and key: `endpoint` (endpoints.js, the same Settings). Pure but for `post` (fetch).
'use strict';

// How long a call may take, with Qwen thinking first: a letter (written in the background, functions/bold-llm.js
// onLetterJob, 9 minutes) and a step of an answer (Talking to BOLD, while they wait).
const LETTER_TIMEOUT = 520000, CHAT_TIMEOUT = 120000;
// The letter in steps, in one answer (letter 'steps'), in place of asking for JSON straight away.
const STEPS = 'Work in this order, all in this one answer. First write the long letter, as Markdown. Then summarise it into the short letter, as Markdown. Last, put both into JSON, in a ```json block at the very end: { "short": "…", "long": "…" }.';

// Pure: the agents' tools (Anthropic's shape: { name, description, input_schema }) in OpenAI's.
function openAITools(tools){
  return (tools || []).map((t) => ({ type: 'function', function: { name: t.name, description: t.description || '', parameters: t.input_schema || { type: 'object', properties: {} } } }));
}
// Pure: what the model said, without its thinking (<think>…</think>, when the server doesn't take it out).
function said(msg){
  return String((msg && msg.content) || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*?<\/think>/, '').trim();
}
// Pure: a JSON object from what it said (a ```json fence, or the first {…} in it). → the object, or throws.
function jsonOf(text){
  const t = String(text || '').trim(), fence = /```(?:json)?\s*([\s\S]*?)```/.exec(t);
  const body = fence ? fence[1] : t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1);
  return JSON.parse(body);
}
// Pure: the JSON object in the last ```json block of what it said (after the letters written out), else jsonOf.
function lastJson(text){
  const blocks = String(text || '').match(/```json\s*([\s\S]*?)```/g);
  return blocks ? JSON.parse(blocks[blocks.length - 1].replace(/^```json\s*|```$/g, '')) : jsonOf(text);
}
// Pure: what a tool returned, as the model reads it, `max` characters at most. A page too long for that (read_page) is given
// as its parts' titles, to read one at a time: cut off, all past the first few would never be seen.
function fitted(out, max){
  const s = typeof out === 'string' ? out : JSON.stringify(out) || '';
  if (s.length <= max) return s;
  const cut = (x) => x.length > max ? x.slice(0, max) + '\n[cut: ask for less]' : x;
  if (!out || !Array.isArray(out.parts) || out.parts.length < 2) return cut(s);
  return cut(JSON.stringify(Object.assign({ note: 'Too long to show whole: these are its parts. Read the ones you need, each with read_page and its id as `part`.' }, out,
    { parts: out.parts.map((p) => ({ id: p.id, section: p.section, title: p.title })) })));
}
// Pure: a tool call's arguments (a JSON string) → an object.
function argsOf(call){
  try { const a = JSON.parse((call && call.function && call.function.arguments) || '{}'); return a && typeof a === 'object' ? a : {}; }
  catch (e){ return {}; }
}

// A POST by Node's https (not fetch, whose 300 s wait for a reply's headers cut off letters with thinking, 2026-11-12;
// the caller's own limit, its AbortSignal, applies) → { ok, status, json() }, as fetch's.
function httpsPost(url, init){
  const https = require('https');
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: 'POST', headers: Object.assign({ 'Content-Length': Buffer.byteLength(init.body) }, init.headers), signal: init.signal }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => { const text = Buffer.concat(parts).toString('utf8'); resolve({ ok: res.statusCode < 300, status: res.statusCode, json: async () => JSON.parse(text) }); });
      res.on('error', reject);
    });
    req.on('error', (err) => reject(err.name === 'AbortError' ? new Error('This operation was aborted') : err));
    req.end(init.body);
  });
}

// Pure: a level of thinking, as BOLD.OS's picker has it (effort.js: off, low, medium, high), in Sofya's own terms: off
// turns it off; its server takes low, medium and xhigh (its default, which thinks far longer: 2026-12-11, one coding
// question, ~1,000-1,500 thinking tokens at low or medium, 9,000 at xhigh, 12,000 with none given).
function effortFor(level){
  if (level === 'off' || level === false) return { chat_template_kwargs: { enable_thinking: false } };
  if (level === 'low' || level === 'medium') return { reasoning_effort: level };
  if (level === 'high' || level === 'xhigh') return { reasoning_effort: 'xhigh' };
  return {};
}

// endpoint() → Sofya's { url, model, key } (endpoints.js). Or key, base, model, name, limit: another agent's OpenAI-compatible
// API (agent-tags.js): its key, address and model, what it's called in errors, and what it calls the limit on an answer's length.
module.exports = function({ endpoint, key, post, base, model, name, limit }){
  // For the local test copy only: where its answers come from (functions/.env.local).
  const testBase = !base && !post && process.env.FUNCTIONS_EMULATOR === 'true' && process.env.AGENTS_TEST_BASE;
  if (testBase) { base = testBase; model = model || 'test'; key = key || (() => 'test'); endpoint = null; post = (url, init) => fetch(url, init); }
  post = post || httpsPost;
  // One completion → { message, model, finish }. Throws on anything but an answer.
  async function complete(body, timeout){
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout || CHAT_TIMEOUT);
    try {
      const to = endpoint ? await endpoint() : { url: base + '/chat/completions', model, key: await key() };
      const r = await post(to.url, { method: 'POST', signal: ctl.signal,
        headers: { Authorization: 'Bearer ' + to.key, 'Content-Type': 'application/json' },
        // Qwen thinks first (its default); what it says is read without its thinking (said).
        body: JSON.stringify(Object.assign({ model: to.model }, body)) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.choices || !j.choices[0]) throw new Error((name || 'Sofya') + ' answered ' + r.status + (j.error ? ': ' + String(j.error.message || j.error).slice(0, 200) : ''));
      return { message: j.choices[0].message || {}, model: j.model || to.model, finish: j.choices[0].finish_reason || '', usage: j.usage || null };
    } finally { clearTimeout(timer); }
  }
  // A letter: the prompt, the inputs → { value: { short, long }, model, steps: [{ ms, usage }] }. How it's asked (`mode`,
  // being measured, 2026-11-12): 'schema', JSON in `schema`'s shape, enforced by the server (response_format); 'json',
  // JSON asked for in the prompt only; 'steps', in one answer: the long letter in Markdown, then the short one
  // summarising it, then both as JSON at the end (read from its last ```json block).
  // `think`: with Qwen's thinking first (2026-11-12: with it a letter took over 300 s, without it ~9 s); 'low', 'medium'
  // or 'high' asks for that much of it (reasoning_effort), true for the server's default.
  async function letter(system, user, schema, mode, think){
    const steps = [], timed = async (body) => { const t0 = Date.now(), r = await complete(!think ? Object.assign({ chat_template_kwargs: { enable_thinking: false } }, body) : typeof think === 'string' ? Object.assign(effortFor(think), body) : body, LETTER_TIMEOUT); steps.push({ ms: Date.now() - t0, thinkChars: String(r.message.reasoning_content || r.message.reasoning || '').length, answerChars: String(r.message.content || '').length, usage: r.usage, finish: r.finish }); if (r.finish === 'length') { const e = new Error('the letter was cut off'); e.steps = steps; e.tail = { think: String(r.message.reasoning_content || '').slice(-600), answer: String(r.message.content || '').slice(-600) }; e.full = { think: String(r.message.reasoning_content || r.message.reasoning || ''), answer: String(r.message.content || '') }; throw e; } return r; };
    if (mode === 'steps') {
      const r = await timed({ max_tokens: 16000, messages: [{ role: 'system', content: system + '\n\n' + STEPS }, { role: 'user', content: user }] });
      return { value: lastJson(said(r.message)), model: r.model, steps, full: { think: String(r.message.reasoning_content || r.message.reasoning || ''), answer: String(r.message.content || '') } };
    }
    const r = await timed(Object.assign({ max_tokens: 16000, messages: [{ role: 'system', content: system + '\n\nAnswer with JSON only, as: ' + JSON.stringify(schema) }, { role: 'user', content: user }] },
      mode === 'json' ? {} : { response_format: { type: 'json_schema', json_schema: { name: 'letter', schema, strict: true } } }));
    return { value: jsonOf(said(r.message)), model: r.model, steps, full: { think: String(r.message.reasoning_content || r.message.reasoning || ''), answer: String(r.message.content || '') } };
  }
  // An answer: the prompt, the conversation ([{ role, content }]), the reading tools, run as them by `run(name, args)`,
  // at most `rounds` rounds. → its text. `think`: false, no thinking first; 'low', 'medium' or 'high', that much of it
  // (reasoning_effort); left out, the server's default (it thinks).
  async function chat(system, turns, tools, run, rounds, think){
    const how = think === false || typeof think === 'string' ? effortFor(think) : {};
    const messages = [{ role: 'system', content: system }].concat(turns);
    const fns = openAITools(tools);
    for (let i = 0; i < rounds; i++) {
      const r = await complete(Object.assign({ [limit || 'max_tokens']: 8000, messages, tools: fns.length ? fns : undefined }, how));
      const calls = (r.message.tool_calls || []).filter((c) => c && c.function && c.function.name);
      if (!calls.length) return said(r.message) || 'Nothing to say to that.';
      messages.push({ role: 'assistant', content: r.message.content || '', tool_calls: calls });
      for (const c of calls) messages.push({ role: 'tool', tool_call_id: c.id, content: await run(c.function.name, argsOf(c)) });
    }
    return 'That took too many steps: ask something narrower.';
  }
  return { letter, chat, complete };
};
module.exports.effortFor = effortFor;
module.exports.openAITools = openAITools;
module.exports.said = said;
module.exports.jsonOf = jsonOf;
module.exports.lastJson = lastJson;
module.exports.argsOf = argsOf;
module.exports.fitted = fitted;
