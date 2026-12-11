const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {webcrypto, createHash} = require('node:crypto');
const ctx = {window: {}, crypto: webcrypto, URL, URLSearchParams, TextEncoder};
vm.runInNewContext(fs.readFileSync(require.resolve('../src/assets/js/problem-draft-export.js'), 'utf8'), ctx);
const {download} = ctx.window.BoldDraftExport;
const id = 'abcdefgh123456789012';
const me = {uid: 'one', email: 'Me@Example.org', emailVerified: true};
const base = {email: 'me@example.org', title: 'Research', done: false, createdAt: 1, updatedAt: 2,
  turns: [{role: 'user', content: 'See https://example.org/paper'}],
  draft: {benchmark_known: true, builds_benchmark: true, project_ids: ['p:1234']}, me: {private: 'not exported'}};
function runner(row, options = {}) {
  let user = options.user || me, reads = 0, output;
  const run = () => download(id, () => user, async (requested, readOptions) => {
    reads++;
    assert.equal(requested, id);
    assert.equal(readOptions.source, 'server');
    if (options.change) user = {uid: 'two', email: 'other@example.org', emailVerified: true};
    return {exists: true, data: () => row, id};
  }, (s) => { output = s; });
  return {run, reads: () => reads, output: () => output};
}

test('an owned, server-read draft becomes a portable file with only the declared fields', async () => {
  const r = runner(base); await r.run();
  const d = JSON.parse(r.output());
  assert.equal(d.schema, 'bold.sofya.owner-draft.v1');
  assert.equal(d.owner_sha256, createHash('sha256').update('me@example.org').digest('hex'));
  assert.equal(d.id, id); assert.equal(d.draft.category, 'benchmark');
  assert.deepEqual(d.draft.project_ids, ['p:1234']);
  assert.deepEqual(d.turns, base.turns);
  assert.deepEqual(Object.keys(d).sort(), ['schema','owner_sha256','id','createdAt','updatedAt','done','title','turns','draft'].sort());
  assert.equal(r.output().includes('me@example.org'), false); assert.equal(r.output().includes('not exported'), false);
});

test('another account, an unverified account, or an account switch cannot export the draft', async () => {
  for (const r of [runner({...base, email:'other@example.org'}), runner(base, {user:{...me,emailVerified:false}}), runner(base,{change:true})]) {
    await assert.rejects(r.run()); assert.equal(r.output(), undefined);
  }
});

test('the download refuses credentials, signed URLs and unsupported records without truncating user content', async () => {
  for (const content of ['Authorization: Bearer abcdefghijklmnop', 'https://host.org/?X-Amz-Signature=abc',
    'https://alice:password@host.org/file','-----BEGIN RSA PRIVATE KEY-----',
    'github_pat_' + 'p'.repeat(50), 'AIza' + 'x'.repeat(35), 'handoff_code=example', 'eyJheader.payload.sig', String.fromCharCode(7), 'x'.repeat(4001)]) {
    const r=runner({...base,turns:[{role:'user',content}]});
    await assert.rejects(r.run()); assert.equal(r.output(), undefined);
  }
});
