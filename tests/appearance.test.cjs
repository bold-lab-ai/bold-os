const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML, Event } = require('linkedom');

const source = fs.readFileSync('src/assets/js/appearance.js', 'utf8');
const css = fs.readFileSync('src/assets/css/bold.css', 'utf8');
const rules = Array.from(parseHTML('<style>' + css + '</style>').document.querySelector('style').sheet.cssRules)
  .filter(r => r.style && /--(paper|accent|on-fill):/.test(r.style.cssText)).reverse();

// Read the actual root palette, including a data-base which reverses the chosen theme.
// Linkedom matches selectors but doesn't resolve CSS variables itself.
function getComputedStyle(root) {
  const matched = rules.filter(rule => root.matches(rule.selectorText));
  function getPropertyValue(name) {
    const rule = matched.find(r => r.style.getPropertyValue(name));
    const value = root.style.getPropertyValue(name) || rule?.style.getPropertyValue(name) || '';
    return value.replace(/var\((--[\w-]+)\)/g, (_, ref) => getPropertyValue(ref));
  }
  return { getPropertyValue };
}

function page(store = {}) {
  const { document, window } = parseHTML('<html></html>');
  const root = document.documentElement, BOLD = {};
  const localStorage = {
    getItem: k => store[k] ?? null,
    setItem(k, v) { store[k] = v; },
    removeItem(k) { delete store[k]; },
  };
  vm.runInNewContext(source, { window, document, Event, BOLD, getComputedStyle, localStorage });
  return {
    prefs: BOLD.appearance,
    css: key => getComputedStyle(root).getPropertyValue(key),
    theme(mode) {
      if (mode === 'dark') root.setAttribute('data-theme', 'dark');
      else root.removeAttribute('data-theme');
      document.dispatchEvent(new Event('bold:theme'));
    },
    storage: key => window.dispatchEvent(Object.assign(new Event('storage'), { key })),
  };
}

test('backgrounds are exact and independent per theme, fonts and accent persist, and reset restores defaults', () => {
  const store = { boldTheme: 'auto' }, a = page(store);
  const choices = { lightBase: '#f5e6e7', darkBase: '#102030', secondary: '#431713', reading: 'Georgia', interface: 'Arial' };
  assert.equal(a.prefs.save(choices), true);
  const b = page(store);
  assert.deepEqual({ ...b.prefs.get() }, choices);
  assert.equal(b.css('--paper'), choices.lightBase);
  assert.equal(b.css('--accent'), choices.secondary);
  assert.equal(b.css('--link'), choices.secondary);
  for (const role of ['--highlight', '--highlight-strong', '--highlight-line']) assert.ok(b.css(role).includes(choices.secondary));
  assert.match(b.css('--reading-font'), /Georgia/);
  assert.match(b.css('--interface-font'), /Arial/);
  b.theme('dark');
  assert.equal(b.css('--paper'), choices.darkBase);
  assert.notEqual(b.css('--accent'), choices.secondary);
  b.theme('light');
  assert.equal(b.css('--paper'), choices.lightBase);
  assert.equal(b.css('--accent'), choices.secondary);
  b.prefs.save({});
  assert.deepEqual(store, { boldTheme: 'auto' });
  const defaults = page();
  for (const key of ['--paper', '--surface', '--wash', '--ink', '--accent', '--link', '--highlight', '--reading-font', '--interface-font']) {
    assert.equal(b.css(key), defaults.css(key), key);
  }
});

function luminance(hex) {
  assert.match(hex, /^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  const channels = hex.length === 4 ? hex.slice(1).split('').map(c => c + c) : hex.slice(1).match(/../g);
  const [r, g, b] = channels.map(c => parseInt(c, 16) / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}

test('text and accents meet 4.5:1 on all three grounds, including reversed themes and mid-grey', () => {
  const { prefs, css, theme } = page();
  for (const base of ['#f8e9d5', '#202733', '#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#757575', '#767676']) {
    for (const mode of ['light', 'dark']) {
      theme(mode);
      const key = mode === 'light' ? 'lightBase' : 'darkBase';
      assert.equal(prefs.primaryKey(), key);
      prefs.save({ [key]: base, secondary: base });
      assert.equal(css('--paper'), base);
      assert.equal(css('color-scheme'), luminance(base) < Math.sqrt(.05 * 1.05) - .05 ? 'dark' : 'light');
      for (const role of ['--ink', '--ink-soft', '--muted', '--accent', '--link']) {
        const fg = luminance(css(role));
        for (const ground of ['--paper', '--surface', '--wash']) {
          const bg = luminance(css(ground));
          const ratio = (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05);
          assert.ok(ratio >= 4.5, [mode, base, role, ground, ratio].join(' '));
        }
      }
      assert.equal(prefs.get().secondary, base);
    }
  }
});

test('the old primary accent never becomes the page background', () => {
  const { prefs, css } = page({ boldAppearance: JSON.stringify({ primary: '#123456' }) });
  assert.equal(css('--paper'), page().css('--paper'));
  assert.deepEqual({ ...prefs.get() }, { secondary: '#123456' });
});

test('bad storage and unrecognised values cannot supply CSS', () => {
  assert.deepEqual({ ...page({ boldAppearance: '{' }).prefs.get() }, {});
  const saved = { reading: 'constructor', interface: 'url(x)', lightBase: '#112233; color: red', darkBase: 'navy', secondary: '#341823' };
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
  const original = b.css('--paper');
  a.prefs.save({ lightBase: '#fff6f6', secondary: '#102030' });
  b.storage('boldAppearance');
  assert.equal(b.css('--paper'), '#fff6f6');
  assert.equal(b.css('--link'), '#102030');
  a.prefs.save({});
  b.storage(null);
  assert.equal(b.css('--paper'), original);
  assert.equal(b.css('--user-secondary'), '');
});
