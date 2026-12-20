// The pitch and the one-liner are Markdown (project-pitch.js, markdown.js): shown with it, read as plain text elsewhere.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const P = require('../functions/project-pitch');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ctx = { window: {}, BOLD: { escapeHtml: esc, TAG: /@\[([^\]]+)\]\((U[A-Z0-9]+)\)/g, IMAGE: /!\[([^\]]*)\]\((https:\/\/[^)\s]+)\)/g, imageHtml: () => '<img>', SLACK_TEAM: 'T' } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/markdown.js'), 'utf8'), ctx);

test('as plain text: without its marks, its maths, code and lists as they are', () => {
  assert.equal(P.plain('**Runs** *fail*, see [the log](https://x.org/a) and ~~not~~ `a*b*c`.'), 'Runs fail, see the log and not a*b*c.');
  assert.equal(P.plain('## Plan\n- **one**\n- two\n![plot](https://x.org/p.png)'), 'Plan\n- one\n- two');
  assert.equal(P.plain('Drift of $a*b*c$ and $$x **y** z$$.'), 'Drift of $a*b*c$ and $$x **y** z$$.');
  for (const s of ['2 * 3 * 4, at 5*6', 'snake_case and __init__', 'costs $5 or $6', 'Just words: nothing to take out.', '$\\|g_l\\|_2$ over time']) assert.equal(P.plain(s), s);
  assert.equal(P.plain(null), '');
});
test('a list, Slack and the abstract read it plain; its conversation and the page keep the Markdown', () => {
  const p = { problem: '**Long** runs [diverge](https://x.org).', why: '- waste\n- time' };
  assert.equal(P.summary(p), 'Long runs diverge.');
  assert.equal(P.text(p), 'Problem and motivation\nLong runs diverge.\n\nWhy should we solve it?\n- waste\n- time');
  assert.match(P.markdown(p), /\*\*Long\*\* runs \[diverge\]/);
  assert.equal(P.normalize(p).problem, p.problem);
});
test('the one-liner: marks in the line, never a list, a heading or markup of its own', () => {
  const one = ctx.window.BoldMarkdown.inline;
  assert.equal(one('AI that *listens*, **always**.'), 'AI that <em>listens</em>, <strong>always</strong>.');
  assert.equal(one('# 1. <b>x</b>'), '# 1. &lt;b&gt;x&lt;/b&gt;');
  assert.equal(one('[x](javascript:alert(1))').includes('<a'), false);
});
