const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const access = require('../functions/access.js');

const M = require('../functions/partnerships-model.js');
const plain = (v) => JSON.parse(JSON.stringify(v));

test('partnerships access: BOLD-internal until Who can do what has its row, and no other page changes', () => {
  assert.ok(access.PAGES.some(([k, label]) => k === 'partnerships' && label === 'Partnerships'));
  const parsed = access.parseAccessTable('| Page | Edit |\n|---|---|\n| Calendar | Everyone |\n| Your profile | Everyone |');
  assert.deepStrictEqual(parsed.partnerships, { view: 'everyone', edit: 'internal' });
  assert.strictEqual(parsed['get-started'].edit, 'internal');
  assert.strictEqual(parsed.projects.edit, 'internal');
});

test('the list stays out of the public repository and site, and tags in it tell nobody', () => {
  assert.ok(!fs.existsSync('src/_data/partnerships.json') && !fs.existsSync('src/pages/partnerships-json.njk'));
  assert.match(fs.readFileSync('functions/index.js', 'utf8'), /const TAG_SILENT = \[[^\]]*'partnerships'/);
});

test('validatePartnership accepts valid entries and normalises fields', () => {
  const res = M.validatePartnership({
    name: '  Aurora Compute ',
    status: 'ACTIVE',
    contributionType: 'Compute',
    contribution: '  100,000 H100 GPU hours  ',
    owner: 'Pat PI',
    contact: 'Alex Partner',
    url: 'https://example.com/aurora',
    since: '2026-06',
    notes: 'Quarterly check-ins.',
  });
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(plain(res.data), {
    name: 'Aurora Compute',
    status: 'active',
    contributionType: 'compute',
    contribution: '100,000 H100 GPU hours',
    owner: 'Pat PI',
    contact: 'Alex Partner',
    url: 'https://example.com/aurora',
    since: '2026-06',
    notes: 'Quarterly check-ins.',
  });
});

test('validatePartnership rejects missing required fields, bad status, bad URL or bad date', () => {
  assert.strictEqual(M.validatePartnership({ status: 'active', contribution: 'GPU hours' }).ok, false);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'paused', contribution: 'GPU hours' }).ok, false);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'active', contribution: '' }).ok, false);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'active', contribution: 'Credits', url: 'http://insecure.example' }).ok, false);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'active', contribution: 'Credits', since: 'June 2026' }).ok, false);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'discussion', contribution: 'Credits', since: '2026' }).ok, true);
  assert.strictEqual(M.validatePartnership({ name: 'Acme', status: 'inactive', contribution: 'Credits', since: '2026-03-15' }).ok, true);
});

test('sortPartnerships orders by traffic light (active -> discussion -> inactive), then name', () => {
  const sorted = M.sortPartnerships([
    { name: 'Zeta', status: 'active' },
    { name: 'Alpha', status: 'inactive' },
    { name: 'Beta', status: 'discussion' },
    { name: 'Acme', status: 'active' },
    { name: 'Gamma', status: 'discussion' },
  ]);
  assert.deepStrictEqual(plain(sorted.map((x) => x.name)), ['Acme', 'Zeta', 'Beta', 'Gamma', 'Alpha']);
});

test('summarizePartnerships counts each traffic-light bucket and contribution type', () => {
  const sum = M.summarizePartnerships([
    { status: 'active', contributionType: 'compute' },
    { status: 'active', contributionType: 'funding' },
    { status: 'discussion', contributionType: 'compute' },
    { status: 'inactive', contributionType: '' },
  ]);
  assert.deepStrictEqual(plain(sum), {
    total: 4,
    active: 2,
    discussion: 1,
    inactive: 1,
    byType: { compute: 2, funding: 1 },
  });
});

test('filterPartnerships filters by status tab, contribution type, and multi-word query', () => {
  const list = [
    { name: 'Aurora Compute', status: 'active', contributionType: 'compute', contribution: '120k H100 hours', owner: 'Pat PI', notes: '' },
    { name: 'Northstar', status: 'discussion', contributionType: 'funding', contribution: 'PhD fellowships', owner: 'Ines', notes: 'ICML travel' },
    { name: 'Meridian', status: 'inactive', contributionType: 'data', contribution: 'Robotics dataset', owner: 'Pat PI', notes: '' },
  ];
  assert.deepStrictEqual(plain(M.filterPartnerships(list, { tab: 'active' }).map((x) => x.name)), ['Aurora Compute']);
  assert.deepStrictEqual(plain(M.filterPartnerships(list, { tab: 'all', type: 'funding' }).map((x) => x.name)), ['Northstar']);
  assert.deepStrictEqual(plain(M.filterPartnerships(list, { tab: 'all', query: 'pat h100' }).map((x) => x.name)), ['Aurora Compute']);
  assert.deepStrictEqual(plain(M.filterPartnerships(list, { tab: 'discussion', query: 'icml' }).map((x) => x.name)), ['Northstar']);
  assert.deepStrictEqual(plain(M.filterPartnerships(list, { tab: 'inactive', query: 'icml' })), []);
});

test('validateAck validates scope and template fields', () => {
  assert.strictEqual(M.validateAck(null).ok, true);
  assert.strictEqual(M.validateAck({ scope: 'person', grantId: 'UKRI5149', template: '{names} {is_are} funded.' }).ok, true);
  assert.strictEqual(M.validateAck({ scope: 'invalid', template: 'Test.' }).ok, false);
  assert.strictEqual(M.validateAck({ scope: 'project', template: '' }).ok, false);
});

const ACK = (id, scope, template, more) => ({ id, name: id, status: 'active', ack: Object.assign({ scope, template }, more) });
const CATALOG = [
  ACK('fellow', 'person', '{names} {acknowledges} funding from a Fellowship (grant EP/1).'),
  ACK('cluster', 'project', 'We used 100% of the Cluster.', { latex: 'We used the Cluster~\\cite{c}.', bibtex: '@misc{c}' }),
  ACK('grant', 'lab', 'This work was supported by the Grant.'),
];
const people = (o) => Object.fromEntries(Object.entries(o).map(([e, f]) => [e, { name: e, fundingSources: f }]));

test('compileProjectAcks follows the BOLDiquette: the lab’s grant always, what was used, then initials', () => {
  const r = M.compileProjectAcks({ partnerships: CATALOG, projectSources: ['cluster', 'gone'],
    authors: [{ name: 'Ada Crane', email: 'a' }, { name: 'Jo Fox', email: 'J' }, { name: 'Sam Lee', email: 's' }],
    membersByEmail: people({ a: ['fellow', 'gone'], j: ['fellow'], s: [] }) });
  assert.strictEqual(r.text, 'This work was supported by the Grant. We used 100% of the Cluster. AC and JF acknowledge funding from a Fellowship (grant EP/1).');
  assert.match(r.latex, /^\\section\*\{Acknowledgments\}\n.*Cluster~\\cite\{c\}\. AC and JF/);
  assert.strictEqual(r.bibtex, '@misc{c}');
  assert.deepStrictEqual(r.projectSources, ['cluster']);
  assert.deepStrictEqual(r.authorsWithoutFunding, ['Sam Lee']);
  const one = M.compileProjectAcks({ partnerships: CATALOG, nameStyle: 'full', authors: [{ name: 'Ada Crane', email: 'a' }], membersByEmail: people({ a: ['fellow'] }) });
  assert.strictEqual(one.text, 'This work was supported by the Grant. Ada Crane acknowledges funding from a Fellowship (grant EP/1).');
});

test('compileProjectAcks names both authors when their initials, or even names, are the same', () => {
  const run = (a, b) => M.compileProjectAcks({ partnerships: CATALOG.slice(0, 1), authors: [{ name: a, email: 'a' }, { name: b, email: 'b' }], membersByEmail: people({ a: ['fellow'], b: ['fellow'] }) }).text;
  assert.match(run('Alex Morgan', 'Avery Miller'), /^Alex Morgan and Avery Miller acknowledge/);
  assert.match(run('Alex Morgan', 'Alex Morgan'), /^Alex Morgan and Alex Morgan acknowledge/);
});

test('an inactive lab grant is left out, LaTeX is escaped once, and ids come from names', () => {
  assert.strictEqual(M.compileProjectAcks({ partnerships: [Object.assign({}, CATALOG[2], { status: 'inactive' })] }).hasAcks, false);
  assert.strictEqual(M.escapeLatex('a\\b {50% & ~'), 'a\\textbackslash{}b \\{50\\% \\& \\textasciitilde{}');
  assert.strictEqual(M.slugifyId(' Café & Co. '), 'cafe-co');
  assert.strictEqual(M.validateAck({ scope: 'person', template: 'Funded.' }).ok, false);
  assert.strictEqual(M.validateAck({ scope: 'lab', template: '{names} funded.' }).ok, false);
});
