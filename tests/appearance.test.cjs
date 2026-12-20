const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML, Event } = require('linkedom');

const source = fs.readFileSync('src/assets/js/appearance.js', 'utf8');
const css = fs.readFileSync('src/assets/css/bold.css', 'utf8');
const rules = Array.from(parseHTML('<style>' + css + '</style>').document.querySelector('style').sheet.cssRules);
const light = rules.find(r => r.selectorText === ':root').style;
const dark = rules.find(r => r.selectorText === ':root[data-theme="dark"]').style;

function page(store = {}) {
  const { document, window } = parseHTML('<html></html>');
  const root = document.documentElement, BOLD = {};
  const getComputedStyle = () => root.getAttribute('data-theme') === 'dark' ? dark : light;
  const localStorage = {
    getItem: k => store[k] ?? null,
    setItem(k, v) { store[k] = v; },
    removeItem(k) { delete store[k]; },
  };
  vm.runInNewContext(source, { window, document, Event, BOLD, getComputedStyle, localStorage });
  return { prefs: BOLD.appearance, root, css: k => root.style.getPropertyValue(k),
    storage: key => window.dispatchEvent(Object.assign(new Event('storage'), { key })) };
}

test('colours and fonts persist independently and resetting restores the site defaults', () => {
  const store = { boldTheme: 'auto' }, a = page(store);
  const choices = { primary: '#182536', reading: 'Georgia', interface: 'Arial' };
  assert.equal(a.prefs.save(choices), true);
  const b = page(store);
  assert.deepEqual({ ...b.prefs.get() }, choices);
  assert.equal(b.css('--user-primary'), choices.primary);
  assert.equal(b.css('--user-secondary'), '');
  assert.match(b.css('--reading-font'), /Georgia/);
  assert.match(b.css('--interface-font'), /Arial/);
  b.prefs.save({ secondary: '#431713' });
  assert.equal(b.css('--user-primary'), '');
  assert.equal(b.css('--user-secondary'), '#431713');
  b.prefs.save({});
  assert.deepEqual(store, { boldTheme: 'auto' });
  for (const key of ['--user-primary', '--user-secondary', '--reading-font', '--interface-font']) assert.equal(b.css(key), '');
});

function luminance(hex) {
  const channels = hex.length === 4 ? hex.slice(1).split('').map(c => c + c) : hex.slice(1).match(/../g);
  const [r, g, b] = channels.map(c => parseInt(c, 16) / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}

test('both colours stay legible when the theme changes without losing the chosen values', () => {
  const { prefs, css, root } = page();
  const choices = { primary: '#ffffff', secondary: '#000000' };
  prefs.save(choices);
  for (const theme of [light, dark, light]) {
    if (theme === dark) root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');
    root.ownerDocument.dispatchEvent(new Event('bold:theme'));
    for (const key of ['primary', 'secondary']) {
      const colour = css('--user-' + key), fg = luminance(colour);
      for (const role of ['--paper', '--surface', '--wash', '--on-fill']) {
        const bg = luminance(theme.getPropertyValue(role));
        assert.ok((Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05) >= 4.5, colour + ' on ' + role);
      }
    }
    assert.deepEqual({ ...prefs.get() }, choices);
  }
});

test('bad storage and unrecognised values cannot supply CSS', () => {
  assert.deepEqual({ ...page({ boldAppearance: '{' }).prefs.get() }, {});
  const saved = { reading: 'constructor', interface: 'url(x)', primary: '#112233; color: red', secondary: '#341823' };
  const { prefs } = page({ boldAppearance: JSON.stringify(saved) });
  assert.deepEqual({ ...prefs.get() }, { secondary: saved.secondary });
});

test('blocked storage leaves changes usable on the current page and reports the failed save', () => {
  const { prefs, css } = page(null); // Reads and writes both throw.
  assert.equal(prefs.save({ reading: 'Georgia' }), false);
  assert.match(css('--reading-font'), /Georgia/);
});

test('other tabs follow changes and storage clears', () => {
  const store = {}, a = page(store), b = page(store);
  a.prefs.save({ secondary: '#102030' });
  b.storage('boldAppearance');
  assert.equal(b.css('--user-secondary'), '#102030');
  a.prefs.save({});
  b.storage(null);
  assert.equal(b.css('--user-secondary'), '');
});
