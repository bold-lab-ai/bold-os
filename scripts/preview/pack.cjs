'use strict';
// The functions, packed to run in a preview (functions/preview-runtime.js). Copies files and writes the entry
// point; never runs them, so it's safe on a pull request's code.
//   pack('pr', { from, to, names })             the functions a pull request changes
//   node pack.cjs base <repo> <to> <described>  the ones shared by every preview
const fs = require('node:fs'), path = require('node:path');
const NAME = /^[A-Za-z][A-Za-z0-9]{0,49}$/;

function pack(kind, { from, to, names, callables }){
  const src = path.join(from, 'functions'), out = path.join(to, 'functions');
  fs.mkdirSync(out, { recursive: true });
  // Plain files only: no links (they could point anywhere), no libraries, no secrets.
  (function copy(a, b){
    for (const e of fs.readdirSync(a, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const x = path.join(a, e.name), y = path.join(b, e.name);
      if (e.isDirectory()) { fs.mkdirSync(y, { recursive: true }); copy(x, y); }
      else if (e.isFile()) fs.copyFileSync(x, y);
    }
  })(src, out);
  // What the deploy copies in (firebase.json predeploy).
  for (const f of ['card-model.js', 'search-rank.js']) {
    const x = path.join(from, 'src/assets/js', f);
    if (fs.lstatSync(x).isFile()) fs.copyFileSync(x, path.join(out, f));
  }
  // The runtime is ours (this checkout's), whatever the pull request says it is.
  for (const f of ['preview-runtime.js', 'preview-db.js', 'preview-outbox.js']) fs.copyFileSync(path.join(__dirname, '../../functions', f), path.join(out, f));
  // Code from before previews would open the live site's database (its account couldn't, but it would never work).
  if (!/require\('\.\/preview-db'\)\.open\(admin\)/.test(fs.readFileSync(path.join(out, 'index.js'), 'utf8'))) throw new Error('functions/index.js doesn’t open its database through preview-db.js.');
  const list = kind === 'base' ? callables : names.map((name) => ({ name }));
  for (const d of list) if (!NAME.test(d.name)) throw new Error('Not a function’s name: ' + d.name);
  fs.writeFileSync(path.join(out, 'preview-entry.js'), kind === 'base' ? baseEntry(list) : prEntry(list));
  const pkg = JSON.parse(fs.readFileSync(path.join(out, 'package.json'), 'utf8'));
  pkg.main = 'preview-entry.js';
  delete pkg.scripts;   // nothing of theirs runs while it's built
  fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify(pkg, null, 2));
  if (kind === 'base') fs.writeFileSync(path.join(to, 'firebase.json'), JSON.stringify({ functions: [{ source: 'functions', codebase: 'preview' }] }, null, 2));
  return out;
}
const prEntry = (list) => 'module.exports = require("./preview-runtime").pullRequest(' + JSON.stringify(list.map((d) => d.name)) + ');\n';
const baseEntry = (list) => `const { onRequest } = require('firebase-functions/v2/https');
const list = ${JSON.stringify(list.map((d) => ({ name: d.name, timeout: d.timeout || 60 })))};
const run = require('./preview-runtime').base(list.map((d) => d.name));
exports.base = {};
for (const d of list) exports.base[d.name.toLowerCase()] = onRequest({ region: 'europe-west2', invoker: 'public', maxInstances: 2, memory: '512MiB',
  timeoutSeconds: d.timeout, serviceAccount: 'preview-runtime@bold-d7ff2.iam.gserviceaccount.com' }, run[d.name]);
`;
module.exports = { pack };
if (require.main === module) {
  const [, , kind, from, to, described] = process.argv;
  if (kind !== 'base') throw new Error('node pack.cjs base <repo> <to> <described.json>');
  const callables = JSON.parse(fs.readFileSync(described, 'utf8')).filter((d) => d.kind === 'callable');
  console.log(pack('base', { from, to, callables }), callables.length + ' functions');
}
