// Back from signing in, the sign-in screen doesn't show for a moment first (bold.js signingIn, bold.css). Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../src/assets/js/bold.js'), 'utf8');
const i = src.indexOf('  function signingIn(on){'), code = src.slice(i, src.indexOf("  // The last visit's { n: displayName", i));
function page(at){
  const store = at === undefined ? {} : { boldSigningIn: String(at) }, seen = new Set(); let late;
  const signingIn = new Function('document', 'sessionStorage', 'setTimeout', code + '\nreturn signingIn;')(
    { documentElement: { classList: { toggle: (c, on) => (on ? seen.add(c) : seen.delete(c)) } } },
    { getItem: (k) => store[k] || null, removeItem: (k) => { delete store[k]; } }, (f) => { late = f; });
  return { on: () => seen.has('is-signing-in'), store, signingIn, late: () => late() };
}
test('only a sign-in just started in this tab shows “Signing you in…”, and it always ends', () => {
  assert.ok(!page().on(), 'an ordinary visit: the sign-in screen as ever');
  assert.ok(!page(Date.now() - 11 * 60000).on(), 'one given up a while ago');
  const p = page(Date.now()); assert.ok(p.on()); p.signingIn(false); assert.ok(!p.on()); assert.deepStrictEqual(p.store, {}, 'and not again on the next page');
  const q = page(Date.now()); q.late(); assert.ok(!q.on(), 'never stuck');
});
test('it ends when they’re in, when it fails, and when nobody came back signed in', () => {
  assert.match(src, /if \(user\) signingIn\(false\);/);
  assert.match(src, /redirectResult\.then\(function\(r\)\{ if \(!r \|\| !r\.user\) signingIn\(false\); \}, function\(\)\{ signingIn\(false\); \}\)/);
});
