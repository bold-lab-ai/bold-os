'use strict';
// The agent's changes since the last commit, as JSON: { files: [{ path, mode, content (base64), or null if it's gone }], body: PR.md's }.
// Runs as the agent's own user (scripts/build/runner.mjs), so it can read nothing the agent couldn't.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const git = (...a) => execFileSync('git', ['-c', 'core.quotePath=false', ...a], { maxBuffer: 64e6 }).toString();
// Filled in in place of PR.md: taken as it, and put back.
const TEMPLATE = '.github/pull_request_template.md';
git('add', '-A');
if (git('diff', '--cached', '--name-only', 'HEAD', '--', TEMPLATE).trim()) {
  if (fs.lstatSync(TEMPLATE, { throwIfNoEntry: false })?.isFile()) fs.renameSync(TEMPLATE, 'PR.md');
  git('checkout', 'HEAD', '--', TEMPLATE);
  git('add', '-A');
}
const files = git('diff', '--cached', '--no-renames', '--name-only', '-z', 'HEAD').split('\0').filter((p) => p && p !== 'PR.md' && !/(^|\/)node_modules(\/|$)/.test(p)).map((path) => {
  const st = fs.lstatSync(path, { throwIfNoEntry: false });
  if (!st) return { path, content: null };
  if (!st.isFile()) return { path, mode: 'other', content: '' };
  return { path, mode: st.mode & 0o100 ? '100755' : '100644', content: fs.readFileSync(path).toString('base64') };
});
let body = '';
try { body = fs.readFileSync('PR.md', 'utf8'); } catch (e){ /* none */ }
process.stdout.write(JSON.stringify({ files, body }));
