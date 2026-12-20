// A proposed change nobody decides is accepted by itself (functions/branches.js dueAt): 7 days after it opened, or
// after its last commit, so a late change still gets its week; never a draft or one already decided.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const B = require('../functions/branches');
const DAY = 86400000;

test('due 7 days after it opened, or after its last commit if later', () => {
  assert.equal(B.AUTO_DAYS, 7);
  assert.equal(B.dueAt({status: 'open', at: 1000, editedAt: 1000}), 1000 + 7 * DAY);
  assert.equal(B.dueAt({status: 'open', at: 1000, editedAt: 1000 + 3 * DAY}), 1000 + 10 * DAY);
  assert.equal(B.dueAt({status: 'open', at: 1000, readyAt: 1000 + 2 * DAY, editedAt: 1000}), 1000 + 9 * DAY, 'a draft counts from when it was marked ready');
});

test('only an open branch is ever due', () => {
  const b = {status: 'open', at: 0, editedAt: 0};
  assert.equal(B.isDue(b, 7 * DAY - 1), false);
  assert.equal(B.isDue(b, 7 * DAY), true);
  for (const status of ['draft', 'accepted', 'declined', 'withdrawn']) assert.equal(B.isDue(Object.assign({}, b, {status}), 100 * DAY), false, status);
  assert.equal(B.isDue(null, 100 * DAY), false);
});

test('one that changes a prompt of Jude’s is never accepted by itself', () => {
  const b = {status: 'open', at: 0, editedAt: 0};
  assert.equal(B.dueAt(Object.assign({pages: ['skills/sofya-one-liner']}, b)), 0);
  assert.equal(B.isDue(Object.assign({pages: ['guides/x', 'skills/home-letter']}, b), 100 * DAY), false);
  assert.equal(B.isDue(Object.assign({pages: ['skills/bold-presenting']}, b), 100 * DAY), true);
});

test('the page says when: the first 09:00 in London once the 7 days are over, in winter and summer', () => {
  const ctx = {window: {}, Intl, Date, Math, Number};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/assets/js/proposal-model.js'), 'utf8'), ctx);
  const at = (from, now) => new Date(ctx.window.BoldProposals.autoAt(Date.parse(from), now && Date.parse(now))).toISOString();
  assert.equal(at('2026-12-18T14:39:40Z'), '2026-12-26T09:00:00.000Z', 'the morning after');
  assert.equal(at('2026-12-18T08:30:00Z'), '2026-12-25T09:00:00.000Z', 'the same morning');
  assert.equal(at('2026-12-18T09:00:00Z'), '2026-12-25T09:00:00.000Z');
  assert.equal(at('2026-07-01T12:00:00Z'), '2026-07-09T08:00:00.000Z', 'BST');
  assert.equal(at('2026-12-01T12:00:00Z', '2026-12-18T10:00:00Z'), '2026-12-19T09:00:00.000Z', 'overdue: the next time it’s tried');
});
