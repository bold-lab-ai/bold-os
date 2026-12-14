// The project roles: the model in functions/project-commitment.js is the single source of
// truth (the form's checkboxes, the setCommitment callable's validation and the MCP
// set_commitment schema all read it), and the project page's Team tab shows one row per
// role from ROLE_GROUPS. Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const model = require('../functions/project-commitment.js');
const error = (code, message) => Object.assign(new Error(message), { code });

test('the model offers Contributor, beside Leader', () => {
  assert.ok(model.roles.includes('Contributor'), 'Contributor is a role');
  assert.strictEqual(model.roles.indexOf('Contributor'), model.roles.indexOf('Leader') + 1, 'right after Leader');
});

test('a Contributor commitment is accepted and kept in the model’s order', () => {
  assert.deepStrictEqual(model.required({ roles: ['Contributor'], hoursPerWeek: 1 }, error),
    { roles: ['Contributor'], hoursPerWeek: 1 });
  assert.deepStrictEqual(model.required({ roles: ['Leader', 'Contributor'], hoursPerWeek: 2 }, error),
    { roles: ['Leader', 'Contributor'], hoursPerWeek: 2 });
});

test('the model still rejects an empty, unknown or repeated role list', () => {
  assert.throws(() => model.required({ roles: [], hoursPerWeek: 1 }, error), /Choose one or more project roles/);
  assert.throws(() => model.required({ roles: ['Volunteer'], hoursPerWeek: 1 }, error), /Choose one or more project roles/);
  assert.throws(() => model.required({ roles: ['Contributor', 'Contributor'], hoursPerWeek: 1 }, error), /Choose one or more project roles/);
});

test('the Team tab shows a Contributors row, after Main contributors', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/assets/js/pages/project.js'), 'utf8');
  const m = src.match(/var ROLE_GROUPS = (\[[\s\S]*?\]);/);
  assert.ok(m, 'ROLE_GROUPS found');
  const groups = eval(m[1]); // a literal of string pairs, from the site's own file
  assert.deepStrictEqual(groups, [['Leader', 'Main contributors'], ['Contributor', 'Contributors'], ['Supervisor', 'Supervisors'], ['Advisor', 'Advisors']]);
  assert.strictEqual(groups[1][0], 'Contributor', 'the row’s role');
  assert.strictEqual(groups[1][1], 'Contributors', 'the row’s label');
});
