'use strict';
// What a pull request's preview needs (docs/PREVIEWS.md): pure, no I/O. Everything it's given comes from
// the pull request, so nothing is trusted: names are checked against the shapes allowed, and the rest dropped.
const NAME = /^[A-Za-z][A-Za-z0-9]{0,49}$/;
const PAGE = /^[a-z0-9][a-z0-9/-]*\.html(?:[?#][A-Za-z0-9_=&%.~#-]*)?$/;
const EVENTS = /^google\.cloud\.firestore\.document\.v1\.(created|updated|written|deleted)(\.withAuthContext)?$/;
const PART = '(?:[A-Za-z0-9_-]+|\\{[A-Za-z][A-Za-z0-9_]*\\})', DOCUMENT = new RegExp('^' + PART + '(?:/' + PART + ')+$');
const MEMORY = [256, 512, 1024, 2048];

// The template's ```preview block → { pages, functions, extra_triggers, migrate, copy }, or null if
// there's none. `key: value`, `key: [a, b]`, or `key:` and then `- a` lines; # starts a comment.
function readBlock(body){
  const m = /^```preview[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/m.exec(String(body || '').replace(/<!--[\s\S]*?-->/g, ''));
  if (!m) return null;
  const out = { pages: [], functions: [], extra_triggers: [], migrate: '', copy: false };
  let key = '';
  const put = (k, v) => {
    v = v.replace(/^["']|["']$/g, '').trim();
    if (!v) return;
    if (Array.isArray(out[k])) out[k].push(v);
    else if (k === 'copy') out.copy = /^(yes|true)$/i.test(v);
    else out[k] = /^(none|no)$/i.test(v) ? '' : v;
  };
  for (const raw of m[1].split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').trimEnd(), item = /^\s*-\s+(.*)$/.exec(line), pair = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (item && key) put(key, item[1]);
    else if (pair && pair[1] in out) {
      key = pair[1];
      const list = /^\[(.*)\]$/.exec(pair[2]);
      (list ? list[1].split(',') : [pair[2]]).forEach((v) => put(key, v.trim()));
    } else if (line.trim()) key = '';
  }
  return out;
}

const touches = (files, re) => files.some((f) => re.test(f));
const BACKEND = /^(functions\/|firebase\/firestore\.(rules|indexes\.json)$|firebase\.json$)/;

// described: what `describe.cjs` found in the pull request's functions: [{ name, kind, event, document, timeout, memory }].
function plan({ pr, body, files, described }){
  if (!Number.isInteger(pr) || pr < 1 || pr > 999999) throw new Error('Not a pull request’s number: ' + pr);
  files = files || [];
  const block = readBlock(body) || readBlock('```preview\n```'), problems = [], notes = [], functions = [];
  const backend = touches(files, BACKEND) || block.copy;
  const known = new Map((described || []).filter((d) => d && NAME.test(d.name)).map((d) => [d.name, d]));
  const listed = [...new Set(block.functions.concat(block.extra_triggers))];
  if (backend) {
    for (const name of listed) {
      const d = NAME.test(name) ? known.get(name) : null;
      if (!d) problems.push('`' + name.replace(/[^\w.-]/g, '').slice(0, 50) + '` isn’t one of the functions in this pull request. Use its exact name in `functions/`.');
      else if (d.kind === 'callable') functions.push(clean(d));
      else if (d.kind === 'trigger' && EVENTS.test(d.event) && DOCUMENT.test(d.document)) functions.push(clean(d));
      else notes.push('`' + name + '` doesn’t run in previews (only functions that pages call, and database triggers, do).');
    }
    if (touches(files, /^functions\/.+\.js$/) && !block.functions.length) problems.push('This changes `functions/`, but `functions:` in the description’s preview block is empty. List every function it changes, and every function that uses code it changes.');
    notes.push('Database triggers this doesn’t list don’t run here, and nothing scheduled does.');
  } else if (listed.length) problems.push('The preview block lists functions, but nothing in `functions/` changes.');
  if (touches(files, /^firebase\/storage\.rules$/)) notes.push('The file storage rules it changes aren’t in effect here.');
  if (block.migrate) notes.push('Its data migration hasn’t been run here.');
  return {
    pr, kind: backend ? 'copy' : 'pages', db: backend ? 'pr-' + pr : '', functions, problems, notes,
    pages: block.pages.filter((p) => PAGE.test(p)).slice(0, 10),
  };
}
function clean(d){
  const out = { name: d.name, kind: d.kind };
  if (d.kind === 'trigger') { out.event = d.event; out.document = d.document; }
  out.timeout = Number.isInteger(d.timeout) && d.timeout > 0 && d.timeout <= 540 ? d.timeout : 60;
  out.memory = MEMORY.includes(d.memory) ? d.memory : 512;
  return out;
}
// What the site's build is told (BOLD_PREVIEW).
const siteConfig = (p) => ({ pr: p.pr, db: p.db, functions: p.functions.filter((f) => f.kind === 'callable').map((f) => f.name.toLowerCase()) });

module.exports = { plan, readBlock, siteConfig };

// node plan.cjs <in.json> → the plan; in: { pr, body, files, described }.
if (require.main === module) {
  const p = plan(JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8')));
  process.stdout.write(JSON.stringify(process.argv[3] === '--site' ? siteConfig(p) : p) + '\n');
}
