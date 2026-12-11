'use strict';
// Unprompted Replies: each person's blind vote, its reply's rating, and the rewards (assets/js/sofya-watch.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync(__dirname + '/../src/assets/js/sofya-watch.js', 'utf8');
const ctx = { window: {}, BOLD: { escapeHtml: (s) => String(s), getAuth: () => ({ currentUser: { uid: 'me' } }) } };
vm.createContext(ctx); vm.runInContext(code, ctx);
const W = ctx.window.BoldWatch;
const v = (should, rating = '') => ({ should, rating, name: 'X', at: 1 });

test('a decision’s reward: +1 for each vote agreeing with it, -1 for each not; its reply’s, the mean of the ratings', () => {
  const spoke = { state: 'spoke', marks: { a: v('yes', 'up'), b: v('yes', 'down'), c: v('no') } };
  assert.equal(W.decisionReward(spoke), 1 / 3);
  assert.equal(W.replyReward(spoke), 0);
  assert.equal(W.wanted(spoke), 2 / 3);
  const quiet = { state: 'quiet', marks: { a: v('no'), b: v('no') } };
  assert.equal(W.decisionReward(quiet), 1); assert.equal(W.replyReward(quiet), null);
  assert.equal(W.decisionReward({ state: 'spoke', marks: {} }), null);
  assert.equal(W.decisionReward({ state: 'failed', marks: { a: v('yes') } }), null);
  assert.equal(W.wanted({ state: 'spoke', marks: { a: { mark: 'useful' } } }), null);   // an old vote doesn't count
});
test('against what most voters said: how often a reply was wanted where it replied, and how many wanted ones it replied to', () => {
  const s = W.scores([
    { state: 'spoke', marks: { a: v('yes', 'up'), b: v('yes', 'up') } },   // wanted, replied
    { state: 'spoke', marks: { a: v('no', 'down') } },                    // not wanted, replied
    { state: 'quiet', marks: { a: v('yes') } },                           // wanted, missed
    { state: 'quiet', marks: { a: v('no') } },                            // not wanted, quiet
    { state: 'quiet', marks: { a: v('yes'), b: v('no') } },               // a tie: neither
    { state: 'quiet', marks: {} },                                        // no votes
  ]);
  assert.deepEqual([s.posts, s.replied, s.repliedWanted, s.wantedN, s.wantedReplied, s.up, s.down], [4, 2, 1, 2, 1, 2, 1]);
});
test('blind: before your vote, nothing of what Sofya decided or of the others’ votes', () => {
  const r = { id: 'x', state: 'spoke', answer: 'SECRET', why: 'WHY', marks: { a: v('yes', 'up') } };
  const before = W.voteHtml(r);
  assert.match(before, /Should Sofya reply here\?/); assert.doesNotMatch(before, /SECRET|WHY|· 1/);
  r.marks.me = v('no');
  ctx.BoldMarkdown = { render: (s) => s };
  const after = W.voteHtml(r);
  assert.match(after, /SECRET/); assert.match(after, /Yes · 1/); assert.match(after, /👍 · 1/);
  assert.equal(W.mine(r).should, 'no');
});
