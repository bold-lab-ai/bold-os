'use strict';
// Sofya's tools, the same everywhere, and what it asks to do (functions/agent-actions.js).
const test = require('node:test');
const assert = require('node:assert');
const A = require('../functions/agent-actions.js');
const via = require('../functions/agent-via.js');

function setUp(extraTools = []){
  const docs = {}, ran = [], logged = []; let n = 0, t = 1e12;
  const doc = (p) => ({ id: p.split('/').pop(), get: async () => ({ data: () => docs[p] }), set: async (d) => { docs[p] = d; }, update: async (d) => { docs[p] = Object.assign({}, docs[p], d); } });
  const db = { doc, collection: (c) => ({ doc: (id) => doc(c + '/' + (id || 'a' + (++n))) }), runTransaction: async (f) => f({ get: (r) => r.get(), update: (r, d) => r.update(d) }) };
  const tool = (name, write, run, required) => ({ name, description: name, write, inputSchema: { type: 'object', properties: {}, required }, run: async (who, args) => { ran.push([name, who.email, who.write, via.current() && via.current().approvedBy]); return run ? run(who, args) : { ok: true, mail: 'x@y.com' }; } });
  const tools = [...extraTools, tool('search', false), tool('work', true), tool('comments', true, () => { Object.assign(docs['guides/g/comments/c1'], via.on('guides/g/comments', 'create')); return { url: 'https://b.example/guide.html' }; }, ['page']),
    tool('projects', true, () => { throw Object.assign(new Error('The title can’t be blank.'), { status: 400 }); })];
  const api = { list: async (who) => tools.filter((x) => !x.write || who.write), named: async (who, name) => tools.find((x) => x.name === name), describe: async (a) => (a.project_id ? { project_id: 'World models' } : {}), log: (who, name) => logged.push([who.prefix, name]) };
  return { docs, ran, logged, later: (ms) => { t += ms; }, m: A({ db, logger: { error(){}, warn(){} }, api, agentName: () => 'Sofya', now: () => t }) };
}
const ANN = { email: 'Ann@x.com', name: 'Ann' };

test('every tool its person has; reading runs at once, with no email in it', async () => {
  const s = setUp(), k = await s.m.kit(ANN, {});
  assert.deepEqual(k.tools.map((t) => t.name), ['search', 'work', 'comments', 'projects']);
  assert.doesNotMatch(await k.run('search', {}), /x@y/);
  await k.run('work', { action: 'list', project_id: 'p' });   // an acting tool's reading action
  assert.deepEqual(s.ran.map((r) => [r[0], r[2]]), [['search', false], ['work', false]]);
  assert.deepEqual(k.asked, []);
  assert.match(await k.run('nope', {}), /^Error: No such tool/);
});
test('what changes something waits: shown in full, asked once, run only when approved, as them, and marked', async () => {
  const s = setUp(), k = await s.m.kit(ANN, {});
  assert.match(await k.run('comments', { action: 'add' }), /^Error: Give page/);
  const args = { action: 'add', page: 'g', text: 'Hello', project_id: 'p1' };
  assert.match(await k.run('comments', args), /^Not done/); await k.run('comments', args);
  assert.equal(k.asked.length, 1); assert.equal(s.ran.length, 0);
  const d = s.docs['agentActions/' + k.asked[0]];
  assert.deepEqual([d.title, d.for, d.status], ['Add a comment', 'ann@x.com', 'waiting']);
  assert.deepEqual(d.details, [{ label: 'Page', value: 'g' }, { label: 'Text', value: 'Hello' }, { label: 'Project', value: 'World models' }]);
  assert.equal((await s.m.read('ANN@x.com', k.asked[0])).title, 'Add a comment');
  await assert.rejects(s.m.read('bo@x.com', k.asked[0]), /isn’t yours/);
  await assert.rejects(s.m.decide({ email: 'bo@x.com', name: 'Bo' }, k.asked[0], true), /isn’t yours/);
  assert.equal(s.ran.length, 0);
  assert.match(await s.m.outcomes(k.asked, 'ann@x.com'), /Add a comment: not decided yet/); assert.equal(await s.m.outcomes(k.asked, 'bo@x.com'), '');
  s.docs['guides/g/comments/c1'] = { text: 'Hello' };
  assert.deepEqual(await s.m.decide(ANN, k.asked[0], true), { status: 'done', url: 'https://b.example/guide.html' });
  assert.deepEqual(s.ran, [['comments', 'ann@x.com', true, 'Ann']]); assert.deepEqual(s.logged, [['agent-sofya', 'comments']]);
  const by = s.docs['guides/g/comments/c1'].byAgent; assert.deepEqual([by.agent, by.approvedBy], ['sofya', 'Ann']);
  await s.m.decide(ANN, k.asked[0], true); assert.equal(s.ran.length, 1);   // pressed twice: done once
});
test('declined, old, or failing: nothing is done, and it says why', async () => {
  const s = setUp(), k = await s.m.kit(ANN, {});
  for (const text of ['a', 'b']) await k.run('comments', { action: 'add', page: 'g', text });
  await k.run('projects', { action: 'update', title: '' });
  assert.equal((await s.m.decide(ANN, k.asked[0], false)).status, 'declined');
  assert.equal((await s.m.decide(ANN, k.asked[0], true)).status, 'declined');
  assert.match((await s.m.decide(ANN, k.asked[2], true)).error, /can’t be blank/);
  s.later(8 * 86400000);
  await assert.rejects(s.m.decide(ANN, k.asked[1], true), /more than 7 days/);
  assert.deepEqual(s.ran.map((r) => r[0]), ['projects']);
});
test('what’s said while it runs is marked once; outside it, never', async () => {
  assert.equal(via.marked('Hi'), 'Hi'); assert.deepEqual(via.field(), {});
  await via.run({ name: 'Sofya', approvedBy: 'Ann' }, async () => { await null; assert.equal(via.marked(via.marked('Hi')), 'Hi · by Sofya (AI), approved by Ann'); });
  assert.equal(A.warnOf({ name: 'work' }, { action: 'remove' }), 'This can’t be undone.');
  assert.equal(A.titleOf('lab_meetings', { action: 'release' }), 'Lab meetings: release');
});

test('only the person who approved a public OpenReview lookup gets the schema in the next turn', async () => {
  const id = 'Venue.cc/2027/Conference/-/Submission';
  const fields = Array.from({ length: 17 }, (_, i) => ({
    key: 'field_' + i, type: 'string', required: i === 0, maxLength: 250, description: 'Private contact person@example.test'
  }));
  let calls = 0;
  const { WRITE } = require('../functions/api-actions')({ act: async (who, name, data) => {
    assert.equal(name, 'openReviewFields');
    assert.deepEqual(data, { invitationId: id });
    calls++;
    return { fields, due: 12345, expires: 67890 };
  } });
  const s = setUp([WRITE.find(t => t.name === 'openreview_fields')]);
  const k = await s.m.kit(ANN, {});
  await k.run('openreview_fields', { invitation_id: id });
  assert.equal(calls, 0);
  assert.doesNotMatch(await s.m.outcomes(k.asked, ANN.email), /field_0/);
  const [action] = k.asked;
  await s.m.decide(ANN, action, true);
  await s.m.decide(ANN, action, true);
  assert.equal(calls, 1);
  const next = await s.m.outcomes(k.asked, ANN.email);
  assert.ok(next.includes(id));
  assert.ok(next.includes('"due":12345'));
  assert.ok(next.includes('"expires":67890'));
  assert.equal((next.match(/"key":"field_/g) || []).length, 17);
  assert.match(next, /"required":true,"maxLength":250/);
  assert.doesNotMatch(next, /Private contact|person@|description/);
  assert.equal(await s.m.outcomes(k.asked, 'bo@x.com'), '');
  const other = await s.m.kit(ANN, {});
  await other.run('openreview_fields', { invitation_id: id });
  await s.m.decide(ANN, other.asked[0], false);
  assert.equal(calls, 1);
  assert.doesNotMatch(await s.m.outcomes(other.asked, ANN.email), /field_0/);
});
