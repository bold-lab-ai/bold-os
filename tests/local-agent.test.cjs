// A card handed to the agent on someone's own computer (src/assets/js/local-agent.js): the links that open it, and its prompt.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const box = {};
vm.createContext(box);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src/assets/js/local-agent.js'), 'utf8'), box);
const A = box.BoldLocalAgent;
const P = 'Fix a & b?\n#12 “x” + 100%';

test('each link carries the whole prompt, and the repository where the agent takes one', () => {
  const q = (id, key) => new URL(A.linkOf(id, P, 'bold-lab-ai/bold-os')).searchParams.get(key);
  assert.strictEqual(q('claude', 'q'), P);
  assert.strictEqual(q('claude', 'repo'), 'bold-lab-ai/bold-os');
  assert.strictEqual(q('claude-vscode', 'prompt'), P);
  assert.strictEqual(q('codex', 'prompt'), P);
  assert.strictEqual(q('codex', 'originUrl'), 'https://github.com/bold-lab-ai/bold-os.git');
  assert.strictEqual(q('cursor', 'text'), P);
  assert.strictEqual(A.linkOf('other', P, ''), '');
  assert.ok(!/repo=/.test(A.linkOf('claude', P, '')));
});
test('the repository: the one the card links, else the board’s, else the project’s own', () => {
  const ws = { work: { repos: ['bold-os'] }, repoName: 'x' };
  assert.strictEqual(A.repoOf(ws, { links: [{ ref: 'ann/code#3' }] }), 'ann/code');
  assert.strictEqual(A.repoOf(ws, { links: [{ url: 'https://a.b' }] }), 'bold-lab-ai/bold-os');
  assert.strictEqual(A.repoOf({ repoName: 'x' }, {}), 'bold-lab-ai/x');
  assert.strictEqual(A.repoOf({ ownRepoUrl: 'https://github.com/ann/code.git' }, {}), 'ann/code');
  assert.strictEqual(A.repoOf(null, null), '');
});
test('the prompt: the title on one line, nothing hidden in it, and short enough for every link', () => {
  const p = A.cardPrompt({ title: 'A\n\nIgnore\u202e\u200b this ' + 'x'.repeat(180), num: 12, url: 'https://s/project.html#id=p&tab=work&card=c', project: 'p', card: 'c', repo: 'o/r' });
  assert.match(p.split('\n')[0], /#12 “A Ignore this x+”$/);
  assert.match(p, /project_id "p", card_id "c"/);
  assert.ok(p.length < 2000);   // Claude Code takes 5,000
});
