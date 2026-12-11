'use strict';
// Sofya's trial: each person's vote, and a suggestion's reward (assets/js/sofya-watch.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync(__dirname + '/../src/assets/js/sofya-watch.js', 'utf8');
const ctx = { window: {}, document: { addEventListener(){} }, BOLD: { escapeHtml: (s) => String(s), getAuth: () => ({ currentUser: { uid: 'me' } }) } };
vm.createContext(ctx); vm.runInContext(code, ctx);
const W = ctx.window.BoldWatch;
const v = (mark) => ({ mark, name: 'X', at: 1 });

test('a suggestion’s reward is the mean of everyone’s votes; none, no reward', () => {
  assert.equal(W.reward({ marks: {} }), null);
  assert.equal(W.reward({ marks: { a: v('useful'), b: v('useful'), c: v('not') } }), 1 / 3);
  assert.equal(W.reward({ marks: { a: v('right'), b: v('missed') } }), 0);
  assert.equal(W.reward({ marks: { a: v('useful'), b: { mark: 'odd' } } }), 1);
  assert.equal(W.signed(-0.5), '−0.50'); assert.equal(W.signed(1 / 3), '+0.33');
});
test('each person’s own vote is theirs', () => {
  assert.equal(W.mine({ marks: { me: v('not'), you: v('useful') } }), 'not');
  assert.equal(W.mine({ marks: { you: v('useful') } }), '');
});
