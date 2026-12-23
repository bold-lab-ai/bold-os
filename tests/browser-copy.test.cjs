'use strict';
// The copy of what someone has read, kept in their browser (bold.js keepCopy): theirs alone, gone as they leave.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const src = fs.readFileSync(require.resolve('../src/assets/js/bold.js'), 'utf8');
const part = src.slice(src.indexOf("  var COPY = 'boldCopy'"), src.indexOf('  // The local test copy only (window.BOLD_TEST'));

function setUp(stored, opts = {}){
  const did = [], ls = new Map(Object.entries(stored));
  const fstore = { enablePersistence: async (o) => { did.push(['enable', o]); }, terminate: async () => { did.push('terminate'); }, clearPersistence: async () => { did.push('clear'); if (opts.held) throw new Error('held'); } };
  const ctx = { window: { indexedDB: {}, addEventListener(){}, BOLD_PREVIEW: opts.preview }, indexedDB: { deleteDatabase: (n) => did.push(['drop', n]) }, location: { reload: () => did.push('reload') }, console: { warn(){} },
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) }, firebase: { firestore: () => fstore }, BOLD: { viewAs: () => opts.viewAs || null }, current: opts.user || null, setTimeout, app: { name: '[DEFAULT]', options: { projectId: 'p' } } };
  ctx.navigator = { userAgent: opts.userAgent || '' };
  vm.createContext(ctx); vm.runInContext(part, ctx);
  return { did, ls, ctx, go: () => ctx.keepCopy(ctx.app), wait: () => new Promise((r) => setTimeout(r, 5)) };
}
const hint = (e) => JSON.stringify({ e }), DB = 'firestore/[DEFAULT]/p/main';
const safari = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Safari/605.1.15' };

test('Safari uses memory even for a returning user, while Firefox and Chrome keep the disk copy', () => {
  const signedIn = { boldAuthHint: hint('ann@x.com') };
  const s = setUp(signedIn, safari); s.go();
  assert.deepEqual(s.did, []); assert.equal(s.ls.has('boldCopy'), false);
  for (const userAgent of [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/145.0.0.0 Mobile Safari/537.36'
  ]) {
    const other = setUp(signedIn, { userAgent }); other.go();
    assert.deepEqual(other.did, [['enable', undefined]]);
  }
});
test('Safari leaves an old disk copy unused and still removes it on sign-out or account change', () => {
  const old = { boldAuthHint: hint('ann@x.com'), boldCopy: 'ann@x.com' };
  const s = setUp(old, safari); s.go(); assert.deepEqual(s.did, []);
  s.ctx.copyFor(null); assert.deepEqual(s.did, [['drop', DB]]);
  const changed = setUp({ ...old, boldAuthHint: hint('bo@x.com') }, safari); changed.go();
  assert.deepEqual(changed.did, [['drop', DB]]); assert.equal(changed.ls.has('boldCopy'), false);
});

test('kept only for someone signed in, one tab at a time; never in a preview', () => {
  const ann = setUp({ boldAuthHint: hint('ann@x.com') }); ann.go();
  assert.deepEqual(ann.did, [['enable', undefined]]); assert.equal(ann.ls.get('boldCopy'), 'ann@x.com');
  const out = setUp({}); out.go(); assert.deepEqual(out.did, []);
  const pre = setUp({ boldAuthHint: hint('ann@x.com') }, { preview: { db: 'pr-1' } }); pre.go(); assert.deepEqual(pre.did, []);
});
test('someone else’s, or one left after signing out, is dropped before anything is read', () => {
  const bo = setUp({ boldCopy: 'ann@x.com', boldAuthHint: hint('bo@x.com') }); bo.go();
  assert.deepEqual(bo.did, [['drop', DB], ['enable', undefined]]); assert.equal(bo.ls.get('boldCopy'), 'bo@x.com');
  const out = setUp({ boldCopy: 'ann@x.com' }); out.go(); assert.deepEqual(out.did, [['drop', DB]]); assert.equal(out.ls.has('boldCopy'), false);
});
test('signing out wipes it, from whichever tab; held by another, the next page does', async () => {
  const a = setUp({ boldAuthHint: hint('ann@x.com') }); a.go(); a.ctx.copyFor({ email: 'ann@x.com' }); assert.equal(a.did.length, 1);
  a.ctx.copyFor(null); await a.wait(); assert.deepEqual(a.did.slice(1), ['terminate', 'clear', 'reload']); assert.equal(a.ls.has('boldCopy'), false);
  const held = setUp({ boldAuthHint: hint('ann@x.com') }, { held: true }); held.go(); held.ctx.copyFor(null); await held.wait(); assert.equal(held.ls.get('boldCopy'), '-');
  const other = setUp({ boldCopy: 'ann@x.com' }); other.ctx.copyFor(null); assert.deepEqual(other.did, [['drop', DB]]);
});
test('their access changing starts a new one on the next page, whichever tab hears of it', () => {
  const s = setUp({ boldCopy: 'ann@x.com' }), a = { e: 'ann@x.com', group: 'pan', pages: {} };
  s.ctx.copyAccess(a); assert.equal(s.ls.get('boldCopy'), 'ann@x.com');
  s.ctx.copyAccess(a); assert.equal(s.ls.get('boldCopy'), 'ann@x.com');
  s.ctx.copyAccess(Object.assign({}, a, { group: 'internal' })); assert.equal(s.ls.get('boldCopy'), '-');
});
test('what a page keeps whole (BOLD.kept) goes as they sign out, for someone else, and when their access changes', async () => {
  const drop = [['drop', 'boldKept']], mine = { boldKept: 'ann@x.com' };
  const same = setUp(mine); same.ctx.copyFor({ email: 'ann@x.com' }); assert.deepEqual(same.did, []);
  const out = setUp(mine); out.ctx.copyFor(null); assert.deepEqual(out.did, drop); assert.equal(out.ls.has('boldKept'), false);
  const bo = setUp(mine); bo.ctx.copyFor({ email: 'bo@x.com' }); assert.deepEqual(bo.did, drop);
  const a = { e: 'ann@x.com', group: 'internal', pages: {} }, less = setUp(mine);
  less.ctx.copyAccess(a); less.ctx.copyAccess(a); assert.deepEqual(less.did, []);
  less.ctx.copyAccess(Object.assign({}, a, { group: 'pan' })); assert.deepEqual(less.did, drop);
});
test('nothing is kept or shown of someone else’s, in a preview, or while viewing as a group', async () => {
  const user = { email: 'ann@x.com' };
  for (const s of [setUp({ boldKept: 'bo@x.com' }, { user }), setUp({ boldKept: 'ann@x.com' }, { user, viewAs: 'pan' }), setUp({ boldKept: 'ann@x.com' }, { user, preview: { db: 'pr-1' } }), setUp({ boldKept: 'ann@x.com' })]) assert.equal(await s.ctx.BOLD.kept.get('network'), null);
  const as = setUp({}, { user, viewAs: 'pan' }); await as.ctx.BOLD.kept.set('network', 1); assert.equal(as.ls.has('boldKept'), false);
});
