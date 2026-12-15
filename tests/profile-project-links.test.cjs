const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

test('every project title on the profile opens the project page with its board context', () => {
  const page = fs.readFileSync(require.resolve('../src/pages/profile.njk'), 'utf8');
  const { document, window } = parseHTML('<html><body>' + page.slice(page.indexOf('<div')) + '</body></html>');
  const venueProject = { title: 'Submitted project', cardId: 'paper#1', boardId: 'venue&year' };
  const looseProject = { title: 'Unassigned project', cardId: 'project-2', boardId: null };
  const projects = { owner: [venueProject, looseProject], author: [venueProject], member: [venueProject], reviewer: [venueProject] };
  const email = 'member@example.test';

  // Open the real Projects tab with a cached getMyProjects response.
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/assets/js/pages/profile.js'), 'utf8'), {
    document, window, location: { hash: '#projects' },
    BOLD: { dataCacheKey: key => key, getAuth: () => ({}), authHint: () => ({ e: email }), onAccess() {}, onUser() {}, getPhotoStyle: () => 'colour', setPhotoStyle() {} },
    localStorage: { getItem: key => key === 'boldProfile:getMyProjects:' + email ? JSON.stringify({ d: projects }) : null }
  });

  // Yours: each once, however you're on it; what you review, apart.
  for (const list of ['#projMine', '#projReviewer']) {
    const links = [...document.querySelectorAll(list + ' .proj-title')].map(a => a.getAttribute('href'));
    assert.ok(links.includes('project.html#id=paper%231&board=venue%26year'), list);
  }
  assert.deepEqual([...document.querySelectorAll('#projMine .proj-title')].map(a => a.getAttribute('href')),
    ['project.html#id=paper%231&board=venue%26year', 'project.html#id=project-2']);
});
