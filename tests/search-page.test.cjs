const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

async function search(query){
  const calls = [], els = { srTitle: {}, srScopes: {}, srResults: {} };
  const db = {
    collection(name){ return { where(){ return this; }, async get(){ calls.push(name); return { docs: [] }; } }; },
    collectionGroup(name){ return this.collection(name); }
  };
  const httpsCallable = name => async () => {
    calls.push(name);
    return { data: { items: [], proposed: [{ title: 'Zephyr', projectId: 'example' }] } };
  };
  const c = { URLSearchParams, console, location: { search: query },
    BOLD: { escapeHtml: String, getApp: () => ({}), getAuth: () => ({}), visibleLevels: () => [], onUser: fn => fn({}) },
    document: { getElementById: id => els[id], querySelectorAll: () => [], addEventListener(){} },
    firebase: { firestore: () => db, auth: () => ({ currentUser: {} }), app: () => ({ functions: () => ({ httpsCallable }) }) },
    BoldLists: { get: async (db, d) => { calls.push(d.key); return []; } } };
  c.window = c;
  for (const file of ['functions/collections.js', 'src/assets/js/search-box.js', 'src/assets/js/search-rank.js', 'src/assets/js/pages/search.js'])
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), c);
  await new Promise(resolve => setImmediate(resolve));
  return { calls, results: els.srResults.innerHTML, scopes: els.srScopes.innerHTML };
}

test('Projects searches only the requested section and includes proposed projects', async () => {
  for (const query of ['?q=Zephyr&in=projects', '?q=in:projects+Zephyr']){
    const { calls, results, scopes } = await search(query);
    assert.deepEqual(calls, ['getAllProjects']);
    assert.match(results, /project.html#id=example/);
    assert.match(scopes, /Everywhere/);
    assert.doesNotMatch(scopes, /…/);
    assert.equal(scopes.match(/sr-count/g).length, 1);
  }
});
test('Everywhere still searches multiple sections', async () => {
  const { calls, results } = await search('?q=Zephyr');
  assert.ok(calls.includes('members') && calls.includes('getAllProjects'));
  assert.match(results, /project.html#id=example/);
});
