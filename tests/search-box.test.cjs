// Search bar autocomplete (src/assets/js/search-box.js + search-rank.js):
// verifies capped suggestions, in: scope chip completion, Tab/ArrowRight ghost autocomplete,
// in-place active row updates (no DOM rebuild on hover/arrows), async sequence cancellation,
// prefix-refinement caching, recent searches, shortcuts, and graceful fallback.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

function makeEnv(opts = {}) {
  const { window, document } = parseHTML(`<!doctype html><html><body>
    <nav id="sidebar">
      <div class="nav-group"><div class="nav-group-head"><a class="nav-group-label" href="boldiquette.html">BOLDiquette</a></div></div>
      <div class="nav-group"><div class="nav-group-head"><a class="nav-group-label" href="projects.html">Research</a></div>
        <a class="nav-link" href="projects.html">Projects</a>
        <a class="nav-link" href="problems.html">Problem Bank</a>
      </div>
      <div class="nav-group"><div class="nav-group-head"><a class="nav-group-label" href="guides.html">How to</a></div></div>
      <div class="nav-group"><div class="nav-group-head"><a class="nav-group-label" href="people.html">People</a></div></div>
    </nav>
    <div id="box" data-search-box></div>
  </body></html>`);

  const storage = {};
  const localStorage = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; },
  };
  const sessionStorage = {
    getItem: () => null,
    setItem: () => {},
  };

  const canArea = opts.can || (() => true);
  const BOLD = {
    escapeHtml: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])),
    authHint: () => ({ e: 'alice@example.com', n: 'Alice' }),
    onUser: () => {},
    onAccess: () => {},
    myGroup: () => 'internal',
    can: (area, what) => canArea(area, what),
    accessSig: () => 'alice@example.com|internal|0||',
  };
  const BoldCollections = { all: [{ key: 'clusters', title: 'Clusters', area: 'clusters', own: true, page: 'clusters.html', itemPage: 'cluster.html' }] };

  const location = {
    pathname: opts.pathname || '/projects.html',
    search: opts.search || '',
    href: 'http://localhost/' + (opts.pathname || 'projects.html').replace(/^\//, ''),
  };

  const ctx = {
    window, document, localStorage, sessionStorage, location,
    URLSearchParams, setTimeout, clearTimeout,
    BOLD, BoldCollections, console,
  };
  window.BOLD = BOLD;
  window.BoldCollections = BoldCollections;
  window.localStorage = localStorage;
  window.sessionStorage = sessionStorage;

  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/search-rank.js'), 'utf8'), ctx);
  window.BoldSearchRank = ctx.window.BoldSearchRank;
  // Load search-box.js without auto-mounting the test div before we inject test hooks.
  const src = fs.readFileSync(path.join(__dirname, '../src/assets/js/search-box.js'), 'utf8')
    .replace(/if \(typeof document[\s\S]*BoldSearch\.mountAll\(\);\s*$/, '');
  vm.runInNewContext(src, ctx);

  const navigated = [];
  const box = document.getElementById('box');
  const mounted = ctx.window.BoldSearch.mount(box, {
    debounceMs: opts.debounceMs ?? 0,
    suggestFn: opts.suggestFn || (async () => ({ suggestions: [], complete: true })),
    catalogFn: opts.catalogFn,
    fallbackFn: opts.fallbackFn || (async () => []),
    navigate: (url) => navigated.push(url),
  });

  // Helper to simulate user typing & caret at end.
  function setText(val) {
    mounted.input.value = val;
    mounted.input.selectionStart = val.length;
    mounted.input.selectionEnd = val.length;
    mounted.input.dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  function focus() {
    Object.defineProperty(document, 'activeElement', { value: mounted.input, configurable: true });
    mounted.input.dispatchEvent(new window.Event('focus', { bubbles: true }));
  }
  function key(k, mods = {}) {
    const ev = Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key: k }, mods);
    mounted.input.dispatchEvent(ev);
    return ev;
  }
  function mouse(type, target, extra = {}) {
    const ev = Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), extra);
    target.dispatchEvent(ev);
    return ev;
  }

  return { window, document, box, mounted, navigated, setText, focus, key, mouse, BoldSearch: ctx.window.BoldSearch };
}

const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));

test('typing a query shows capped jump-to suggestions + 1-2 search rows, NEVER a 16-scope dump', async () => {
  const env = makeEnv({
    suggestFn: async () => ({
      suggestions: [
        { id: '1', scope: 'projects', title: 'World models', where: 'Project · Pat PI', href: 'project.html#id=1', boost: 88 },
        { id: '2', scope: 'guides', title: 'World model training', where: 'How to', href: 'guide.html?guide=wm', boost: 90 },
      ],
      complete: true,
    }),
  });
  env.focus();
  env.setText('world');
  await tick();

  const rows = env.mounted.menu.querySelectorAll('.ms-row');
  assert.ok(rows.length <= 5, 'should never dump 16 scope rows; got ' + rows.length);
  const searchRows = env.mounted.menu.querySelectorAll('.ms-row-search');
  assert.strictEqual(searchRows.length, 2, 'Everywhere + current section (Projects) only');
  const jumpRows = env.mounted.menu.querySelectorAll('.ms-row-jump');
  assert.strictEqual(jumpRows.length, 2);
  assert.ok(jumpRows[0].innerHTML.includes('<mark>World</mark>'));
});

test('in: operator autocompletes scopes by key/label, respects access, creates removable chip, and Backspace removes chip', async () => {
  const env = makeEnv({
    can: (area) => area !== 'partnerships',
  });
  env.focus();
  env.setText('in:p');

  const scopeRows = Array.from(env.mounted.menu.querySelectorAll('.ms-row-scope'));
  const labels = scopeRows.map((r) => r.textContent);
  assert.ok(labels.some((t) => t.includes('Projects')));
  assert.ok(labels.some((t) => t.includes('People')));
  assert.ok(!labels.some((t) => t.includes('Partnerships')), 'inaccessible scope must be filtered out');

  // Press Tab -> converts to chip WITHOUT navigating!
  env.key('Tab');
  assert.strictEqual(env.navigated.length, 0);
  const chip = env.box.querySelector('.ms-chip');
  assert.strictEqual(chip.hidden, false);
  assert.strictEqual(env.mounted.input.value, '');

  // Backspace on empty input removes the chip.
  env.key('Backspace');
  assert.strictEqual(chip.hidden, true);
});

test('inline ghost completion + Tab / ArrowRight completes text without navigating away', async () => {
  const env = makeEnv();
  env.focus();
  env.setText('boldiq');
  await tick();

  assert.strictEqual(env.box.querySelector('.ms-ghost-rest').textContent, 'uette');
  env.key('Tab');
  assert.strictEqual(env.navigated.length, 0, 'Tab must autocomplete, never navigate away');
  assert.strictEqual(env.mounted.input.value, 'BOLDiquette');

  // ArrowRight at end also accepts ghost text.
  env.setText('prob');
  await tick();
  assert.strictEqual(env.box.querySelector('.ms-ghost-rest').textContent, 'lem Bank');
  env.key('ArrowRight');
  assert.strictEqual(env.mounted.input.value, 'Problem Bank');
});

test('Enter submits full search by default; ArrowDown + Enter jumps directly to the highlighted item', async () => {
  const env = makeEnv({
    suggestFn: async () => ({
      suggestions: [{ id: '1', scope: 'projects', title: 'World models', where: 'Project', href: 'project.html#id=wm', boost: 88 }],
      complete: true,
    }),
  });
  env.focus();
  env.setText('world');
  await tick();

  // Default Enter (active === -1) -> full search, NOT random teleport.
  env.key('Enter');
  assert.strictEqual(env.navigated[0], 'search.html?q=world');

  // ArrowDown onto #1 match -> Enter jumps directly to project page.
  env.focus();
  env.setText('world');
  await tick();
  env.key('ArrowDown');
  env.key('Enter');
  assert.strictEqual(env.navigated[1], 'project.html#id=wm');
});

test('ArrowDown and mousemove update active row in-place without rebuilding menu DOM', async () => {
  const env = makeEnv({
    suggestFn: async () => ({
      suggestions: [
        { id: '1', scope: 'projects', title: 'Alpha', where: 'Project', href: 'project.html#id=a', boost: 88 },
        { id: '2', scope: 'projects', title: 'Alpine', where: 'Project', href: 'project.html#id=b', boost: 85 },
      ],
      complete: true,
    }),
  });
  env.focus();
  env.setText('alp');
  await tick();

  const firstRow = env.mounted.menu.querySelector('.ms-row[data-i="0"]');
  const secondRow = env.mounted.menu.querySelector('.ms-row[data-i="1"]');
  env.key('ArrowDown');
  assert.strictEqual(env.mounted.menu.querySelector('.ms-row[data-i="0"]'), firstRow, 'DOM node must be preserved');
  assert.ok(firstRow.classList.contains('is-active'));

  // Simulate pointer move onto second row.
  env.mouse('mousemove', secondRow, { clientX: 50, clientY: 60 });
  assert.strictEqual(env.mounted.menu.querySelector('.ms-row[data-i="1"]'), secondRow, 'mousemove must not destroy DOM');
  assert.ok(secondRow.classList.contains('is-active'));
  assert.ok(!firstRow.classList.contains('is-active'));
});

test('stale slow responses are discarded and prefix-refinement cache eliminates redundant server calls', async () => {
  const calls = [];
  let resolveSlow;
  const env = makeEnv({
    suggestFn: (q) => {
      calls.push(q);
      if (q === 'wo') {
        return new Promise((r) => { resolveSlow = () => r({ suggestions: [{ id: 'old', scope: 'guides', title: 'Wombat', where: 'How to', href: 'guide.html?guide=w', boost: 80 }], complete: false }); });
      }
      if (q === 'wor') {
        return Promise.resolve({
          suggestions: [{ id: 'wm', scope: 'projects', title: 'World models', where: 'Project', href: 'project.html#id=wm', boost: 88 }],
          complete: true,
        });
      }
      return Promise.resolve({ suggestions: [], complete: true });
    },
  });

  env.focus();
  env.setText('wo');
  await tick(5);
  env.setText('wor');
  await tick(10);
  // Now resolve the stale "wo" request AFTER "wor" has already rendered.
  resolveSlow();
  await tick(10);

  const titles = Array.from(env.mounted.menu.querySelectorAll('.ms-row-jump .ms-row-title')).map((el) => el.textContent);
  assert.deepStrictEqual(titles, ['World models'], 'stale "wo" response must not overwrite "wor"');

  // Narrowing further ("worl", "world") uses the complete prefix cache -> ZERO extra server calls!
  const beforeCalls = calls.length;
  env.setText('worl');
  await tick(10);
  env.setText('world');
  await tick(10);
  assert.strictEqual(calls.length, beforeCalls, 'prefix-complete cache should prevent redundant calls');
});

test('graceful fallback engages when searchSuggest is unavailable', async () => {
  let fallbackUsed = 0;
  const env = makeEnv({
    suggestFn: async () => { throw { code: 'functions/not-found' }; },
    fallbackFn: async () => {
      fallbackUsed++;
      return [{ id: 'fb1', scope: 'people', title: 'Ada Lovelace', where: 'PI · Oxford', text: 'analytical engine', href: 'person.html?id=U1', boost: 85 }];
    },
  });
  env.focus();
  env.setText('ada');
  await tick(15);

  assert.strictEqual(fallbackUsed, 1);
  const titles = Array.from(env.mounted.menu.querySelectorAll('.ms-row-jump .ms-row-title')).map((el) => el.textContent);
  assert.deepStrictEqual(titles, ['Ada Lovelace']);
});

test('recent searches are persisted, shown on zero-state focus, and removable without closing menu', async () => {
  const env = makeEnv();
  env.focus();
  env.setText('gpu h100');
  env.key('Enter');
  assert.strictEqual(env.navigated[0], 'search.html?q=gpu%20h100');

  // Clear and re-focus to inspect zero-state.
  env.mounted.input.value = '';
  env.focus();
  const recentRow = env.mounted.menu.querySelector('.ms-row-recent');
  assert.ok(recentRow, 'recent search should appear in zero-state');
  assert.ok(recentRow.textContent.includes('gpu h100'));

  // Clicking × deletes it without closing the menu.
  const del = recentRow.querySelector('.ms-recent-del');
  env.mouse('mousedown', del);
  assert.strictEqual(env.mounted.menu.hidden, false);
  assert.strictEqual(env.mounted.menu.querySelector('.ms-row-recent'), null);
});

test('in:projects space auto-promotes to scope chip, search.html hydrates URL chip, and Escape / outside-click close cleanly', () => {
  const env = makeEnv({ pathname: '/search.html', search: '?q=world&in=projects' });
  assert.strictEqual(env.mounted.input.value, 'world');
  assert.strictEqual(env.box.querySelector('.ms-chip').hidden, false);
  assert.strictEqual(env.box.querySelector('.ms-chip-label').textContent, 'Projects');

  // Clear chip, then type "in:guides " -> auto-promotes to Guides chip.
  env.mounted.setScope(null);
  env.focus();
  env.setText('in:guides slurm');
  assert.strictEqual(env.box.querySelector('.ms-chip').hidden, false);
  assert.strictEqual(env.box.querySelector('.ms-chip-label').textContent, 'How to');
  assert.strictEqual(env.mounted.input.value, 'slurm');

  // Escape closes open menu.
  assert.strictEqual(env.mounted.menu.hidden, false);
  env.key('Escape');
  assert.strictEqual(env.mounted.menu.hidden, true);

  // Re-open, then mousedown outside box closes menu.
  env.focus();
  assert.strictEqual(env.mounted.menu.hidden, false);
  env.mouse('mousedown', env.document.body);
  assert.strictEqual(env.mounted.menu.hidden, true);
});

test('precomputed localStorage catalog serves instant autocomplete with 0 per-keystroke server calls, and calls deep search when sparse', async () => {
  let suggestCalls = 0;
  let catalogCalls = 0;
  const env = makeEnv({
    catalogFn: async () => {
      catalogCalls++;
      return {
        etag: 'v1',
        truncated: false,
        items: [
          { scope: 'projects', title: 'GPU scheduler', where: 'Project', href: 'project.html#id=1', boost: 88, text: 'h100' },
          { scope: 'guides', title: 'GPU cluster guide', where: 'How to', href: 'guide.html?guide=gpu', boost: 90, text: 'slurm' },
          { scope: 'gpu-servers', title: 'GPU Node 01', where: 'GPU server', href: 'gpu-server.html?id=1', boost: 78, text: 'h100' },
          { scope: 'gpu-servers', title: 'GPU Node 02', where: 'GPU server', href: 'gpu-server.html?id=2', boost: 78, text: 'h100' },
        ],
      };
    },
    suggestFn: async () => {
      suggestCalls++;
      return { suggestions: [{ id: 'deep1', scope: 'conversations', title: 'Deep thread about xenon', where: 'Conversations', href: 'conversations.html#post=x', boost: 60 }], complete: true };
    },
  });

  env.focus();
  await tick(15);
  assert.strictEqual(catalogCalls, 1);

  // Typing "gpu" matches 4+ items immediately from the local catalog -> 0 per-keystroke server calls!
  env.setText('gpu');
  await tick(15);
  const jumpTitles = Array.from(env.mounted.menu.querySelectorAll('.ms-row-jump .ms-row-title')).map((el) => el.textContent);
  assert.ok(jumpTitles.includes('GPU cluster guide'));
  assert.ok(jumpTitles.includes('GPU scheduler'));
  assert.strictEqual(suggestCalls, 0, 'full local catalog hit should skip per-keystroke server call');

  // Typing an obscure body/private term ("xenon") with 0 local hits falls through to deep searchSuggest!
  env.setText('xenon');
  await tick(20);
  assert.strictEqual(suggestCalls, 1);
  const deepTitles = Array.from(env.mounted.menu.querySelectorAll('.ms-row-jump .ms-row-title')).map((el) => el.textContent);
  assert.deepStrictEqual(deepTitles, ['Deep thread about xenon']);
});
