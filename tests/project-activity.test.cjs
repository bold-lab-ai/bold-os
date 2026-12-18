const test = require('node:test');
const assert = require('node:assert');
const A = require('../functions/project-activity');

test('a card edit names every field changed, and nothing for bookkeeping', () => {
  assert.strictEqual(A.cardChange({ title: 'A', updatedAt: 1 }, { title: 'A', updatedAt: 2 }), null);
  assert.strictEqual(A.cardChange({ title: 'A', compute: 'x' }, { title: 'B', compute: 'y' }).text, 'Changed the title and the compute');
  assert.strictEqual(A.cardChange({ authors: [] }, { authors: [{ name: 'X' }], oneLiner: 'z', title: 't' }).text, 'Changed the title, the one-liner and the authors');
  assert.strictEqual(A.cardChange(null, { title: 'A' }), null);
});

test('a card edit by an agent is marked', () => {
  assert.strictEqual(A.cardChange({ title: 'A' }, { title: 'B', agentEdit: { by: 'x' } }).agent, true);
  assert.strictEqual(A.cardChange({ title: 'A', agentEdit: { by: 'x' } }, { title: 'B', agentEdit: { by: 'x' } }).agent, false);
});

test('a workspace says who joined and left, and what else changed', () => {
  const out = A.workspaceChanges({ joined: ['a@x.org', 'b@x.org'], meeting: null }, { joined: ['B@x.org', 'c@x.org'], meeting: { day: 'mon' }, pausedAt: 5, work: { on: true } });
  assert.deepStrictEqual(out.map((x) => [x.by, x.text]), [
    ['c@x.org', 'Joined the project'], ['a@x.org', 'Left the project'], ['', 'Set up its meeting'], ['', 'Paused'], ['', 'Added its board']]);
  assert.deepStrictEqual(A.workspaceChanges({ title: 'a' }, { title: 'b' }), []);
  assert.deepStrictEqual(A.workspaceChanges({ a: 1 }, null), []);
});
