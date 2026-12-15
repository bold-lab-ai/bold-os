const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function part(file, from, to){
  const js = fs.readFileSync('src/assets/js/' + file + '.js', 'utf8');
  return js.slice(js.indexOf(from), js.indexOf(to, js.indexOf(from)));
}

test('Projects reads and invalidates only its own database, including across two previews', async () => {
  const localStorage = { getItem(k){ return this[k]; }, setItem(k, v){ this[k] = v; }, removeItem(k){ delete this[k]; } };
  const fetched = [];
  function page(db){
    const c = { window: { BOLD_PREVIEW: db === undefined ? undefined : { db } }, BOLD: { accessSig: () => 'same' },
      localStorage, performance, firebase: { app: () => ({ functions: () => ({ httpsCallable: () => async () => {
        fetched.push(db);
        return { data: { title: db || 'live' } };
      } }) }) } };
    vm.runInNewContext(part('bold', 'BOLD.dataCacheKey =', 'BOLD.firebaseConfig =') +
      part('bold', 'function dropCaches()', 'BOLD.setViewAs =') +
      part('pages/projects', 'var CACHE_TTL_MS', 'function renderProject'), c);
    return c;
  }
  async function visit(db){
    const seen = [];
    page(db).loadCached('getAllProjects', 'reader', d => seen.push(d.title), assert.fail);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(seen, [db || 'live']);
  }
  for (const db of [undefined, 'pr-1', 'pr-2', '', 'pr-1']) await visit(db);
  page('pr-1').cacheClear();
  for (const db of ['pr-1', 'pr-2', undefined]) await visit(db);
  assert.deepEqual(fetched, [undefined, 'pr-1', 'pr-2', 'pr-1']);
  page().dropCaches();
  assert.ok(!Object.keys(localStorage).some(k => k.startsWith('bold')));
});
