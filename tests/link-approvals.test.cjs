// An incoming link's approval: a project's owner approves a link to it, or it's approved by itself
// after seven days. The pure halves: what a card's "Part of" changed to (parentsDiff), which of its
// links count as effective (linkRecord, effectiveParents), and the row's id (linkApprovalId).
// Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const research = require('../functions/research-map.js');
const { linkApprovalId } = require('../functions/index.js')._internal;

const LINKS = [
  { parent: 'moon-a', child: 'stone-1', status: 'pending', at: 1, dueAt: 2 },
  { parent: 'moon-a', child: 'stone-2', status: 'declined', at: 1, dueAt: 2, decidedByName: 'Ann', note: 'Not this one' },
  { parent: 'north-1', child: 'moon-a', status: 'approved', at: 1, dueAt: 2 },
];

test('parentsDiff: what "Part of" gained and dropped', () => {
  assert.deepStrictEqual(research.parentsDiff({ parents: ['a', 'b'] }, { parents: ['b', 'c'] }), { added: ['c'], removed: ['a'] });
  assert.deepStrictEqual(research.parentsDiff({ parents: ['a'] }, { parents: ['a'] }), { added: [], removed: [] });
  assert.deepStrictEqual(research.parentsDiff({}, { parents: ['a'] }), { added: ['a'], removed: [] }, 'a new card links everything it names');
  assert.deepStrictEqual(research.parentsDiff({ parents: ['a'] }, {}), { added: [], removed: ['a'] }, 'a card left without a venue');
  assert.deepStrictEqual(research.parentsDiff({ parents: ['a'] }, { level: 'moonshot' }), { added: [], removed: ['a'] }, 'an empty "Part of"');
});

test('linkRecord: a row is a link not yet approved; none, or an approved one, counts', () => {
  assert.strictEqual(research.linkRecord([], 'moon-a', 'stone-1'), null, 'a link from before the rule has no row');
  assert.strictEqual(research.linkRecord(LINKS, 'moon-a', 'stone-1').status, 'pending');
  assert.strictEqual(research.linkRecord(LINKS, 'moon-a', 'stone-2').status, 'declined');
  assert.strictEqual(research.linkRecord(LINKS, 'north-1', 'moon-a'), null, 'an approved row counts as approved');
  assert.strictEqual(research.linkRecord(LINKS, 'stone-1', 'moon-a'), null, 'the direction matters');
});

test('effectiveParents: pending and declined links don’t count, the rest do', () => {
  assert.deepStrictEqual(research.effectiveParents('stone-1', ['moon-a', 'moon-b'], LINKS), ['moon-b']);
  assert.deepStrictEqual(research.effectiveParents('stone-2', ['moon-a', 'moon-b'], LINKS), ['moon-b'], 'declined too');
  assert.deepStrictEqual(research.effectiveParents('moon-a', ['north-1'], LINKS), ['north-1'], 'an approved row counts');
  assert.deepStrictEqual(research.effectiveParents('stone-3', ['moon-a'], LINKS), ['moon-a'], 'no row counts');
});

test('a row is the link’s, by its parent and child', () => {
  assert.strictEqual(linkApprovalId('moon-a', 'stone-1'), 'moon-a_stone-1');
});
