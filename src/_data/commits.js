// The site's commits, for the changelog (changelog.html, pages/changelog.js):
// [{ hash, at (ms), author, subject }], newest first, read from git at build
// time (the Pages workflow checks out the full history). An author's name is the
// fullest one they have committed under; the bot's rebuild commits are left out.
// `json` is the list as JSON that's safe inside a <script>. `released` is the last 30 days' as JSON, [{ at, subject }],
// `at` being when each reached main (a pull request's, when it was merged): whats-new.json (with the menu's
// pages), which the home letter reads for what's new in BOLD.OS (functions/whats-new.js).
import { execSync } from 'node:child_process';

let list = [], released = [];
try {
  const out = execSync('git log --no-merges --format=%H%x1f%an%x1f%ae%x1f%at%x1f%s%x1e', { encoding: 'utf8', maxBuffer: 1 << 26 });
  const rows = out.split('\x1e').map((r) => r.trim()).filter(Boolean).map((r) => r.split('\x1f'));
  const fullest = {};
  rows.forEach(([, name, email]) => {
    const clean = name.replace(/[“”"]/g, '').trim();
    if (!fullest[email] || clean.length > fullest[email].length) fullest[email] = clean;
  });
  list = rows.filter(([, name]) => !/\[bot\]$/.test(name))
    .map(([hash, , email, at, subject]) => ({ hash, at: Number(at) * 1000, author: fullest[email], subject }));
  // Each commit's own date, or that of the merge that brought it in: main's own line, oldest first, each taking what
  // isn't on it yet.
  const all = new Map(execSync('git log --format=%H%x1f%P%x1f%ct', { encoding: 'utf8', maxBuffer: 1 << 26 }).trim().split('\n')
    .map((r) => r.split('\x1f')).map(([h, parents, at]) => [h, { parents: parents.split(' ').filter(Boolean), at: Number(at) * 1000 }]));
  const line = [], reached = new Map();
  for (let h = all.keys().next().value; h && all.has(h); h = all.get(h).parents[0]) line.push(h);
  line.reverse().forEach((top) => {
    const todo = [top];
    while (todo.length) {
      const h = todo.pop();
      if (reached.has(h) || !all.has(h)) continue;
      reached.set(h, all.get(top).at);
      todo.push(...all.get(h).parents);
    }
  });
  released = list.map((c) => ({ at: reached.get(c.hash) || c.at, subject: c.subject })).filter((c) => c.at > Date.now() - 30 * 86400000);
} catch (e) {
  console.warn('[commits] git log failed; the changelog lists no commits', e.message);
}

export default { list, json: JSON.stringify(list).replace(/</g, '\\u003c'), released: JSON.stringify(released) };
