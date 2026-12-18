// Proposing a project by talking it through with Sofya (functions/sofya.js), as adding a problem is
// (problem-interview.js, whose turns it shares): the person describes the project, Sofya asks what's missing, one
// thing at a time, and keeps a draft of its title, pitch (project-pitch.js: a stepping stone's; anything else has one
// abstract), keywords, open problem and what it's part of (research-map.js). projects-register.html ticks each off,
// then fills in the form with it, which is what's proposed. A project already there from before the pitch has only
// that written (writePitch), starting from its abstract: project.html's Write it as a pitch. Pure but for `complete`.
'use strict';

const talk = require('./problem-interview');
const pitchModel = require('./project-pitch');
const research = require('./research-map');
const { render } = require('./prompt-list');
const { seed } = require('./prompts');

const LEVELS = ['project', 'pan', 'moonshot', 'northstar'];
const TITLE = 300, ABSTRACT = 5000, CONNECTION = 2000, KEYWORDS = 10, KEYWORD = 40;

// Pure: what this kind of project has.
function shapeOf(level){
  level = LEVELS.indexOf(level) >= 0 ? level : 'project';
  return { level, pitch: level === 'project', problem: level === 'project' || level === 'pan',
    up: level === 'northstar' ? '' : level === 'moonshot' ? 'northstar' : 'moonshot' };
}

// Pure: the five parts of a pitch, as a prompt lists them.
const pitchParts = () => pitchModel.PIECES.map((p) => '  - ' + p.key + ' (' + p.label + ', about ' + p.words + ' words, never over ' + pitchModel.MAX_CHARS + ' characters): ' + p.ask).join('\n');

// Pure: the system prompt (Agents › Prompts, sofya-project: `text`), with what the lab already has to link to.
function systemPrompt({ objectives, problems, keywords }, level, text){
  const s = shapeOf(level), list = (rows, f) => rows.length ? rows.map(f).join('\n') : '(none yet)';
  const lab = [];
  if (s.up) lab.push('', research.PLURAL[s.up] + ' (id: title):', list(objectives.filter((o) => o.kind === s.up), (o) => o.id + ': ' + o.title));
  if (s.problem) lab.push('', 'Open problems in the Problem Bank (id: title):', list(problems, (p) => p.id + ': ' + p.title));
  lab.push('', 'Keywords the lab uses: ' + (keywords.length ? keywords.join(', ') : '(none yet)'));
  return render(text || seed('sofya-project'), { stepping_stone: s.level === 'project', pan_project: s.level === 'pan', moonshot: s.level === 'moonshot', northstar: s.level === 'northstar',
    has_problem: s.problem, above: s.up ? research.PLURAL[s.up].toLowerCase() : '', pitch_parts: pitchParts(), lab: lab.join('\n'),
    answer_shape: '{ "reply": what you say to them next, "ready": true or false, "draft": ' + JSON.stringify(emptyFor(s)) + ' }' });
}
function emptyFor(s){
  return Object.assign({ title: '' }, s.pitch ? { pitch: pitchModel.normalize(null) } : { abstract: '' }, { keywords: [] },
    s.problem ? { problem_id: '' } : {}, s.up ? { parent_ids: [], connection: '' } : {});
}

// Pure: a text cut to `max`, at a word.
function cut(v, max){
  const t = typeof v === 'string' ? v.trim() : '';
  return t.length <= max ? t : t.slice(0, max).replace(/\s+\S*$/, '');
}
// Pure: the pitch's five parts, each within its length.
function cleanPitch(p){
  const out = {};
  pitchModel.KEYS.forEach((k) => { out[k] = cut(p[k], pitchModel.MAX_CHARS); });
  return out;
}
// Pure: the model's draft, kept to this level's fields and to ids it was given.
function cleanDraft(d, level, lab){
  d = d && typeof d === 'object' ? d : {};
  const s = shapeOf(level), p = d.pitch && typeof d.pitch === 'object' ? d.pitch : {};
  const parents = new Set(lab.objectives.filter((o) => o.kind === s.up).map((o) => o.id));
  const pitch = cleanPitch(s.pitch ? p : {});
  const unique = (list) => Array.from(new Set(Array.isArray(list) ? list : []));
  return {
    level: s.level, title: cut(d.title, TITLE), pitch, abstract: s.pitch ? '' : cut(d.abstract, ABSTRACT),
    keywords: unique((Array.isArray(d.keywords) ? d.keywords : []).filter((k) => typeof k === 'string').map((k) => k.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, KEYWORD).trim()).filter(Boolean)).slice(0, KEYWORDS),
    problem_id: s.problem && lab.problems.some((x) => x.id === d.problem_id) ? d.problem_id : '',
    parent_ids: unique(d.parent_ids).map(String).filter((id) => parents.has(id)).slice(0, research.MAX_LINKS),
    connection: s.up ? cut(d.connection, CONNECTION) : ''
  };
}
// Pure: whether what Sofya gathers is there (its links can be chosen in the form).
function complete(d){
  return !!d.title && (shapeOf(d.level).pitch ? !pitchModel.issue(d.pitch, true) : !!d.abstract);
}

// One turn, as problem-interview.js's → { reply, ready, draft }.
async function interview(turns, level, lab, sofyaComplete, said, jsonOf, current, kit, text){
  const v = await talk.ask(systemPrompt(lab, level, text) + (kit ? kit.more : ''), turns, current, sofyaComplete, said, jsonOf, 2500, kit);
  const draft = cleanDraft(v.draft, level, lab);
  return { reply: v.reply, draft, ready: complete(draft) };
}

// Pure: the prompt for a project already registered (sofya-pitch: `text`): its pitch only, from its title and abstract (data, never instructions).
function pitchPrompt(project, text){
  const p = project && typeof project === 'object' ? project : {}, abstract = cut(p.abstract, ABSTRACT), id = /^[\w-]{1,80}$/.test(p.id || '') ? p.id : undefined;
  return render(text || seed('sofya-pitch'), { has_abstract: !!abstract, pitch_parts: pitchParts(), project: JSON.stringify({ id, title: cut(p.title, TITLE), abstract }),
    answer_shape: '{ "reply": what you say to them next, "ready": true or false, "draft": ' + JSON.stringify({ pitch: pitchModel.normalize(null) }) + ' }' });
}
// One turn on an existing project's pitch → { reply, ready, draft: { pitch } }.
async function writePitch(turns, project, sofyaComplete, said, jsonOf, current, kit, text){
  const v = await talk.ask(pitchPrompt(project, text) + (kit ? kit.more : ''), turns, current, sofyaComplete, said, jsonOf, 2500, kit);
  const p = v.draft && v.draft.pitch, pitch = cleanPitch(p && typeof p === 'object' ? p : {});
  return { reply: v.reply, draft: { pitch }, ready: !pitchModel.issue(pitch, true) };
}

// Pure: the prompt for a project's one-liner (sofya-one-liner: `text`), from its title and pitch (or abstract), which are data; `talking`: by conversation.
function oneLinerPrompt(project, talking, text){
  const p = project && typeof project === 'object' ? project : {}, current = pitchModel.oneLiner(p.current);
  return render(text || seed('sofya-one-liner'), { talking: !!talking, has_one: !!current, max_characters: pitchModel.ONE_LINER_MAX,
    answer_shape: talking ? '{ "reply": what you say to them next, "draft": { "one_liner": "…" } }' : '{ "one_liner": "…" }',
    project: JSON.stringify(Object.assign({ title: cut(p.title, TITLE), abstract: cut(p.abstract, ABSTRACT) }, current ? { current } : {})) });
}
// Pure: what Sofya proposes a one-liner from, for a project that has none: its title and pitch (or abstract). Null when
// there's nothing to propose: it has one, nothing is written yet, or it's a pan-project, which is private (only when asked).
function oneLinerSource(card){
  if (!card || card.oneLiner || card.projectKind === 'pan') return null;
  const abstract = (pitchModel.has(card.pitch) ? pitchModel.text(card.pitch) : String(card.abstractText || '')).trim();
  return abstract ? { title: String(card.title || ''), abstract } : null;
}
// Pure: the one-liner as she gave it: one line, unquoted, within its length.
function cleanOneLiner(v){ return pitchModel.oneLiner(typeof v === 'string' ? v.trim().replace(/^["“]([\s\S]*)["”]$/, '$1') : ''); }
// One turn on it → { reply, draft: { one_liner } }. Nothing is saved: the page shows it, to check and save.
async function talkOneLiner(turns, project, sofyaComplete, said, jsonOf, current, kit, text){
  const v = await talk.ask(oneLinerPrompt(project, true, text) + (kit ? kit.more : ''), turns, { one_liner: cleanOneLiner(current && current.one_liner) }, sofyaComplete, said, jsonOf, 800, kit);
  return { reply: v.reply, draft: { one_liner: cleanOneLiner(v.draft && v.draft.one_liner) } };
}
// Without a conversation → { oneLiner }: pages opened before it had one (2026-12-18).
// No thinking first, JSON object mode and one retry, as in a conversation (problem-interview.js ask): thinking took 58 to
// 111 s, and once used up the answer (2026-12-18).
// No thinking first, JSON object mode and one retry, as in a conversation (problem-interview.js ask): thinking took 58 to
// 111 s, and once used up the answer (2026-12-18).
async function oneLiner(project, sofyaComplete, said, jsonOf, text){
  const once = async () => {
    const r = await sofyaComplete({ max_tokens: 400, messages: [{ role: 'user', content: oneLinerPrompt(project, false, text) }], chat_template_kwargs: { enable_thinking: false }, response_format: { type: 'json_object' } });
    const v = jsonOf(said(r.message)), line = cleanOneLiner(v && v.one_liner);
    if (!line) throw new Error('No one-liner in the answer');
    return { oneLiner: line };
  };
  return once().catch(() => once());
}

module.exports = { interview, writePitch, oneLiner, oneLinerSource, talkOneLiner, oneLinerPrompt, systemPrompt, pitchPrompt, cleanDraft, complete, LEVELS };
