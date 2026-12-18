// Proposing a project with Jude (functions/project-interview.js): what she's asked for by level, the draft she may
// return, and one turn against a stand-in.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const I = require('../functions/project-interview');
const {said, jsonOf} = require('../functions/sofya');

const PROBLEM = 'ak-' + 'a'.repeat(24);
const PITCH = {problem: 'P', why: 'W', hard: 'H', method: 'M', verify: 'V'};
const lab = {
  objectives: [{id: 'ns', title: 'Human-Centric', kind: 'northstar'}, {id: 'ms', title: 'Co-scientist', kind: 'moonshot'}],
  problems: [{id: PROBLEM, title: 'Runs diverge'}], keywords: ['rl', 'llms']
};

test('the prompt asks for what each level has, and lists only what it can link to', () => {
  const stone = I.systemPrompt(lab, 'project');
  for (const s of ['How do we verify it?', 'about 80 words', 'ms: Co-scientist', PROBLEM + ': Runs diverge', 'rl, llms', '"pitch":{"problem":""']) assert.ok(stone.includes(s), s);
  assert.ok(!stone.includes('ns: Human-Centric') && !stone.includes('- abstract:'));
  const moon = I.systemPrompt(lab, 'moonshot');
  assert.ok(moon.includes('ns: Human-Centric') && moon.includes('- abstract:'));
  assert.ok(!moon.includes('ms: Co-scientist') && !moon.includes(PROBLEM) && !moon.includes('"pitch"'));
  const north = I.systemPrompt(lab, 'northstar');
  assert.ok(!north.includes('parent_ids') && !north.includes('problem_id'));
  assert.ok(I.systemPrompt(lab, 'pan').includes('problem_id') && !I.systemPrompt(lab, 'pan').includes('"pitch"'));
});

test('the draft keeps this level’s fields, within limits, and only ids it was given', () => {
  const d = I.cleanDraft({title: ' T ', pitch: {...PITCH, hard: 'word '.repeat(400), extra: 'x'}, abstract: 'no', keywords: [' RL ', 'rl', 3, 'World  Models'],
    problem_id: 'ak-made-up', parent_ids: ['ms', 'ns', 'made-up', 'ms'], connection: 'C'}, 'project', lab);
  assert.equal(d.title, 'T');
  assert.ok(d.pitch.hard.length <= 950 && d.pitch.hard.endsWith('word'));
  assert.equal(d.pitch.extra, undefined);
  assert.equal(d.abstract, '');
  assert.deepEqual(d.keywords, ['rl', 'world models']);
  assert.equal(d.problem_id, '');
  assert.deepEqual(d.parent_ids, ['ms']);
  const m = I.cleanDraft({title: 'T', pitch: PITCH, abstract: 'A', problem_id: PROBLEM, parent_ids: ['ms', 'ns']}, 'moonshot', lab);
  assert.equal(m.pitch.problem, ''); assert.equal(m.abstract, 'A'); assert.equal(m.problem_id, ''); assert.deepEqual(m.parent_ids, ['ns']);
  assert.equal(I.cleanDraft(null, 'nonsense', lab).level, 'project');
});

test('one turn carries the draft on the page; ready only once the title and the whole pitch are there', async () => {
  let sent;
  const reply = (v) => async (body) => { sent = body; return {message: {content: JSON.stringify(v)}}; };
  const turns = [{role: 'assistant', content: 'Tell me'}, {role: 'user', content: 'Plan far'}];
  const half = await I.interview(turns, 'project', lab, reply({reply: 'Why?', ready: true, draft: {title: 'T', pitch: {...PITCH, verify: ''}}}), said, jsonOf, {title: 'Mine'});
  assert.match(sent.messages[0].content, /"title":"Mine"/);
  assert.equal(half.ready, false);
  const whole = await I.interview(turns, 'project', lab, reply({reply: 'Done', ready: false, draft: {title: 'T', pitch: PITCH, problem_id: PROBLEM}}), said, jsonOf);
  assert.equal(whole.ready, true);
  assert.equal(whole.draft.problem_id, PROBLEM);
  await assert.rejects(I.interview([], 'project', lab, reply({}), said, jsonOf), /Start again/);
});

test('an existing project: only its pitch, from its abstract, which is data in the prompt', async () => {
  const prompt = I.pitchPrompt({title: 'Trust', abstract: 'Planners "drift".'});
  for (const s of ['Start from it', 'How do we verify it?', '{"title":"Trust","abstract":"Planners \\"drift\\"."}']) assert.ok(prompt.includes(s), s);
  assert.ok(!prompt.includes('problem_id') && !prompt.includes('- keywords'));
  assert.ok(I.pitchPrompt({title: 'Trust'}).includes('Start from what they describe'));
  let sent;
  const reply = (v) => async (body) => { sent = body; return {message: {content: JSON.stringify(v)}}; };
  const turns = [{role: 'user', content: 'Start from the project’s abstract.'}];
  const half = await I.writePitch(turns, {title: 'Trust', abstract: 'A'}, reply({reply: 'Why?', ready: true, draft: {title: 'New', pitch: {...PITCH, why: '', extra: 'x'}}}), said, jsonOf, {pitch: {problem: 'Mine'}});
  assert.match(sent.messages[0].content, /"problem":"Mine"/);
  assert.deepEqual(half, {reply: 'Why?', ready: false, draft: {pitch: {...PITCH, why: ''}}});
  assert.equal((await I.writePitch(turns, {}, reply({reply: 'Done', draft: {pitch: PITCH}}), said, jsonOf)).ready, true);
  assert.equal((await I.writePitch(turns, null, reply({reply: 'Hm'}), said, jsonOf)).ready, false);
});

test('it looks things up first, then answers; not in JSON, it’s asked again for the JSON alone', async () => {
  const sent = [], looked = [];
  const answers = [{content: '', tool_calls: [{id: 'c', function: {name: 'get_project', arguments: '{"id":"p"}'}}]}, {content: 'Here it is.'}, {content: JSON.stringify({reply: 'Why?', draft: {pitch: PITCH}})}];
  const complete = async (body) => { sent.push(JSON.parse(JSON.stringify(body))); return {message: answers.shift()}; };
  const kit = {more: ' MORE', tools: [{name: 'get_project', description: '', input_schema: {}}], run: async (name, args) => { looked.push([name, args.id]); return 'A project'; }};
  const x = await I.writePitch([{role: 'user', content: 'See p', actions: ['a']}], {id: 'p', title: 'T'}, complete, said, jsonOf, null, kit);
  assert.equal(x.ready, true);
  assert.deepEqual(looked, [['get_project', 'p']]);
  assert.equal(sent.length, 3);
  assert.ok(sent[0].tools && !sent[0].response_format && sent[2].response_format && !sent[2].tools);
  assert.match(sent[0].messages[0].content, /"id":"p"[\s\S]* MORE/);
  assert.equal(sent[2].messages.at(-1).content, 'A project');
});

test('a one-liner: from the title and abstract, as data; one sentence within its length, nothing else', async () => {
  const prompt = I.oneLinerPrompt({title: 'Trust', abstract: 'Planners "drift".'});
  assert.ok(prompt.includes('{"title":"Trust","abstract":"Planners \\"drift\\"."}') && prompt.includes('in the news') && !prompt.includes('another angle'));
  assert.ok(I.oneLinerPrompt({title: 'Trust', abstract: 'A', current: 'Robots that plan.'}).includes('another angle'));
  const says = (v) => async () => ({message: {content: '<think>hm</think>' + JSON.stringify(v)}});
  assert.deepEqual(await I.oneLiner({title: 'T', abstract: 'A'}, says({one_liner: ' \u201cRobots that\n know when to ask.\u201d '}), said, jsonOf), {oneLiner: 'Robots that know when to ask.'});
  const long = await I.oneLiner({title: 'T', abstract: 'A'}, says({one_liner: 'word '.repeat(90)}), said, jsonOf);
  assert.ok(long.oneLiner.length > 200 && long.oneLiner.length <= 250 && long.oneLiner.endsWith('word'));
  await assert.rejects(I.oneLiner({title: 'T', abstract: 'A'}, says({}), said, jsonOf), /No one-liner/);
});

test('a one-liner talked through: the turns and the one on the page go with it; hers comes back clean', async () => {
  let sent;
  const reply = (v) => async (body) => { sent = body; return {message: {content: JSON.stringify(v)}}; };
  const turns = [{role: 'user', content: 'Propose one'}, {role: 'assistant', content: 'A'}, {role: 'user', content: 'Shorter'}];
  const out = await I.talkOneLiner(turns, {title: 'T', abstract: 'A'}, reply({reply: '**B.** Shorter.', draft: {one_liner: '“B.”'}}), said, jsonOf, {one_liner: 'Mine'});
  assert.deepEqual(out, {reply: '**B.** Shorter.', draft: {one_liner: 'B.'}});
  assert.match(sent.messages[0].content, /"one_liner":"Mine"/);
  assert.equal(sent.messages.at(-1).content, 'Shorter');
  await assert.rejects(I.talkOneLiner([], {title: 'T', abstract: 'A'}, reply({}), said, jsonOf), /Start again/);
});

test('what a one-liner is proposed from: the pitch before the abstract; nothing for one that has it, an empty or a private project', () => {
  assert.deepEqual(I.oneLinerSource({title: 'T', abstractText: ' A '}), {title: 'T', abstract: 'A'});
  assert.match(I.oneLinerSource({title: 'T', abstractText: 'A', pitch: PITCH}).abstract, /^Problem and motivation\nP\n/);
  for (const card of [null, {title: 'T'}, {abstractText: 'A', oneLiner: 'Mine'}, {abstractText: 'A', projectKind: 'pan'}]) assert.equal(I.oneLinerSource(card), null);
});

test('a proposed one-liner is asked for without thinking first, and once more if the answer can’t be read', async () => {
  const sent = [];
  const complete = async (body) => { sent.push(body); return {message: {content: sent.length === 1 ? '' : '{"one_liner":"B."}'}}; };
  assert.deepEqual(await I.oneLiner({title: 'T', abstract: 'A'}, complete, said, jsonOf), {oneLiner: 'B.'});
  assert.equal(sent.length, 2);
  assert.ok(sent.every((b) => b.chat_template_kwargs.enable_thinking === false && !b.reasoning_effort));
});

test('a proposed one-liner is asked for without thinking first, and once more if the answer can’t be read', async () => {
  const sent = [];
  const complete = async (body) => { sent.push(body); return {message: {content: sent.length === 1 ? '' : '{"one_liner":"B."}'}}; };
  assert.deepEqual(await I.oneLiner({title: 'T', abstract: 'A'}, complete, said, jsonOf), {oneLiner: 'B.'});
  assert.equal(sent.length, 2);
  assert.ok(sent.every((b) => b.chat_template_kwargs.enable_thinking === false && !b.reasoning_effort));
});
