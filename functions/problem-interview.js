// Adding a problem by talking it through with BOLD-LLM (Sofya, functions/sofya.js): the person describes the
// problem, BOLD-LLM asks what's missing, one thing at a time, and keeps a draft of the Problem Bank's fields
// (problem-new.html ticks off each field it has, and saves it through benchmarkRegistry's create). Thinking off,
// so each turn takes seconds. Sofya logs its requests for training: the page says so. Pure but for `complete`.
'use strict';

const MAX_TURNS = 40, MAX_CHARS = 4000;
const TEXT = { title: 180, significance: 8000, difficulties: 8000, existing_solutions: 8000, inspiration: 4000, collaborators: 8000 };
const categories = require('./problem-category');
const { openAITools, argsOf } = require('./sofya');
const { render } = require('./prompt-list');
const { seed } = require('./prompts');

// The draft's shape, as the model answers it (strict JSON schema).
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['reply', 'ready', 'draft'],
  properties: {
    reply: { type: 'string' },
    ready: { type: 'boolean' },
    draft: {
      type: 'object', additionalProperties: false,
      required: ['category', 'title', 'significance', 'difficulties', 'existing_solutions', 'inspiration', 'collaborators', 'project_ids', 'parent_ids', 'related_ids'],
      properties: {
        title: { type: 'string' }, significance: { type: 'string' }, difficulties: { type: 'string' }, existing_solutions: { type: 'string' },
        category: { type: 'string', enum: ['', 'method', 'benchmark', 'open_question'] }, inspiration: { type: 'string' }, collaborators: { type: 'string' },
        project_ids: { type: 'array', items: { type: 'string' } }, parent_ids: { type: 'array', items: { type: 'string' } }, related_ids: { type: 'array', items: { type: 'string' } }
      }
    }
  }
};

const SHAPE = '{ "reply": what you say to them next, "ready": true or false, "draft": { "category": "", "title": "", "significance": "", "difficulties": "", "existing_solutions": "", "inspiration": "", "collaborators": "", "project_ids": [], "parent_ids": [], "related_ids": [] } }';
// Pure: the system prompt (Agents › Prompts, sofya-problem: `text`), with what the lab already has to link to.
function systemPrompt({ objectives, problems, projects }, text){
  const list = (rows, f) => rows.length ? rows.map(f).join('\n') : '(none yet)';
  return render(text || seed('sofya-problem'), { answer_shape: SHAPE, objectives: list(objectives, (o) => o.id + ': ' + o.title + ' (' + o.kind + ')'),
    problems: list(problems, (p) => p.id + ': ' + p.title), projects: list(projects, (p) => p.id + ': ' + p.title) });
}

// Pure: the conversation as sent, or throws a message for the person.
function turnsOf(turns){
  if (!Array.isArray(turns) || !turns.length || turns.length > MAX_TURNS) throw new Error('Start again: the conversation is too long or empty.');
  const out = turns.map((t) => {
    if (!t || (t.role !== 'user' && t.role !== 'assistant') || typeof t.content !== 'string' || !t.content.trim() || t.content.length > MAX_CHARS)
      throw new Error('Keep each message under ' + MAX_CHARS + ' characters.');
    return { role: t.role, content: t.content.trim() };
  });
  if (out[out.length - 1].role !== 'user') throw new Error('Say something first.');
  return out;
}

// Pure: the model's draft, kept to known fields and ids it was given.
function cleanDraft(d, known){
  d = d && typeof d === 'object' ? d : {};
  const out = {};
  Object.keys(TEXT).forEach((k) => { out[k] = typeof d[k] === 'string' ? d[k].trim().slice(0, TEXT[k]) : ''; });
  // A draft from before categories said only whether it builds a benchmark, once known.
  out.category = categories.LIST.indexOf(d.category) >= 0 ? d.category : d.benchmark_known === true ? (d.builds_benchmark === true ? 'benchmark' : 'method') : '';
  // For a page from before categories: the same decision as it reads it.
  out.builds_benchmark = out.category === 'benchmark';
  out.benchmark_known = !!out.category;
  const ids = (list, allowed) => Array.from(new Set((Array.isArray(list) ? list : []).map(String).filter((id) => allowed.has(id)))).slice(0, 20);
  out.project_ids = ids(d.project_ids, known.projects);
  out.parent_ids = ids(d.parent_ids, known.parents);
  out.related_ids = ids(d.related_ids, known.problems).filter((id) => out.parent_ids.indexOf(id) < 0);
  return out;
}
// Pure: whether the required fields are there.
function complete(d){
  return !!(d.category && d.title && (d.category === 'open_question' ? d.inspiration : d.significance && d.difficulties && d.existing_solutions));
}

const LOOKUPS = 5;   // rounds of looking things up, at most, before it answers
// One turn with Sofya, shared with project-interview.js: the prompt, the draft as it stands on the page (`current`)
// and the conversation → { reply, draft } as she answered. kit (agent-actions.js), optional: the tools its person has,
// to look things up first with, or to ask for something to be done.
async function ask(prompt, turns, current, sofyaComplete, said, jsonOf, maxTokens, kit){
  const so = current && typeof current === 'object' ? JSON.stringify(current).slice(0, 30000) : '';
  const messages = [{ role: 'system', content: prompt + (so ? '\n\nThe draft so far (keep it, unless what they say changes it):\n' + so : '') }].concat(turnsOf(turns));
  // JSON object mode, not a strict schema: under load (20 at once, 2026-11-23) the schema's guided decoding now and
  // then ran on to the token limit (4 of 40 turns, ~42 s each); object mode answered all 40, median 5 s. The shape is
  // in the prompt, and the answer is checked here; one retry if it still can't be read.
  const once = () => sofyaComplete({ max_tokens: maxTokens, messages, chat_template_kwargs: { enable_thinking: false }, response_format: { type: 'json_object' } })
    .then((r) => jsonOf(said(r.message)));
  const look = async () => {
    const fns = openAITools(kit.tools);
    for (let i = 0; i < LOOKUPS; i++) {
      const m = (await sofyaComplete({ max_tokens: Math.max(maxTokens, 4000), messages, tools: fns, chat_template_kwargs: { enable_thinking: false } })).message;
      const calls = (m.tool_calls || []).filter((c) => c && c.function && c.function.name);
      // Answered: as asked, or else asked again for the JSON alone (below).
      if (!calls.length) { try { const x = jsonOf(said(m)); return x && x.draft ? x : null; } catch (e){ return null; } }
      messages.push({ role: 'assistant', content: m.content || '', tool_calls: calls });
      for (const c of calls) messages.push({ role: 'tool', tool_call_id: c.id, content: await kit.run(c.function.name, argsOf(c)) });
    }
    return null;
  };
  const v = (kit && kit.tools.length ? await look().catch(() => null) : null) || await once().catch(() => once());
  return { draft: v && v.draft, reply: typeof (v && v.reply) === 'string' && v.reply.trim() ? v.reply.trim().slice(0, MAX_CHARS) : 'Tell me more about it.' };
}

// One turn: `turns` [{ role, content }], what the lab has (`lab`: { objectives, problems, projects }), Sofya's
// `complete`, and the draft as it stands on the page (`current`) → { reply, ready, draft }.
async function interview(turns, lab, sofyaComplete, said, jsonOf, current, kit, text){
  const v = await ask(systemPrompt(lab, text) + (kit ? kit.more : ''), turns, current, sofyaComplete, said, jsonOf, 1500, kit);
  const known = { projects: new Set(lab.projects.map((p) => p.id)), problems: new Set(lab.problems.map((p) => p.id)),
    parents: new Set(lab.objectives.map((o) => o.id).concat(lab.problems.map((p) => p.id))) };
  const draft = cleanDraft(v.draft, known);
  // Ready once what's needed is there, whatever the model's own `ready` says (it often drafts it all and forgets to say).
  return { reply: v.reply, draft, ready: complete(draft) };
}

module.exports = { interview, ask, systemPrompt, turnsOf, cleanDraft, complete, SCHEMA, MAX_TURNS };
