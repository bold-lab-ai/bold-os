'use strict';

// BOLD's AI agents, the one list of them: everything that names or runs one reads it here (the server), or as
// BOLD.agents (the site: src/_data/agents.js, src/assets/js/agents.js). PIs and admins change an agent on its page
// (agent.html, linked from People › Agents): agents/{id} holds what they changed over this, and `ready`, whether it
// has a key (the server's: agent-tags.js syncReady). Pure but for load.
// external: it runs outside BOLD, on its `maker`'s servers, and reads only what everyone in BOLD can.
// model: what it answers with (PIs and admins can change it, where modelFixed isn't set); build: what it builds cards with.
const AGENTS = [
  { id: 'sofya', name: 'Sofya', maker: 'BOLD', about: 'BOLD’s own LLM. It reads what you can read on BOLD.OS, and its requests are logged for training.',
    external: false, ready: true, model: 'Qwen/Qwen3.8-27B-FP8', modelFixed: true, build: 'Qwen/Qwen3.8-27B-FP8' },
  // ready: the server has a Claude key of its own.
  { id: 'claude', name: 'Claude', maker: 'Anthropic', about: 'Anthropic’s Claude. What it reads is sent to Anthropic, and the lab pays for it.',
    external: true, ready: true, model: 'claude-sonnet-5-5', build: 'claude-opus-5-5' },
  { id: 'gpt', name: 'GPT', maker: 'OpenAI', about: 'OpenAI’s GPT. What it reads is sent to OpenAI, and the lab pays for it.',
    external: true, ready: false, model: 'gpt-6.2-astra', build: '' },
  { id: 'gemini', name: 'Gemini', maker: 'Google', about: 'Google’s Gemini. What it reads is sent to Google, and the lab pays for it.',
    external: true, ready: false, model: 'gemini-4-neon', build: '' },
];
const IDS = AGENTS.map((a) => a.id);
// A tag of one, as mentions.js writes it: @[Sofya](agent:sofya).
const AGENT_TAG = /@\[[^\]]+\]\(agent:([a-z]+)\)/g;
// A tag of anyone, person or agent: read as @Name.
const ANY_TAG = /@\[([^\]]+)\]\((?:U[A-Z0-9]+|agent:[a-z]+)\)/g;

// Pure: the list with what PIs and admins changed (saved: { id: agents/{id} }).
function merge(saved){
  return AGENTS.map((a) => {
    const s = (saved && saved[a.id]) || {}, text = (v, d) => (typeof v === 'string' && v.trim() ? v.trim() : d);
    return Object.assign({}, a, { name: text(s.name, a.name), about: text(s.about, a.about), model: a.modelFixed ? a.model : text(s.model, a.model),
      off: s.off === true, ready: typeof s.ready === 'boolean' ? s.ready : a.ready });
  });
}
async function load(db){
  const saved = {};
  (await db.collection('agents').get()).docs.forEach((d) => { saved[d.id] = d.data(); });
  return merge(saved);
}
// Pure: the agents a text tags, each once.
function tagged(text){
  const out = [];
  for (const m of String(text || '').matchAll(AGENT_TAG)) if (IDS.indexOf(m[1]) >= 0 && out.indexOf(m[1]) < 0) out.push(m[1]);
  return out;
}
// Pure: an agent's built-in entry.
const agent = (id) => AGENTS.filter((a) => a.id === id)[0] || null;
const untag = (text) => String(text || '').replace(ANY_TAG, '@$1');

module.exports = { AGENTS, IDS, merge, load, tagged, agent, untag, ANY_TAG };
