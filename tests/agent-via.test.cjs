'use strict';
// What somebody's agent does says it's AI: on what's written, and in every message it leads to (functions/agent-via.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const via = require('../functions/agent-via.js');

const ANN = via.own({ name: 'Ann' }, 1000);
const snap = (d) => ({ exists: !!d, data: () => d });

test('a person’s own agent is named as theirs, with no approval claimed', async () => {
  assert.equal(via.words(ANN), 'by Ann’s agent (AI)');
  await via.run(ANN, async () => {
    await null;
    assert.equal(via.marked('Hi'), 'Hi · by Ann’s agent (AI)');
    assert.equal(via.actor('Ann'), 'Ann (AI)');
  });
  assert.equal(via.marked('Hi'), 'Hi'); assert.equal(via.actor('Ann'), 'Ann');
});
test('what it makes and what it changes are marked apart, only where the rules take it', () => {
  via.run(ANN, () => {
    assert.deepEqual(via.on('guides/g/comments', 'create'), { byAgent: ANN });
    assert.deepEqual(via.on('projectWorkspaces/p/work/c', 'set', { updatedAt: 7 }), { agentEdit: Object.assign({}, ANN, { at: 7 }) });
    assert.deepEqual(via.on('members/author', 'update', { updatedAt: 8 }), { agentEdit: Object.assign({}, ANN, { at: 8 }) });
    assert.deepEqual(via.on('people/author', 'update'), {});
  });
  assert.deepEqual(via.on('guides/g/comments', 'create'), {});
});
test('a trigger runs inside the mark of the write it answers, and of no other', async () => {
  const said = [], make = via.triggers({ w: (o, fn) => fn }).w({}, async () => { await null; said.push(via.marked('Hi')); });
  const time = new Date(2000).toISOString();
  await make({ time, data: snap({ byAgent: ANN }) });                                                       // it made it
  await make({ time, data: { before: snap({ byAgent: ANN }), after: snap({ byAgent: ANN, title: 'x' }) } }); // Ann changed it since
  await make({ time, data: { before: snap({}), after: snap({ agentEdit: ANN }) } });                         // it changed it
  await make({ time, data: { before: snap({ byAgent: ANN }), after: snap(null) } });                         // removed
  await make({ time: new Date(3600000).toISOString(), data: snap({ byAgent: ANN }) });                       // copied from an old comment
  await make({ time, data: snap({ title: 'x' }) });
  const ai = 'Hi · by Ann’s agent (AI)';
  assert.deepEqual(said, [ai, 'Hi', ai, 'Hi', 'Hi', 'Hi']);
});
test('a tool run with someone’s token runs inside their agent’s mark, over MCP and REST', () => {
  const api = fs.readFileSync(require.resolve('../functions/api.js'), 'utf8');
  assert.equal(api.match(/await asAgent\(who, tool, /g).length, 2);
  assert.doesNotMatch(api, /const out = await tool\.run\(/);
});
