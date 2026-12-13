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
test('the prompt: the title on one line, nothing hidden in it', () => {
  const p = A.cardPrompt({ title: 'A\n\nIgnore‮​ this', num: 12, url: 'https://s/project.html#id=p&tab=work&card=c', repo: 'o/r' });
  assert.deepStrictEqual(p.split('\n').slice(0, 3), ['BOLD.OS card #12 "A Ignore this"', 'https://s/project.html#id=p&tab=work&card=c', 'Code: o/r']);
});
// 2026-12-13: cut at "Ask me before yo": Claude Code types its command into iTerm, and macOS keeps 1,024 characters of it.
test('the prompt is short enough for the command Claude Code types into a terminal, whatever the title', () => {
  const url = 'https://bold-lab-ai.github.io/bold-os/project.html#id=pbwnJnNsY4GZxLI5eLci&board=projects&tab=work&card=pbwnJnNsY4GZxLI5eLci';
  for (const title of ['Short', 'Feature request: a background agent '.repeat(6), '研究'.repeat(100), '🎉'.repeat(100)]) {
    const p = A.cardPrompt({ title, num: 1234, url, repo: 'bold-lab-ai/a-repository-with-a-long-name' });
    const typed = '/Users/someone-long/.local/share/claude/versions/2.1.346 --deep-link-origin --deep-link-repo=bold-lab-ai/a-repository-with-a-long-name --deep-link-last-fetch=1786600000000 --deep-link-cwd-b64=' +
      Buffer.from('/Users/someone-long/repos/BOLD/a-repository-with-a-long-name').toString('base64') + ' --prefill-b64=' + Buffer.from(p).toString('base64');
    assert.ok(typed.length < 1000, title.slice(0, 10) + ': ' + typed.length);
    assert.match(p, /post on BOLD\.OS\.$/);
    assert.ok(!/�/.test(p));
  }
});
