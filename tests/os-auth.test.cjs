const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const client = fs.readFileSync(require.resolve('../src/assets/js/bold.js'), 'utf8');
// Run the page's config before any of the shared DOM or Firebase code.
const start = client.slice(0, client.indexOf('  BOLD.LINK_NOTE =')) + '})();';
function config(url, demo = false) {
  const window = { BOLD_TEST: demo, BOLD_CONFIG: { authDomain: demo ? 'localhost' : 'bold-lab-ai.github.io' } };
  vm.runInNewContext(start, { window, location: new URL(url) });
  return window.BOLD.firebaseConfig.authDomain;
}

test('production and previews use the matching Pages sign-in helper', () => {
  for (const folder of ['', 'pr-123/']) {
    assert.equal(config('https://bold-lab-ai.github.io/bold-os/' + folder), 'bold-lab-ai.github.io');
    assert.equal(config('https://os.bold-lab.ai/' + folder), 'os.bold-lab.ai');
  }
  for (const url of ['https://os.bold-lab.ai.example.org/', 'http://os.bold-lab.ai/', 'https://os.bold-lab.ai:8443/']) {
    assert.equal(config(url), 'bold-lab-ai.github.io');
  }
});

test('local development and emulator sign-in keep their own domains', () => {
  for (const host of ['localhost', '127.0.0.1']) {
    assert.equal(config('http://' + host + ':8137'), 'bold-d7ff2.firebaseapp.com');
    assert.equal(config('http://' + host + ':8150', true), 'localhost');
  }
  assert.equal(config('https://os.bold-lab.ai/', true), 'localhost');
});

test('Pages publishes only the matching app’s sign-in helper at the root', async t => {
  const { firebase } = (await import('../src/_data/site.js')).default;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'os-auth-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const src = path.join(dir, 'source'), out = path.join(dir, 'site');
  const files = ['handler.html', 'handler.js', 'experiments.js', 'iframe.html', 'iframe.js', 'links.html', 'links.js'];
  fs.mkdirSync(path.join(src, '__/auth'), { recursive: true });
  fs.mkdirSync(path.join(src, '__/firebase'));
  fs.writeFileSync(path.join(src, 'index.html'), 'redirect');
  for (const file of [...files, 'extra.js']) fs.writeFileSync(path.join(src, '__/auth', file), file);
  function stage(init) {
    fs.writeFileSync(path.join(src, '__/firebase/init.json'), JSON.stringify(init));
    return spawnSync(process.execPath, [require.resolve('../scripts/stage-auth.mjs'), src, out], { encoding: 'utf8' });
  }
  assert.match(stage({ ...firebase, projectId: 'other' }).stderr, /does not match/);
  assert.equal(fs.existsSync(out), false);
  const staged = stage(firebase);
  assert.equal(staged.status, 0, staged.stderr);
  assert.deepEqual(fs.readdirSync(out), ['__']);
  assert.deepEqual(fs.readdirSync(path.join(out, '__/auth')).sort(), files.sort());
  const config = JSON.parse(fs.readFileSync(path.join(out, '__/firebase/init.json'), 'utf8'));
  assert.equal(config.authDomain, 'os.bold-lab.ai');
  assert.equal(config.projectId, firebase.projectId);
});
