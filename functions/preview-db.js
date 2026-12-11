'use strict';

// Which database the functions use (docs/PREVIEWS.md). On the live site: the default one, always.
// In a pull request's preview (BOLD_PREVIEW=1, set only on the preview's own functions): that pull
// request's copy, pr-<number>, and never the default one: with no copy named, loading fails.
const { AsyncLocalStorage } = require('node:async_hooks');

// On the process, not this module: preview-runtime.js loads the functions' code once per database.
const state = global.__boldPreview || (global.__boldPreview = { calls: new AsyncLocalStorage(), loading: '', opened: {} });
const NAME = /^pr-[1-9]\d{0,5}$/;

const isPreview = () => process.env.BOLD_PREVIEW === '1';
const validName = (name) => typeof name === 'string' && NAME.test(name);

// A preview's database, by name.
function named(name){
  if (!validName(name)) throw new Error('A preview only opens a pull request’s own database (pr-<number>), not "' + name + '".');
  return state.opened[name] || (state.opened[name] = require('firebase-admin/firestore').getFirestore(require('firebase-admin').app(), name));
}
// The functions' database, as their code is loaded.
function open(admin){
  return isPreview() ? named(state.loading || process.env.BOLD_PREVIEW_DB || '') : admin.firestore();
}
// Loads code (load) whose database is `name`.
function loadFor(name, load){
  if (!validName(name)) throw new Error('Not a preview’s database: "' + name + '".');
  const before = state.loading;
  state.loading = name;
  try { return load(); } finally { state.loading = before; }
}
// Runs fn as a call about the database `name`; current() is that name while it runs.
const run = (name, fn) => state.calls.run(name, fn);
const current = () => state.calls.getStore() || '';

module.exports = { isPreview, validName, open, named, loadFor, run, current };
