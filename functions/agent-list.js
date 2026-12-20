'use strict';

// BOLD's AI agents, the one list of them: members like any other (2026-12-14), each with its records in `people` and
// `members` (ensure): their role is Agent, their group Jude's BOLD-exec and the others' (external) BOLD-associate, unless it's changed on People. They can't sign in, and have
// no Slack or email: emailOf is an address that can't receive anything, only what their records go by. Tagged by name. Everything that names or
// runs one reads it here (the server), or as BOLD.agents (the site: src/_data/agents.js, src/assets/js/agents.js).
// Pure but for load. maker, external: whose servers it runs on; one outside BOLD reads only what everyone in BOLD can.
// ready: whether it can answer, without a key of the lab's; with one, agents/{id}.ready (agent-tags.js syncReady).
// The models behind them are the server's alone (MODELS): nobody sees them, so one can be changed here at any time.
const AGENTS = [
  // Sofya until 2026-12-18 (`was`), when the lab voted for Jude. Its id, and the code's names for it, stay: what it wrote, its tags, its prompts and its logs go by them.
  { id: 'sofya', name: 'Jude', was: ['Sofya'], maker: 'BOLD', external: false, ready: true },
  { id: 'claude', name: 'Claude', maker: 'Anthropic', external: true, ready: true },
  { id: 'gpt', name: 'GPT', maker: 'OpenAI', external: true, ready: false },
  { id: 'gemini', name: 'Gemini', maker: 'Google', external: true, ready: false },
];
// What each answers with (chat) and builds cards with (build). Jude's: Settings › BOLD Agent (endpoints.js).
const MODELS = {
  claude: { chat: 'claude-sonnet-5-5', build: 'claude-opus-5-5' },
  gpt: { chat: 'gpt-6.2-astra', build: '' },
  gemini: { chat: 'gemini-4-neon', build: '' },
};
const IDS = AGENTS.map((a) => a.id);
// A tag of one, as mentions.js writes it: @[Jude](agent:sofya).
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
// Pure: an agent's address, its id on the roster (its page: person.html?id=), and whether an address is an agent's.
const MAIL = '@agents.invalid';
const emailOf = (id) => IDS.indexOf(id) >= 0 ? id + MAIL : '';
const personId = (id) => 'agent-' + id;
const isAgent = (email) => String(email || '').toLowerCase().endsWith(MAIL);
// Pure: which agent wrote a message (a conversation's, a comment), '' if a person did: by name (agent), building a card
// (model), or in Talking to BOLD.
function writerOf(d){
  if (!d || String(d.createdBy || '').trim()) return '';
  const id = typeof d.agent === 'string' ? d.agent : d.source === 'build' ? d.model : d.source === 'bold-llm' ? 'sofya' : '';
  return IDS.indexOf(id) >= 0 ? id : '';
}
// Pure: its records, as they're made.
const recordsOf = (a, at) => ({ person: { name: a.name, email: emailOf(a.id), agent: a.id }, member: { name: a.name, email: emailOf(a.id), agent: a.id, role: 'Agent', category: a.external ? 'associate' : 'exec', institution: a.maker, createdAt: at } });
// Their records, made where missing (a new agent's, the next time the roster syncs); what's been changed since stays.
async function ensure(db, now){
  for (const a of AGENTS) {
    const r = recordsOf(a, now || Date.now()), person = db.collection('people').doc(personId(a.id)), member = db.collection('members').doc(r.person.email);
    const was = (await person.get()).data();
    if (!was || was.name !== a.name || was.email !== r.person.email) await person.set(r.person);
    const had = (await member.get()).data();
    if (!had) await member.set(r.member);
    else if ((a.was || []).indexOf(had.name) >= 0) await member.update({ name: a.name });   // renamed here, unless someone named it on People
  }
}
// An agent by its name now, whatever it was called when tagged.
const untag = (text) => String(text || '').replace(AGENT_TAG, (m, id) => (agent(id) ? '@' + agent(id).name : m)).replace(ANY_TAG, '@$1');

module.exports = { AGENTS, MODELS, IDS, merge, load, tagged, agent, untag, ANY_TAG, emailOf, personId, isAgent, writerOf, recordsOf, ensure };
