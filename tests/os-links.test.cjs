const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const board = fs.readFileSync(require.resolve('../src/assets/js/pages/project-work.js'), 'utf8');
const page = fs.readFileSync(require.resolve('../src/pages/404.njk'), 'utf8');
const sites = ['https://bold-lab-ai.github.io/bold-os/', 'https://os.bold-lab.ai/'];

// Run the link helpers from the actual page sources without mounting Firebase or the 404 animation.
function boardLink(base) {
  const location = new URL('project.html', base);
  const fn = board.slice(board.indexOf('  function href(u)'), board.indexOf('  function handColumn('));
  const href = vm.runInNewContext(fn + '\nhref', { location });
  return target => new URL(href(target), location).href;
}

test('project links from either live URL stay in the current site or preview', () => {
  const detail = 'proposal.html?b=one%20two#changes';
  const github = 'https://github.com/bold-lab-ai/bold-os/pull/9';
  for (const base of [...sites, 'http://localhost:8150/']) {
    for (const folder of ['', 'pr-123/']) {
      const link = boardLink(base + folder);
      for (const site of sites) {
        assert.equal(link(site + detail), base + folder + detail);
        assert.equal(link(site + 'pr-9/'), base + 'pr-9/');
      }
      assert.equal(link('./pr-9/'), base + 'pr-9/');
      assert.equal(link(github), github);
    }
  }
});

test('404 home links keep the preview prefix under both hosting roots', () => {
  const script = page.slice(page.indexOf('  // The home link:'), page.indexOf('  // Followed the white rabbit'));
  for (const base of sites) {
    for (const folder of ['', 'pr-123/']) {
      const home = {}, location = new URL(folder + 'missing/page.html', base);
      vm.runInNewContext(script, { location, document: { getElementById: () => home } });
      assert.equal(new URL(home.href, location).href.replace(/index\.html$/, ''), base + folder);
    }
  }
});
