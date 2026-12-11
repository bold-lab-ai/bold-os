'use strict';

// BOLD's AI agents, the one list of them: users like any other, in People and tagged by name. Everything that names or
// runs one reads it here (the server), or as BOLD.agents (the site: src/_data/agents.js, src/assets/js/agents.js).
// Pure but for load. maker, external: whose servers it runs on; one outside BOLD reads only what everyone in BOLD can.
// ready: whether it can answer, without a key of the lab's; with one, agents/{id}.ready (agent-tags.js syncReady).
// The models behind them are the server's alone (MODELS): nobody sees them, so one can be changed here at any time.
const AGENTS = [
  { id: 'sofya', name: 'Sofya', maker: 'BOLD', external: false, ready: true },
  { id: 'claude', name: 'Claude', maker: 'Anthropic', external: true, ready: true },
  { id: 'gpt', name: 'GPT', maker: 'OpenAI', external: true, ready: false },
  { id: 'gemini', name: 'Gemini', maker: 'Google', external: true, ready: false },
];
// What each answers with (chat) and builds cards with (build).
const MODELS = {
  sofya: { chat: 'Qwen/Qwen3.8-27B-FP8', build: 'Qwen/Qwen3.8-27B-FP8' },
  claude: { chat: 'claude-sonnet-5-5', build: 'claude-opus-5-5' },
  gpt: { chat: 'gpt-6.2-astra', build: '' },
  gemini: { chat: 'gemini-4-neon', build: '' },
};
const IDS = AGENTS.map((a) => a.id);
// A tag of one, as mentions.js writes it: @[Sofya](agent:sofya).
const AGENT_TAG = /@\[[^\]]+\]\(agent:([a-z]+)\)/g;
// A tag of anyone, person or agent: read as @Name.
const ANY_TAG = /@\[([^\]]+)\]\((?:U[A-Z0-9]+|agent:[a-z]+)\)/g;

// Pure: the list, with whether each has a key (saved: { id: agents/{id} }).
function merge(saved){
  return AGENTS.map((a) => { const s = (saved && saved[a.id]) || {}; return Object.assign({}, a, { ready: typeof s.ready === 'boolean' ? s.ready : a.ready }); });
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

module.exports = { AGENTS, MODELS, IDS, merge, load, tagged, agent, untag, ANY_TAG };
