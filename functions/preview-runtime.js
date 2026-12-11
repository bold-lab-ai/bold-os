'use strict';

// Runs the functions in a pull request's preview (docs/PREVIEWS.md). Never loaded on the live site:
// scripts/preview/pack.cjs makes an entry point that uses it.
// - pullRequest(): the functions a pull request changes, on its own copy (BOLD_PREVIEW_DB).
// - base(names): the unchanged ones that pages call, shared by every pull request: each call says
//   which copy (?db=pr-201).
// The code is loaded once per database, not switched by call: the functions keep things in memory
// (who may see what, the pilots…), and one pull request must never see another's.
process.env.BOLD_PREVIEW = '1';
const path = require('node:path');
const previewDb = require('./preview-db');

// The secrets the functions name: none here, so they read as this instead of failing.
for (const s of ['SLACK_BOT_TOKEN', 'SLACK_SIGNING_SECRET', 'GOOGLE_OAUTH', 'GITHUB_APP', 'ANTHROPIC_API_KEY', 'BOLD_LLM_KEY', 'API_KEYS_SECRET']) {
  if (!process.env[s]) process.env[s] = /OAUTH|APP$/.test(s) ? '{}' : 'preview';
}
require('./preview-outbox').install({
  write: (entry) => {
    const name = previewDb.current();
    return name ? previewDb.named(name).collection('outbox').add(entry) : Promise.resolve();
  },
});

const KEEP = 4;   // how many databases' code to keep loaded

function loader(dir, load){
  const loaded = new Map();
  load = load || (() => {
    // Our own files afresh; the libraries (node_modules) once.
    const own = path.resolve(dir) + path.sep, keep = new Set([__filename, require.resolve('./preview-db'), require.resolve('./preview-outbox')]);
    for (const file of Object.keys(require.cache)) {
      if (file.startsWith(own) && !file.includes(path.sep + 'node_modules' + path.sep) && !keep.has(file)) delete require.cache[file];
    }
    return require(path.join(dir, 'index.js'));
  });
  return function(name){
    if (loaded.has(name)) { const had = loaded.get(name); loaded.delete(name); loaded.set(name, had); return had; }
    const code = previewDb.loadFor(name, load);
    loaded.set(name, code);
    if (loaded.size > KEEP) loaded.delete(loaded.keys().next().value);
    return code;
  };
}

// One function's code, on one database.
function runOn(codeFor, name, fn, args){
  return previewDb.run(name, () => {
    const code = codeFor(name)[fn];
    if (typeof code !== 'function') throw new Error('There’s no function ' + fn + '.');
    return code.apply(null, args);
  });
}

function base(names, { dir = __dirname, load } = {}){
  const codeFor = loader(dir, load), out = {};
  for (const fn of names) {
    out[fn] = function(req, res){
      const name = req.query && req.query.db;
      if (!previewDb.validName(name)) { res.status(400).json({ error: { status: 'INVALID_ARGUMENT', message: 'Which preview? (?db=pr-…)' } }); return undefined; }
      return runOn(codeFor, name, fn, [req, res]);
    };
  }
  return out;
}

function pullRequest(names, { dir = __dirname, load, db = process.env.BOLD_PREVIEW_DB } = {}){
  if (!previewDb.validName(db)) throw new Error('A preview needs its database: BOLD_PREVIEW_DB=pr-<number>.');
  const codeFor = loader(dir, load), out = {};
  // As they are to Cloud Functions: a page's call is (req, res), a database change is (event).
  for (const fn of names) out[fn] = function(...args){ return runOn(codeFor, db, fn, args); };
  return out;
}

module.exports = { base, pullRequest };
