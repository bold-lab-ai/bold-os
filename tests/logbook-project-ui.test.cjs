'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = { BOLD: { getAuth: () => null } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/pages/project.js'), 'utf8'), context);
const { projectManagementSource, projectLogbookControl } = context;
const email = 'pilot@example.invalid';
const production = { origin: 'https://bold-lab-ai.github.io', pathname: '/bold-os/project.html' };

function control({ env, card, ws, key = 'Research_A-2', fresh = true, board, as, who = email } = {}){
  return projectLogbookControl({ BOLD_LOGBOOK_ENABLED: true, location: production, ...env },
    { title: 'Test', ...card }, {
      title: 'Test', agentParticipation: { board: 'read_only', logging: 'collaborative' }, cardId: key, venues: [{ cardId: key }], members: [email],
      joined: [email], group: 'ongoing', ...ws,
    }, key, who, fresh, board, as);
}

test('the Overview link sends just the workspace ID in a separate tab', () => {
  const html = control();
  assert.match(html, /href="https:\/\/logbook\.dev\.bold-lab\.ai\/\?bold_project=Research_A-2"/);
  assert.match(html, /rel="noopener noreferrer" target="_blank">Open Logbook/);
  assert.match(html, /Joined members can read/);
  assert.doesNotMatch(html, /pilot@|Test/);
  assert.match(control({ card: { authorEmails: [email] }, ws: { joined: [] } }), /can manage/);
  assert.match(control({ key: 'a'.repeat(128) }), /href=/);
});

test('the flag requires a boolean and an exact live page, including for previews using live data', () => {
  for (const env of [
    { BOLD_LOGBOOK_ENABLED: undefined }, { BOLD_LOGBOOK_ENABLED: 'true' }, { BOLD_LOGBOOK_ENABLED: false },
    { BOLD_PREVIEW: { pr: 1 } }, { location: { ...production, pathname: '/bold-os/pr-1/project.html' } },
    { location: { ...production, origin: 'http://localhost:8150' } },
    { location: { ...production, origin: 'https://example.invalid' } },
  ]) assert.equal(control({ env }), '');
  assert.match(control({ env: { location: { origin: 'https://os.bold-lab.ai', pathname: '/project.html' } } }), /href=/);
});

test('the pilot explains restrictions without a live link', () => {
  for (const args of [
    { key: '../other' }, { key: 'a'.repeat(129) }, { key: 'foo&bar="x"' },
    { who: null }, { fresh: false }, { as: 'staff' }, { board: 'venue' },
    { card: { projectId: 'other' } }, { card: { proposal: { status: 'proposed' } } },
    { card: { projectKind: 'pan' } }, { card: { outcome: 'accepted' } },
    { ws: { panInherited: [email] } }, { ws: { venues: [] } }, { ws: { syncing: 1 } },
    { ws: { completedAt: 1 } }, { ws: { pausedAt: 1 } }, { ws: { members: [] } },
    { ws: { agentParticipation: undefined } }, { ws: { joined: [], followers: [email], roles: ['Leader'] } },
  ]){
    const result = control(args);
    assert.match(result, /disabled title="[^"]+"/);
    assert.doesNotMatch(result, /href=|bold-lab\.ai/);
  }
});

test('team management is attributed to submission or author email, independent of labels', () => {
  const card = { submittedBy: { email }, authorEmails: ['other@example.invalid'],
    authors: [{ email: 'stale@example.invalid' }], roles: ['Leader'] };
  assert.equal(projectManagementSource(card, email.toUpperCase()), 'registered this project');
  assert.equal(projectManagementSource(card, 'other@example.invalid'), 'author');
  assert.equal(projectManagementSource(card, 'stale@example.invalid'), '');
  assert.equal(projectManagementSource(card, ''), '');
});
